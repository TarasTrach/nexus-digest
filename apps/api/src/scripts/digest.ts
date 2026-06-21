import { NestFactory } from '@nestjs/core';
import { getQueueToken } from '@nestjs/bullmq';
import { Queue, QueueEvents } from 'bullmq';
import { AppModule } from '../app.module';
import { DIGEST_QUEUE, DigestJobData, parseRedisConnection } from '../queue/queue.constants';

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn', 'log'],
  });

  const queue = app.get<Queue<DigestJobData>>(getQueueToken(DIGEST_QUEUE));
  const connection = parseRedisConnection(process.env.REDIS_URL ?? 'redis://localhost:6379');
  const events = new QueueEvents(DIGEST_QUEUE, { connection });
  await events.waitUntilReady();

  try {
    if (!process.env.GEMINI_API_KEY) {
      console.error('GEMINI_API_KEY is not set — the pipeline needs it for filter/score/compose.');
      return;
    }

    const skipIngest = process.argv.includes('--skip-ingest');
    const job = await queue.add(
      'manual',
      { trigger: 'manual', skipIngest },
      { removeOnComplete: true, removeOnFail: true },
    );
    console.log(`Enqueued digest job ${job.id} (skipIngest=${skipIngest}). Waiting for completion...`);

    const result = await job.waitUntilFinished(events);
    console.log('\nPipeline result:', result);
  } finally {
    await events.close();
    await app.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
