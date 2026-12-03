import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { PrismaService } from '../prisma/prisma.service';
import { SharedPrepareService } from '../digest/shared-prepare.service';
import { SegmentDigestService } from '../digest/segment-digest.service';
import { SegmentCycleService } from '../digest/segment-cycle.service';

// Dev runner. In production this runs on a cron via the queue (segment-cycle job).
//   pnpm segment-digest                 -> full cycle: prepare + national digests for active (country, language)
//   pnpm segment-digest uk              -> prepare + compute the national UA segment in `uk` (handy before any
//                                          free/regional users exist; computes regardless of active pairs)
//   pnpm segment-digest uk --skip-ingest -> recompute on the posts already in the DB (no mtproto, so it is safe
//                                          to run while the `pnpm dev` daemon holds the single mtproto client)
async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn', 'log'],
  });

  try {
    if (!process.env.GEMINI_API_KEY) {
      console.error('GEMINI_API_KEY is not set — the segment pipeline needs it for filter/score/compose.');
      return;
    }

    const skipIngest = process.argv.includes('--skip-ingest');
    const langArg = process.argv.slice(2).find((a) => !a.startsWith('-'));
    if (langArg) {
      const seg = await app.get(PrismaService).segment.findFirst({
        where: { countryCode: 'UA', type: 'national', cityKey: null },
      });
      if (!seg) {
        console.error('No national UA segment — run `pnpm seed` first.');
        return;
      }
      await app.get(SharedPrepareService).prepare({ skipIngest, ctx: { kind: 'ingest' } });
      // Media enrichment uses mtproto; disable it when skipping ingest so a standalone
      // run alongside the daemon never opens a second mtproto client.
      const res = await app
        .get(SegmentDigestService)
        .getOrCompute(seg.id, langArg, undefined, { enrichMedia: !skipIngest });
      console.log('\nSegment digest result:', res);
      return;
    }

    const result = await app.get(SegmentCycleService).runCycle({ skipIngest });
    console.log('\nSegment cycle result:', result);
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
