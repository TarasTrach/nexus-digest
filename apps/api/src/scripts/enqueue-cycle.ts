import { Queue } from 'bullmq';
import { DIGEST_QUEUE, parseRedisConnection } from '../queue/queue.constants';

// Enqueue a segment-cycle job into the running daemon's queue (producer-only:
// touches Redis, never mtproto). The daemon's worker runs the full cycle
// (shared prepare + national digests) with its single Telegram session, so we
// avoid a second mtproto client / AUTH_KEY_DUPLICATED.
async function main() {
  const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
  const queue = new Queue(DIGEST_QUEUE, { connection: parseRedisConnection(redisUrl) });
  const job = await queue.add('segment-cycle', { kind: 'segment-cycle', trigger: 'manual' });
  console.log(`Enqueued segment-cycle job ${job.id} to "${DIGEST_QUEUE}" — the daemon worker will run it.`);
  await queue.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
