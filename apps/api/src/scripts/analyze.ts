import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { DedupService } from '../dedup/dedup.service';
import { ScoreService } from '../score/score.service';

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn', 'log'],
  });

  try {
    if (!process.env.GEMINI_API_KEY) {
      console.error('GEMINI_API_KEY is not set — needed for the scoring step.');
      return;
    }

    const dedup = app.get(DedupService);
    const score = app.get(ScoreService);

    const clusters = await dedup.clusterRecent();
    const { clusters: scored } = await score.scoreClusters(clusters);

    scored.sort((a, b) => b.importance - a.importance);

    console.log(`\nClusters (${scored.length}):`);
    for (const c of scored) {
      const preview = c.representativeText.replace(/\s+/g, ' ').slice(0, 70);
      console.log(
        `  [${c.importance.toFixed(2)}] (${c.topicKey}) sources=${c.sourceCount} posts=${c.postIds.length} | ${preview}`,
      );
    }
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
