// Incremental-window helpers shared by the personal and segment pipelines.
// A digest covers posts newer than the previous digest's coverage end, so the
// same posts are never re-clustered into a later digest (no repeats), while new
// posts about an ongoing story (continuations) flow in naturally.

export const DEFAULT_WINDOW_HOURS = 24;
// Never look back further than this, even if the previous digest is ancient or
// missing — bounds the clustering scan.
export const MAX_WINDOW_HOURS = 48;

const HOUR_MS = 60 * 60 * 1000;

/** Read the coverage end recorded in a digest's `params`, if present and valid. */
export function coverageEndOf(params: unknown): Date | null {
  if (!params || typeof params !== 'object') return null;
  const raw = (params as Record<string, unknown>).coverageEnd;
  if (typeof raw !== 'string') return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * The incremental window start: cover posts newer than the previous digest's
 * coverage end, but never further back than MAX_WINDOW_HOURS. With no previous
 * digest, fall back to a single DEFAULT_WINDOW_HOURS window.
 */
export function incrementalSince(prevCoverageEnd: Date | null): Date {
  const now = Date.now();
  if (!prevCoverageEnd) return new Date(now - DEFAULT_WINDOW_HOURS * HOUR_MS);
  const floor = now - MAX_WINDOW_HOURS * HOUR_MS;
  return new Date(Math.max(prevCoverageEnd.getTime(), floor));
}
