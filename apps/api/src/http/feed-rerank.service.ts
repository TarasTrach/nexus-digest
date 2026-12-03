import { Injectable } from '@nestjs/common';
import type { InterestStance, UserInterestDto } from '@nexus/shared';

// Free-tier rerank weights. Liked topics are boosted, disliked topics are hidden,
// everything else is neutral. An explicit per-interest weight (if ever set) wins.
const LIKE_BOOST = 1.6;
const NEUTRAL_WEIGHT = 1.0;

/** The fields the rerank needs; keeps it decoupled from the Prisma row shape. */
export interface RerankableItem {
  topicKey: string;
  importance: number;
  /** Canonical compose order, used as a stable tie-break. */
  order: number;
}

/**
 * Deterministic, zero-AI personalization for the Free tier: hide disliked topics
 * and prioritize by `importance x topicWeight`. Ordering is topic-grouped (each
 * topic stays contiguous, topics ordered by their most relevant item) so the
 * client's by-topic sections stay coherent. Returns items in display order.
 */
@Injectable()
export class FeedRerankService {
  rerank<T extends RerankableItem>(items: T[], interests: UserInterestDto[]): T[] {
    const stance = new Map<string, InterestStance>();
    const weight = new Map<string, number>();
    for (const i of interests) {
      stance.set(i.topicKey, i.stance);
      if (typeof i.weight === 'number') weight.set(i.topicKey, i.weight);
    }

    const visible = items.filter((it) => stance.get(it.topicKey) !== 'dislike');
    // Safety floor: never empty the feed just because every topic is disliked.
    const base = visible.length > 0 ? visible : items;

    // No discriminating signal (the all-like case: every present topic liked, or all
    // neutral): the boost is uniform and nothing is hidden, so reranking would only
    // reshuffle topic sections. Keep the canonical (already balanced) compose order.
    const nothingHidden = base.length === items.length;
    const distinctWeights = new Set(base.map((it) => this.topicWeight(it.topicKey, stance, weight)));
    if (nothingHidden && distinctWeights.size <= 1) return items;

    const scoreOf = (it: T) => it.importance * this.topicWeight(it.topicKey, stance, weight);

    // Group by topic, keeping each topic contiguous.
    const groups = new Map<string, T[]>();
    for (const it of base) {
      const arr = groups.get(it.topicKey);
      if (arr) arr.push(it);
      else groups.set(it.topicKey, [it]);
    }

    // Order topics by their best (max) item score; tie-break by canonical taxonomy
    // rank (the smallest compose `order` within the topic).
    const bestScore = new Map<string, number>();
    const taxRank = new Map<string, number>();
    for (const [key, arr] of groups) {
      bestScore.set(key, Math.max(...arr.map(scoreOf)));
      taxRank.set(key, Math.min(...arr.map((it) => it.order)));
    }
    const orderedKeys = [...groups.keys()].sort(
      (a, b) => (bestScore.get(b) ?? 0) - (bestScore.get(a) ?? 0) || (taxRank.get(a) ?? 0) - (taxRank.get(b) ?? 0),
    );

    const out: T[] = [];
    for (const key of orderedKeys) {
      const arr = groups.get(key)!.sort((a, b) => scoreOf(b) - scoreOf(a) || a.order - b.order);
      out.push(...arr);
    }
    return out;
  }

  private topicWeight(
    topicKey: string,
    stance: Map<string, InterestStance>,
    weight: Map<string, number>,
  ): number {
    const explicit = weight.get(topicKey);
    if (typeof explicit === 'number') return explicit;
    return stance.get(topicKey) === 'like' ? LIKE_BOOST : NEUTRAL_WEIGHT;
  }
}
