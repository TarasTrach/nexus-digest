/** A group of posts about the same news item, produced by DedupService. */
export interface Cluster {
  /** Post id chosen to represent the cluster (longest text). */
  representativePostId: string;
  representativeText: string;
  postIds: string[];
  channelIds: string[];
  /** Number of distinct channels that reported this (cross-source confirmation). */
  sourceCount: number;
  links: string[];
}

/** A cluster enriched by ScoreService with relevance and topic. */
export interface ScoredCluster extends Cluster {
  /** Relevance to Settings.interestProfile, 0..1. */
  importance: number;
  /** Short free-form topic label. */
  section: string;
}
