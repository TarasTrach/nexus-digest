/**
 * Posts with adScore >= this are treated as ads/spam/"water" and excluded from
 * embeddings, dedup and the digest. Shared by FilterService and EmbeddingService.
 */
export const JUNK_THRESHOLD = 0.5;
