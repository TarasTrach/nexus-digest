import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ScoredCluster, selectionScore } from '../dedup/cluster.types';
import { cosine, parseVector } from '../dedup/vector.util';
import { LlmContext } from '../llm/types';

// Keep a month of per-run cluster scores: plenty for audits to compare windows and
// for smoothing to find its few-day priors, small enough that the table stays in the
// low hundreds of thousands of rows before the sweep trims it.
const RETENTION_DAYS = 30;
// A prior older than this cannot be "the same story" freshly rescored (daily windows
// span ~24h and RepeatGuard guards 3 days back) — never let a stale score drag a new one.
const PRIOR_MAX_AGE_DAYS = 4;
// Same "one story" bar as the clustering merge, eventRoots and the compose dedupe.
// RepeatGuard's 0.93 is deliberately stricter because its action (dropping a cluster)
// is destructive; blending two scores tolerates the consistent, looser identity bar.
const MATCH_THRESHOLD = 0.9;

export interface ScorePrior {
  id: string;
  digestId: string;
  representativePostId: string;
  importance: number;
}

export interface PriorMatch {
  prior: ScorePrior;
  sim: number;
}

/**
 * Blend a fresh importance with a matched prior score of the same story.
 * - Recompute of the SAME digest: the two runs are independent samples of one
 *   quantity — average them (the rule stabilizeGrayZone already uses within a run),
 *   so reruns converge instead of oscillating around the gate.
 * - Prior from a DIFFERENT digest (a continuation): one-sided — a bad low roll is
 *   pulled halfway up toward the story's track record, but a story that genuinely
 *   grew is never dragged down by yesterday's mediocre score. A symmetric blend here
 *   would sink exactly the widely-reported continuations RepeatGuard fights to keep;
 *   a plain max would let one lucky high roll inflate a fading story forever.
 */
export function smoothImportance(raw: number, prior: number, sameDigest: boolean): number {
  const blended = (raw + prior) / 2;
  const v = sameDigest ? blended : Math.max(raw, blended);
  return Math.max(0, Math.min(1, v));
}

/**
 * Persistence + cross-run lookup for cluster scores. Every scoring run snapshots all
 * its clusters into ClusterScore (SQL-queryable selection funnel, replaces rank-log
 * archaeology), and a later run of the same scope matches its clusters against recent
 * priors by representative-embedding cosine to smooth gate-adjacent oscillation.
 * Everything here is best-effort: a history failure must never fail a digest.
 */
@Injectable()
export class ScoreHistoryService {
  private readonly logger = new Logger(ScoreHistoryService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Best-cosine prior (>= MATCH_THRESHOLD) per current cluster, from the latest run
   * of each digest in the same scope over the last few days. Empty map without a
   * scope (ad-hoc scripts) or on any failure.
   */
  async matchPriors(
    clusters: ScoredCluster[],
    ctx?: LlmContext,
  ): Promise<Map<string, PriorMatch>> {
    const out = new Map<string, PriorMatch>();
    const scope: Prisma.ClusterScoreWhereInput | null = ctx?.segmentId
      ? { segmentId: ctx.segmentId }
      : ctx?.userId
        ? { userId: ctx.userId }
        : null;
    if (!scope || clusters.length === 0) return out;

    try {
      const cutoff = new Date(Date.now() - PRIOR_MAX_AGE_DAYS * 24 * 60 * 60 * 1000);
      const rows = await this.prisma.clusterScore.findMany({
        where: { ...scope, createdAt: { gte: cutoff } },
        select: {
          id: true,
          digestId: true,
          runId: true,
          representativePostId: true,
          importance: true,
          createdAt: true,
        },
      });
      if (rows.length === 0) return out;

      // Only the LATEST run of each digest is a valid prior: recomputes then chain
      // (run3 blends with run2's already-blended score) instead of matching stale runs.
      const latestRun = new Map<string, { at: number; runId: string }>();
      for (const r of rows) {
        const cur = latestRun.get(r.digestId);
        if (!cur || r.createdAt.getTime() > cur.at) {
          latestRun.set(r.digestId, { at: r.createdAt.getTime(), runId: r.runId });
        }
      }
      const priors = rows.filter((r) => latestRun.get(r.digestId)?.runId === r.runId);

      const vecs = await this.embeddings([
        ...new Set([
          ...clusters.map((c) => c.representativePostId),
          ...priors.map((p) => p.representativePostId),
        ]),
      ]);
      for (const c of clusters) {
        const vec = vecs.get(c.representativePostId);
        if (!vec) continue;
        let best: PriorMatch | null = null;
        for (const p of priors) {
          const pv = vecs.get(p.representativePostId);
          if (!pv) continue;
          const sim = cosine(vec, pv);
          if (sim >= MATCH_THRESHOLD && (!best || sim > best.sim)) {
            best = { prior: p, sim };
          }
        }
        if (best) out.set(c.representativePostId, best);
      }
      return out;
    } catch (err) {
      this.logger.warn(`Prior matching failed: ${(err as Error).message}; smoothing skipped.`);
      return new Map();
    }
  }

  /**
   * Snapshot one scoring run (ALL scored clusters, junk included — the audit funnel
   * wants to see what the junk drop later removes). Returns the run id persisted into
   * Digest.params, or null when there is no digest to attach to / on failure.
   */
  async persist(
    scored: ScoredCluster[],
    raws: Map<string, number>,
    matches: Map<string, PriorMatch>,
    ctx?: LlmContext,
  ): Promise<string | null> {
    if (!ctx?.digestId || scored.length === 0) return null;
    const runId = randomUUID();
    try {
      await this.prisma.clusterScore.createMany({
        data: scored.map((c) => {
          const m = matches.get(c.representativePostId);
          return {
            digestId: ctx.digestId!,
            runId,
            segmentId: ctx.segmentId ?? null,
            userId: ctx.userId ?? null,
            representativePostId: c.representativePostId,
            postIds: c.postIds,
            sourceCount: c.sourceCount,
            topicKey: c.topicKey,
            adScore: c.adScore,
            importanceRaw: raws.get(c.representativePostId) ?? c.importance,
            importance: c.importance,
            selectionScore: selectionScore(c),
            priorScoreId: m?.prior.id ?? null,
            matchSim: m?.sim ?? null,
          };
        }),
      });
      // Opportunistic retention sweep — cheap on an indexed createdAt.
      const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000);
      await this.prisma.clusterScore.deleteMany({ where: { createdAt: { lt: cutoff } } });
      return runId;
    } catch (err) {
      this.logger.warn(`Score persistence failed: ${(err as Error).message}; run not recorded.`);
      return null;
    }
  }

  private async embeddings(postIds: string[]): Promise<Map<string, number[]>> {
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
}
