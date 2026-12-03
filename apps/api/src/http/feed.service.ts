import { Injectable, Logger } from '@nestjs/common';
import { Prisma, type Digest, type DigestItem, type User } from '@prisma/client';
import type { DigestDto, UserInterestDto } from '@nexus/shared';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { LlmContext } from '../llm/types';
import { DigestResolverService } from './digest-resolver.service';
import { DigestMapper } from './digest.mapper';
import { FeedRerankService } from './feed-rerank.service';
import { AiRerankResult, AiRerankService } from './ai-rerank.service';

const MAX_RECENT_TITLES = 20;

/**
 * Read-path for the "latest" feed. DigestResolverService picks the digest a user
 * may read (already non-repeating thanks to the incremental window + RepeatGuard);
 * on top we apply a per-tier overlay:
 *   free               -> deterministic code-rerank by interests (0 AI)
 *   regional / personal -> one cached LLM rerank over the buffer (kind='personalize')
 */
@Injectable()
export class FeedService {
  private readonly logger = new Logger(FeedService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly resolver: DigestResolverService,
    private readonly mapper: DigestMapper,
    private readonly rerank: FeedRerankService,
    private readonly aiRerank: AiRerankService,
  ) {}

  async getLatest(user: User): Promise<DigestDto | null> {
    const digestId = await this.resolver.latestId(user);
    if (!digestId) return null;

    const items = await this.prisma.digestItem.findMany({
      where: { digestId },
      orderBy: { order: 'asc' },
    });
    if (items.length === 0) return this.mapper.toDtoFromItems(digestId, items);

    const interests = await this.users.getInterests(user.id);

    if (user.tier === 'free') {
      return this.mapper.toDtoFromItems(digestId, this.rerank.rerank(items, interests));
    }
    if (user.tier === 'regional' || user.tier === 'personal') {
      return this.mapper.toDtoFromItems(digestId, await this.aiOrdered(user, digestId, items, interests));
    }
    return this.mapper.toDtoFromItems(digestId, items); // unknown tier -> canonical
  }

  /** Apply the (cached) AI rerank; fall back to canonical order on any failure. */
  private async aiOrdered(
    user: User,
    sourceDigestId: string,
    items: DigestItem[],
    interests: UserInterestDto[],
  ): Promise<DigestItem[]> {
    try {
      const rank = await this.getOrComputeRank(user, sourceDigestId, items, interests);
      const byId = new Map(items.map((it) => [it.id, it]));
      const ordered = rank.orderedItemIds
        .map((id) => byId.get(id))
        .filter((it): it is DigestItem => Boolean(it));
      return ordered.length > 0 ? ordered : items;
    } catch (err) {
      this.logger.warn(`AI rerank failed for user ${user.id}: ${(err as Error).message}; serving canonical`);
      return items;
    }
  }

  /** Cached per (user, sourceDigest); compute one personalize call on a miss. */
  private async getOrComputeRank(
    user: User,
    sourceDigestId: string,
    items: DigestItem[],
    interests: UserInterestDto[],
  ): Promise<AiRerankResult> {
    const cached = await this.prisma.personalRank.findUnique({
      where: { userId_sourceDigestId: { userId: user.id, sourceDigestId } },
    });
    if (cached) {
      return { orderedItemIds: cached.orderedItemIds, hiddenItemIds: cached.hiddenItemIds };
    }

    const source = await this.prisma.digest.findUnique({ where: { id: sourceDigestId } });
    const recentTitles = source ? await this.recentTitles(source) : [];
    const ctx: LlmContext = {
      kind: 'personalize',
      userId: user.id,
      language: user.language,
      digestId: sourceDigestId,
      segmentId: source?.segmentId ?? undefined,
    };

    const result = await this.aiRerank.rerank({
      buffer: items.map((it) => ({
        id: it.id,
        title: it.title,
        topicKey: it.topicKey,
        importance: it.importance,
      })),
      interests,
      recentTitles,
      ctx,
    });

    await this.prisma.personalRank.upsert({
      where: { userId_sourceDigestId: { userId: user.id, sourceDigestId } },
      update: { orderedItemIds: result.orderedItemIds, hiddenItemIds: result.hiddenItemIds },
      create: {
        userId: user.id,
        sourceDigestId,
        orderedItemIds: result.orderedItemIds,
        hiddenItemIds: result.hiddenItemIds,
      },
    });
    return result;
  }

  /** Titles of the previous digest of the same scope — continuation-aware context. */
  private async recentTitles(source: Digest): Promise<string[]> {
    const where: Prisma.DigestWhereInput = {
      status: { in: ['ready', 'delivered'] },
      id: { not: source.id },
    };
    if (source.kind === 'segment' && source.segmentId) {
      where.kind = 'segment';
      where.segmentId = source.segmentId;
      where.date = { lt: source.date };
    } else if (source.kind === 'personal' && source.userId) {
      where.kind = 'personal';
      where.userId = source.userId;
      where.createdAt = { lt: source.createdAt };
    } else {
      return [];
    }

    const prev = await this.prisma.digest.findFirst({
      where,
      orderBy: source.kind === 'segment' ? { date: 'desc' } : { createdAt: 'desc' },
      include: { items: { select: { title: true }, orderBy: { order: 'asc' }, take: MAX_RECENT_TITLES } },
    });
    return prev?.items.map((i) => i.title) ?? [];
  }
}
