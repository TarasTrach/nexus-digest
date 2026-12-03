import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { Cluster } from './cluster.types';
import { cosine, parseVector } from './vector.util';

// A new cluster whose representative is at least this similar to a recently-shown
// item is treated as a repost/repeat and dropped. Kept high on purpose: genuine
// continuations carry new content (lower similarity) and are therefore preserved.
const NEAR_DUP_THRESHOLD = 0.93;
// How many days of already-shown digests to guard against.
const RECENT_DAYS = 3;
// Continuation heuristic: when a near-duplicate cluster is FRESHLY reported by many
// distinct channels, it is a development of the story, not a repost (caught live: the
// Interpol warrant in the Monaco case — ~70 fresh posts — was dropped as a "repeat" of
// the original blast item). Mass same-day coverage of stale news is rare; scoring's
// routine/ephemeral guards still judge whatever passes.
const CONTINUATION_MIN_SOURCES = 5;

export interface RepeatScope {
  segmentId?: string;
  userId?: string;
}

/**
 * Cross-digest anti-repeat. The incremental window already removes posts covered
 * by a previous digest; this catches reposts that re-enter with a fresh date by
 * comparing each new cluster against what the same scope showed over the last few
 * days (embedding near-duplicates).
 */
@Injectable()
export class RepeatGuardService {
  private readonly logger = new Logger(RepeatGuardService.name);

  constructor(private readonly prisma: PrismaService) {}

  async filterNew(clusters: Cluster[], scope: RepeatScope): Promise<Cluster[]> {
    if (clusters.length === 0) return clusters;

    const recentPostIds = await this.recentlyShownPostIds(scope);
    if (recentPostIds.length === 0) return clusters;

    const recentVecs = await this.embeddingsFor(recentPostIds);
    if (recentVecs.length === 0) return clusters;

    const repVecs = await this.embeddingsMap(clusters.map((c) => c.representativePostId));

    const kept: Cluster[] = [];
    let dropped = 0;
    let continuations = 0;
    for (const c of clusters) {
      const vec = repVecs.get(c.representativePostId);
      if (!vec) {
        kept.push(c); // no embedding to judge by — keep
        continue;
      }
      let maxSim = 0;
      for (const rv of recentVecs) {
        const sim = cosine(vec, rv);
        if (sim > maxSim) maxSim = sim;
        if (maxSim >= NEAR_DUP_THRESHOLD) break;
      }
      if (maxSim >= NEAR_DUP_THRESHOLD) {
        const head = c.representativeText.replace(/\s+/g, ' ').slice(0, 60);
        if (c.sourceCount >= CONTINUATION_MIN_SOURCES) {
          continuations++;
          kept.push(c); // widely re-reported near-dup = story development, keep for scoring
          this.logger.log(`RepeatGuard continuation (${c.sourceCount} src): ${head}`);
        } else {
          dropped++;
          this.logger.log(`RepeatGuard drop (${c.sourceCount} src): ${head}`);
        }
      } else {
        kept.push(c);
      }
    }

    if (dropped > 0 || continuations > 0) {
      this.logger.log(
        `RepeatGuard dropped ${dropped}/${clusters.length} near-duplicate clusters` +
          (continuations > 0 ? `, kept ${continuations} as widely-reported continuations.` : '.'),
      );
    }
    return kept;
  }

  /** sourcePostIds of items shown in ready digests of this scope over the last N days. */
  private async recentlyShownPostIds(scope: RepeatScope): Promise<string[]> {
    const cutoff = new Date(Date.now() - RECENT_DAYS * 24 * 60 * 60 * 1000);
    const digest: Prisma.DigestWhereInput = {
      status: { in: ['ready', 'delivered'] },
      createdAt: { gte: cutoff },
    };
    if (scope.segmentId) {
      digest.kind = 'segment';
      digest.segmentId = scope.segmentId;
    } else if (scope.userId) {
      digest.kind = 'personal';
      digest.userId = scope.userId;
    } else {
      return [];
    }

    const items = await this.prisma.digestItem.findMany({
      where: { digest },
      select: { sourcePostIds: true },
    });
    const ids = new Set<string>();
    for (const it of items) for (const id of it.sourcePostIds) ids.add(id);
    return [...ids];
  }

  private async embeddingsMap(postIds: string[]): Promise<Map<string, number[]>> {
    const map = new Map<string, number[]>();
    if (postIds.length === 0) return map;
    const rows = await this.prisma.$queryRaw<{ id: string; embedding: string }[]>`
      SELECT id, embedding::text AS embedding
      FROM "Post"
      WHERE id IN (${Prisma.join(postIds)}) AND embedding IS NOT NULL
    `;
    for (const r of rows) map.set(r.id, parseVector(r.embedding));
    return map;
  }

  private async embeddingsFor(postIds: string[]): Promise<number[][]> {
    return [...(await this.embeddingsMap(postIds)).values()];
  }
}
