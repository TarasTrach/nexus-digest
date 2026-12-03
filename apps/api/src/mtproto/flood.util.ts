// Shared Telegram FLOOD_WAIT handling: pause for the requested time and retry the
// same operation instead of failing through. Used by bulk import and ingest.

const DEFAULT_MAX_RETRIES = 5;
const DEFAULT_MAX_WAIT_S = 300; // never wait longer than this for one operation
const DEFAULT_BUFFER_MS = 1500; // small cushion added to the requested wait

export interface FloodRetryOptions {
  maxRetries?: number;
  maxWaitSeconds?: number;
  bufferMs?: number;
  /** Called before sleeping on a FLOOD_WAIT (e.g. to surface a status note). */
  onWait?: (seconds: number, attempt: number) => void | Promise<void>;
}

/** Parse the seconds from a Telegram FLOOD_WAIT_N error, or null if not a flood. */
export function floodWaitSeconds(err: unknown): number | null {
  const m = String((err as Error)?.message ?? err).match(/FLOOD_WAIT_(\d+)/i);
  return m ? Number(m[1]) : null;
}

/** Run `fn`, pausing + retrying on FLOOD_WAIT (up to caps); other errors rethrow. */
export async function withFloodRetry<T>(fn: () => Promise<T>, opts: FloodRetryOptions = {}): Promise<T> {
  const maxRetries = opts.maxRetries ?? DEFAULT_MAX_RETRIES;
  const maxWaitS = opts.maxWaitSeconds ?? DEFAULT_MAX_WAIT_S;
  const bufferMs = opts.bufferMs ?? DEFAULT_BUFFER_MS;

  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const wait = floodWaitSeconds(err);
      if (wait === null || wait > maxWaitS || attempt > maxRetries) throw err;
      if (opts.onWait) await opts.onWait(wait, attempt);
      await new Promise((resolve) => setTimeout(resolve, wait * 1000 + bufferMs));
    }
  }
}
