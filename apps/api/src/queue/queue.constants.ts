export const DIGEST_QUEUE = 'digest';

export interface DigestJobData {
  /** Skip the ingest stage (use already-stored posts). */
  skipIngest?: boolean;
  /** Override the dedup window in hours. */
  windowHours?: number;
  /** Override Settings.signalBudget. */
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
