import { Injectable } from '@nestjs/common';
import type { Digest, DigestItem } from '@prisma/client';
import type { DigestDto, DigestItemDto, DigestMediaDto, SourceRefDto } from '@nexus/shared';
import { PrismaService } from '../prisma/prisma.service';

// Tier-scoped selection (latest/list/access) lives in DigestResolverService;
// this mapper only builds the full DTO for a known digest id.
@Injectable()
export class DigestMapper {
  constructor(private readonly prisma: PrismaService) {}

  /** Build the DTO for a digest using its canonical (compose) item order. */
  async toDto(digestId: string): Promise<DigestDto | null> {
    const digest = await this.prisma.digest.findUnique({
      where: { id: digestId },
      include: { items: { orderBy: { order: 'asc' } } },
    });
    if (!digest) return null;
    return this.build(digest, digest.items);
  }

  /** Build the DTO using an explicit, pre-ordered item list (e.g. a reranked feed). */
  async toDtoFromItems(digestId: string, items: DigestItem[]): Promise<DigestDto | null> {
    const digest = await this.prisma.digest.findUnique({ where: { id: digestId } });
    if (!digest) return null;
    return this.build(digest, items);
  }

  private async build(digest: Digest, rows: DigestItem[]): Promise<DigestDto> {
    const items: DigestItemDto[] = [];
    for (const it of rows) {
      items.push({
        id: it.id,
        title: it.title,
        summary: it.summary,
        details: it.details,
        topicKey: it.topicKey,
        importance: it.importance,
        sourceCount: it.sourceCount,
        links: it.links,
        sources: await this.sources(it.sourcePostIds),
        media: this.mediaOf(it),
        order: it.order,
      });
    }

    return {
      id: digest.id,
      date: digest.date.toISOString().slice(0, 10),
      status: digest.status,
      model: digest.model,
      costUsd: Number(digest.costUsd),
      itemCount: items.length,
      deliveredAt: digest.deliveredAt?.toISOString() ?? null,
      items,
    };
  }

  /** Build the media DTO for an item, or undefined when no media was attached. */
  private mediaOf(it: DigestItem): DigestMediaDto | undefined {
    if (!it.mediaKey || (it.mediaType !== 'photo' && it.mediaType !== 'video')) return undefined;
    return {
      url: `/api/media/item/${it.id}`,
      type: it.mediaType,
      mime: it.mediaMime ?? undefined,
      posterUrl:
        it.mediaType === 'video' && it.mediaPosterKey ? `/api/media/poster/${it.id}` : undefined,
      sourceUrl: it.mediaSourceUrl ?? undefined,
    };
  }

  // sourcePostIds stay persisted best-first (bot renderer relies on it); the Mini
  // App wants "who published first" — one entry per channel, linking its earliest
  // post — so we derive that order here at read time. Cap AFTER the dedupe so an
  // early source never loses its slot to a later duplicate.
  private static readonly MAX_SOURCES = 20;

  private async sources(sourcePostIds: string[]): Promise<SourceRefDto[]> {
    if (sourcePostIds.length === 0) return [];
    const posts = await this.prisma.post.findMany({
      // Url-less channels are never rendered by the UI; skip them upfront.
      where: { id: { in: sourcePostIds }, channel: { username: { not: null } } },
      select: {
        tgMessageId: true,
        date: true,
        channelId: true,
        channel: { select: { username: true, title: true } },
      },
      orderBy: [{ date: 'asc' }, { id: 'asc' }],
    });
    const seen = new Set<string>();
    const out: SourceRefDto[] = [];
    for (const p of posts) {
      if (seen.has(p.channelId)) continue;
      seen.add(p.channelId);
      out.push({
        url: `https://t.me/${p.channel.username}/${p.tgMessageId}`,
        channelTitle: p.channel.title,
        publishedAt: p.date.toISOString(),
      });
      if (out.length >= DigestMapper.MAX_SOURCES) break;
    }
    return out;
  }
}
