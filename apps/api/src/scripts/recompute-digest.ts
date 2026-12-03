import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { PrismaService } from '../prisma/prisma.service';
import { FilterService } from '../filter/filter.service';
import { SegmentDigestService } from '../digest/segment-digest.service';
import { coverageEndOf } from '../digest/coverage.util';

// Recompute an existing SEGMENT digest over its exact original coverage window —
// no ingest, fixed [since, coverageEnd] bounds. Used to re-run the analysis
// pipeline after quality changes and compare output on identical inputs, and as
// the future admin "recompute segment" action.
//
//   pnpm recompute-digest <digestId> [--media] [--keep-media]
//
//   --media       re-download media via mtproto. Do NOT use while the dev daemon
//                 is running (single mtproto client rule).
//   --keep-media  carry over media from the previous items when the old item
//                 shares source posts with the new one (no mtproto needed).
async function main() {
  const digestId = process.argv.slice(2).find((a) => !a.startsWith('-'));
  const withMedia = process.argv.includes('--media');
  const keepMedia = process.argv.includes('--keep-media');
  if (!digestId) {
    console.error('Usage: pnpm recompute-digest <digestId> [--media] [--keep-media]');
    process.exit(1);
  }

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn', 'log'],
  });

  try {
    const prisma = app.get(PrismaService);
    const digest = await prisma.digest.findUnique({ where: { id: digestId } });
    if (!digest) throw new Error(`Digest ${digestId} not found`);
    if (digest.kind !== 'segment' || !digest.segmentId) {
      throw new Error(`Digest ${digestId} is not a segment digest`);
    }
    const params = (digest.params ?? {}) as Record<string, unknown>;
    const since = typeof params.since === 'string' ? new Date(params.since) : null;
    const until = coverageEndOf(digest.params);
    if (!since || Number.isNaN(since.getTime()) || !until) {
      throw new Error('Digest params lack a valid since/coverageEnd window');
    }

    // Snapshot the current items: for the before/after diff and media carry-over.
    const oldItems = await prisma.digestItem.findMany({
      where: { digestId },
      orderBy: { order: 'asc' },
    });
    console.log(`Recomputing ${digestId} over ${since.toISOString()} .. ${until.toISOString()}`);
    console.log(`Previous items: ${oldItems.length}`);

    // New rules (alarm/round-up) apply to posts that were never rule-flagged.
    const rules = await app.get(FilterService).runRules();
    console.log(`Rules pre-filter: scanned ${rules.scanned}, flagged ${rules.junk}`);

    await prisma.digest.update({ where: { id: digestId }, data: { status: 'pending' } });

    const res = await app.get(SegmentDigestService).getOrCompute(
      digest.segmentId,
      digest.language,
      digest.date,
      { enrichMedia: withMedia, window: { since, until } },
    );

    if (keepMedia && !withMedia) {
      const carried = await carryOverMedia(prisma, digestId, oldItems);
      console.log(`Media carried over from previous items: ${carried}`);
    }

    const items = await prisma.digestItem.findMany({
      where: { digestId },
      orderBy: { order: 'asc' },
      select: { order: true, topicKey: true, importance: true, sourceCount: true, title: true, mediaKey: true },
    });
    console.log(`\nResult: ${res.items} items, cost $${res.costUsd.toFixed(4)}\n`);
    for (const it of items) {
      const media = it.mediaKey ? '📷' : '  ';
      console.log(
        `[${String(it.order).padStart(2)}] ${media} ${it.topicKey.padEnd(9)} imp=${it.importance.toFixed(2)} src=${String(it.sourceCount).padStart(3)} | ${it.title}`,
      );
    }
  } finally {
    await app.close();
  }
}

/**
 * Re-attach media from the old items: an old item's media belongs to a new item when
 * they share source posts (the media's source post lives in the new cluster). Each
 * old media is used at most once; the best-overlapping new item wins.
 */
async function carryOverMedia(
  prisma: PrismaService,
  digestId: string,
  oldItems: {
    sourcePostIds: string[];
    mediaKey: string | null;
    mediaType: string | null;
    mediaMime: string | null;
    mediaSourceUrl: string | null;
    mediaPosterKey: string | null;
  }[],
): Promise<number> {
  const withMedia = oldItems.filter((it) => it.mediaKey);
  if (withMedia.length === 0) return 0;
  const newItems = await prisma.digestItem.findMany({
    where: { digestId },
    select: { id: true, sourcePostIds: true },
  });

  const usedOld = new Set<number>();
  let carried = 0;
  for (const item of newItems) {
    const newIds = new Set(item.sourcePostIds);
    let best = -1;
    let bestOverlap = 0;
    for (let i = 0; i < withMedia.length; i++) {
      if (usedOld.has(i)) continue;
      const overlap = withMedia[i].sourcePostIds.reduce((n, id) => n + (newIds.has(id) ? 1 : 0), 0);
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        best = i;
      }
    }
    if (best < 0 || bestOverlap === 0) continue;
    const src = withMedia[best];
    usedOld.add(best);
    carried++;
    await prisma.digestItem.update({
      where: { id: item.id },
      data: {
        mediaKey: src.mediaKey,
        mediaType: src.mediaType,
        mediaMime: src.mediaMime,
        mediaSourceUrl: src.mediaSourceUrl,
        mediaPosterKey: src.mediaPosterKey,
      },
    });
  }
  return carried;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
