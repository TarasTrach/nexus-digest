import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { DedupService } from '../dedup/dedup.service';
import { RepeatGuardService } from '../dedup/repeat-guard.service';
import { JUNK_THRESHOLD } from '../filter/filter.constants';
import { ScoreService } from '../score/score.service';
import { MediaEnrichService } from '../media/media-enrich.service';
import { LlmContext } from '../llm/types';
import { ComposeService, SelectionConfig } from './compose.service';
import { coverageEndOf, incrementalSince } from './coverage.util';

// Dynamic-length fallbacks when AppSettings is missing. maxItems (bufferSize) is the
// upper bound; the digest length floats between minItems and it by quality gate.
const DEFAULT_MAX_ITEMS = 50;
const DEFAULT_QUALITY_THRESHOLD = 0.75;
const DEFAULT_MIN_ITEMS = 12;
const FALLBACK_MODEL = 'gemini-2.5-flash-lite';

export interface SegmentDigestResult {
  digestId: string;
  items: number;
  costUsd: number;
  /** True when an already-computed digest was reused (no LLM spend). */
  reused: boolean;
}

/** Midnight UTC for a date — the reuse key is date-only (`Digest.date @db.Date`). */
function dateOnly(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/**
 * Computes (or reuses) the shared digest for a (segment, language, date).
 * Analysis is language-neutral but we compose per language; cross-language reuse
 * of the analysis (cheap translation) is a later stage. Scoring is neutral
 * (no per-user interests) — per-user rerank lands in a later stage.
 */
@Injectable()
export class SegmentDigestService {
  private readonly logger = new Logger(SegmentDigestService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly dedup: DedupService,
    private readonly repeatGuard: RepeatGuardService,
    private readonly score: ScoreService,
    private readonly compose: ComposeService,
    private readonly media: MediaEnrichService,
  ) {}

  async getOrCompute(
    segmentId: string,
    language: string,
    dateInput?: Date,
    opts: {
      enrichMedia?: boolean;
      /** Recompute over an exact original coverage window (no ingest, fixed bounds). */
      window?: { since: Date; until: Date };
    } = {},
  ): Promise<SegmentDigestResult> {
    const date = dateOnly(dateInput ?? new Date());
    const settings = await this.prisma.appSettings.findUnique({ where: { id: 'default' } });
    const model = settings?.model ?? FALLBACK_MODEL;
    const selection: SelectionConfig = {
      qualityThreshold: settings?.qualityThreshold ?? DEFAULT_QUALITY_THRESHOLD,
      minItems: settings?.minItems ?? DEFAULT_MIN_ITEMS,
      maxItems: settings?.bufferSize ?? DEFAULT_MAX_ITEMS,
    };

    // Atomic get-or-create on the (segmentId, language, date) unique.
    const digest = await this.prisma.digest.upsert({
      where: { segmentId_language_date: { segmentId, language, date } },
      update: {},
      create: {
        kind: 'segment',
        segmentId,
        language,
        date,
        model,
        status: 'pending',
        params: {
          qualityThreshold: selection.qualityThreshold,
          minItems: selection.minItems,
          maxItems: selection.maxItems,
        },
      },
    });

    if (digest.status === 'ready') {
      const items = await this.prisma.digestItem.count({ where: { digestId: digest.id } });
      this.logger.log(`Reusing segment digest ${digest.id} (${segmentId}/${language}, ${items} items)`);
      return { digestId: digest.id, items, costUsd: Number(digest.costUsd), reused: true };
    }

    // Fresh or a prior failed/pending attempt: recompute cleanly.
    await this.prisma.digestItem.deleteMany({ where: { digestId: digest.id } });
    const ctx: LlmContext = { digestId: digest.id, segmentId, language, kind: 'segment' };

    // Incremental window: cover only posts newer than the previous (segment, language)
    // digest, so the same stories never repeat across days while continuations flow in.
    const prev = await this.prisma.digest.findFirst({
      where: { kind: 'segment', segmentId, language, status: 'ready', date: { lt: date } },
      orderBy: { date: 'desc' },
      select: { params: true },
    });
    const since = opts.window?.since ?? incrementalSince(coverageEndOf(prev?.params));
    const coverageEnd = opts.window?.until ?? new Date();
    // Cost marker: this upsert reuses the row across re-runs, so a prior failed
    // attempt may have left LlmCalls with this digestId. Only sum calls from this
    // attempt onward, otherwise costUsd double-counts.
    const computeStartedAt = new Date();
    this.logger.log(
      `Computing segment digest ${digest.id} (${segmentId}/${language}, since ${since.toISOString()})`,
    );

    try {
      const channelIds = await this.segmentChannelIds(segmentId);
      const segment = await this.prisma.segment.findUnique({
        where: { id: segmentId },
        select: { countryCode: true },
      });
      const clusters = await this.dedup.clusterRecent({
        since,
        channelIds,
        until: opts.window?.until,
      });
      const fresh = await this.repeatGuard.filterNew(clusters, { segmentId });
      // Neutral newsworthiness, but audience-aware: rank by relevance to the segment's
      // country. The gate enables the gray-zone double-scoring near the threshold.
      const { clusters: scored, scoreRunId } = await this.score.scoreClusters(
        fresh,
        ctx,
        null,
        segment?.countryCode,
        selection.qualityThreshold,
      );
      const newsworthy = scored.filter((c) => c.adScore < JUNK_THRESHOLD); // drop ad/junk clusters
      // referenceTime = coverage end: prompts resolve relative dates against the moment
      // the digest claims to describe (recomputes must not drift to "now").
      const composed = await this.compose.compose(
        digest.id,
        newsworthy,
        selection,
        language,
        ctx,
        coverageEnd,
      );
      const items = composed.items;

      // Best-effort media: attach one photo/video per item (off under --skip-ingest).
      await this.media.enrich(digest.id, { enabled: opts.enrichMedia !== false });

      const agg = await this.prisma.llmCall.aggregate({
        _sum: { costUsd: true },
        where: { digestId: digest.id, ts: { gte: computeStartedAt } },
      });
      const costUsd = Number(agg._sum.costUsd ?? 0);

      await this.prisma.digest.update({
        where: { id: digest.id },
        data: {
          status: 'ready',
          costUsd,
          params: {
            qualityThreshold: selection.qualityThreshold,
            minItems: selection.minItems,
            maxItems: selection.maxItems,
            since: since.toISOString(),
            coverageEnd: coverageEnd.toISOString(),
            scoreRunId,
            selection: composed.selection,
          },
        },
      });
      this.logger.log(
        `Segment digest ${digest.id} ready: ${items} items, cost $${costUsd.toFixed(6)}`,
      );
      return { digestId: digest.id, items, costUsd, reused: false };
    } catch (err) {
      await this.prisma.digest.update({ where: { id: digest.id }, data: { status: 'failed' } });
      this.logger.error(`Segment digest ${digest.id} failed: ${(err as Error).message}`);
      throw err;
    }
  }

  private async segmentChannelIds(segmentId: string): Promise<string[]> {
    const rows = await this.prisma.segmentChannel.findMany({
      where: { segmentId, active: true },
      select: { channelId: true },
    });
    return rows.map((r) => r.channelId);
  }
}
