/** Lightweight per-post metadata carried on a cluster (texts are fetched on demand). */
export interface ClusterMember {
  id: string;
  channelId: string;
  date: Date;
}

/** A group of posts about the same news item, produced by DedupService. */
export interface Cluster {
  /** Post id chosen to represent the cluster (medoid — closest to the centroid). */
  representativePostId: string;
  representativeText: string;
  postIds: string[];
  /** Same posts as postIds, with channel/date metadata (chronological order). */
  members: ClusterMember[];
  channelIds: string[];
  /** Number of distinct channels that reported this (cross-source confirmation). */
  sourceCount: number;
  links: string[];
}

/** A cluster enriched by ScoreService with relevance, topic and an ad/junk score. */
export interface ScoredCluster extends Cluster {
  /** Relevance to the user's interests (or neutral newsworthiness), 0..1. */
  importance: number;
  /** Language-neutral Topic.key (rendered localized). */
  topicKey: string;
  /** Ad/spam/"water" score, 0..1 (1 = junk). Drives the post-dedup junk drop. */
  adScore: number;
}

// Selection blends importance with a small, saturating confirmation bonus: among
// comparably-important stories the better-sourced one ranks up, but importance still
// leads (routine is already downscored in scoring, so more sources = more newsworthy).
// Lives here (not in compose) because scoring also needs it, to spot clusters whose
// selection outcome sits close to the quality gate.
const SOURCE_BONUS = 0.1;
const SOURCE_BONUS_CAP = 10;

/** Ranking score used for digest selection/order: importance + capped source bonus. */
export function selectionScore(c: ScoredCluster): number {
  return c.importance + SOURCE_BONUS * (Math.min(c.sourceCount, SOURCE_BONUS_CAP) / SOURCE_BONUS_CAP);
}
