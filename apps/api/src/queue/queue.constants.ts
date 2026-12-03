export const DIGEST_QUEUE = 'digest';
export const CHANNEL_IMPORT_QUEUE = 'channel-import';

/** Bulk import of channels into a segment (background, rate-limited mtproto resolves). */
export interface ChannelImportJobData {
  segmentId: string;
  /** Cleaned, de-duped channel usernames (no @ / t.me prefix). */
  usernames: string[];
}

/** Running tally stored as BullMQ job progress and returned on completion. */
export interface ChannelImportProgress {
  total: number;
  done: number;
  added: number;
  linked: number;
  skipped: number;
  failed: number;
  failures: { username: string; error: string }[];
  /** Transient status line (e.g. rate-limited, waiting). */
  note?: string;
}

export interface DigestJobData {
  /** Job kind: a personal pipeline (default) or the shared segment batch. */
  kind?: 'personal' | 'segment-cycle';
  /** Target user (Telegram id) the personal digest is generated and delivered for. */
  userId?: string;
  /** Skip the ingest stage (use already-stored posts). */
  skipIngest?: boolean;
  /** Override the dedup window in hours. */
  windowHours?: number;
  /** Override AppSettings.signalBudget. */
  signalBudget?: number;
  /** Marks the source that enqueued the job (cron | manual | command). */
  trigger?: string;
}

export function parseRedisConnection(redisUrl: string): {
  host: string;
  port: number;
  username?: string;
  password?: string;
} {
  const u = new URL(redisUrl);
  return {
    host: u.hostname,
    port: Number(u.port) || 6379,
    username: u.username || undefined,
    password: u.password || undefined,
  };
}
