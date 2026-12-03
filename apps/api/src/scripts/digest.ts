import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { DigestPipelineService } from '../digest/digest-pipeline.service';

// Dev runner: executes the pipeline directly (no queue, no delivery).
// The queue worker + Telegram delivery run inside the daemon (`nest start`).
async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn', 'log'],
  });

  try {
    if (!process.env.GEMINI_API_KEY) {
      console.error('GEMINI_API_KEY is not set — the pipeline needs it for filter/score/compose.');
      return;
    }
    const userId = process.env.DIGEST_USER_ID;
    if (!userId) {
      console.error('DIGEST_USER_ID is not set — the personal pipeline needs a target user.');
      return;
    }
    const skipIngest = process.argv.includes('--skip-ingest');
    const pipeline = app.get(DigestPipelineService);
    const result = await pipeline.run({ trigger: 'script', skipIngest, userId });
    console.log('\nPipeline result:', result);
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
