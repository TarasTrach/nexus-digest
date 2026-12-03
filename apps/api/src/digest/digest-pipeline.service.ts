import { Injectable, Logger } from '@nestjs/common';
import type { InterestStance, UserInterestDto } from '@nexus/shared';
import { PrismaService } from '../prisma/prisma.service';
import { DedupService } from '../dedup/dedup.service';
import { RepeatGuardService } from '../dedup/repeat-guard.service';
import { JUNK_THRESHOLD } from '../filter/filter.constants';
import { ScoreService } from '../score/score.service';
import { MediaEnrichService } from '../media/media-enrich.service';
import { ChannelsService } from '../channels/channels.service';
import { LlmContext } from '../llm/types';
import { ComposeService, SelectionConfig } from './compose.service';
import { SharedPrepareService } from './shared-prepare.service';
import { coverageEndOf, incrementalSince } from './coverage.util';
import { DigestJobData } from '../queue/queue.constants';

// Dynamic-length fallbacks when AppSettings is missing (maxItems = personal cap).
const DEFAULT_MAX_ITEMS = 30;
const DEFAULT_QUALITY_THRESHOLD = 0.75;
const DEFAULT_MIN_ITEMS = 12;
const FALLBACK_MODEL = 'gemini-2.5-flash-lite';

export interface PipelineResult {
  digestId: string;
  items: number;
  costUsd: number;
}

@Injectable()
export class DigestPipelineService {
  private readonly logger = new Logger(DigestPipelineService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly shared: SharedPrepareService,
    private readonly dedup: DedupService,
    private readonly repeatGuard: RepeatGuardService,
    private readonly score: ScoreService,
    private readonly compose: ComposeService,
    private readonly channels: ChannelsService,
    private readonly media: MediaEnrichService,
  ) {}

  async run(opts: DigestJobData = {}): Promise<PipelineResult> {
    if (!opts.userId) throw new Error('Pipeline requires a userId (personal digest target)');
    const user = await this.prisma.user.findUnique({ where: { id: opts.userId } });
    if (!user) throw new Error(`User ${opts.userId} not found`);

    const settings = await this.prisma.appSettings.findUnique({ where: { id: 'default' } });
    const model = settings?.model ?? FALLBACK_MODEL;
    const language = user.language;
    const selection: SelectionConfig = {
      qualityThreshold: settings?.qualityThreshold ?? DEFAULT_QUALITY_THRESHOLD,
      minItems: settings?.minItems ?? DEFAULT_MIN_ITEMS,
      maxItems: opts.signalBudget ?? settings?.signalBudget ?? DEFAULT_MAX_ITEMS,
    };

    const channelIds = await this.channels.activeChannelIdsForUser(user.id);

    // Incremental window: cover posts newer than the user's previous personal digest,
    // so the same stories never repeat across runs while continuations flow in. An
    // explicit windowHours override (e.g. a manual run) falls back to a fixed window.
    const prev = await this.prisma.digest.findFirst({
      where: { kind: 'personal', userId: user.id, status: { in: ['ready', 'delivered'] } },
      orderBy: { createdAt: 'desc' },
      select: { params: true },
    });
    const since = incrementalSince(coverageEndOf(prev?.params));

    const digest = await this.prisma.digest.create({
      data: {
        kind: 'personal',
        date: new Date(),
        language,
        userId: user.id,
        model,
        status: 'pending',
        params: {
          ...opts,
          qualityThreshold: selection.qualityThreshold,
          minItems: selection.minItems,
          maxItems: selection.maxItems,
        },
      },
    });
    // Cost marker: sum only LlmCalls from this run onward (defensive against any
    // reused/stale calls sharing this digestId).
    const computeStartedAt = new Date();
    // filter/embed are global (shared) work; score/compose are personal.
    const ingestCtx: LlmContext = { digestId: digest.id, userId: user.id, language, kind: 'ingest' };
    const ctx: LlmContext = { digestId: digest.id, userId: user.id, language, kind: 'personal' };
    this.logger.log(
      `Pipeline start (digest ${digest.id}, user ${user.id}, lang ${language}, trigger=${opts.trigger ?? 'manual'})`,
    );

    try {
      await this.shared.prepare({ skipIngest: opts.skipIngest, ctx: ingestCtx });

      const coverageEnd = new Date();
      const clusters = opts.windowHours
        ? await this.dedup.clusterRecent({ windowHours: opts.windowHours, channelIds })
        : await this.dedup.clusterRecent({ since, channelIds });
      const fresh = await this.repeatGuard.filterNew(clusters, { userId: user.id });
      const interests = await this.loadInterests(user.id);
      const { clusters: scored, scoreRunId } = await this.score.scoreClusters(
        fresh,
        ctx,
        interests,
        user.country,
        selection.qualityThreshold,
      );
      const newsworthy = scored.filter((c) => c.adScore < JUNK_THRESHOLD); // drop ad/junk clusters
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
      await this.media.enrich(digest.id, { enabled: !opts.skipIngest });

      const agg = await this.prisma.llmCall.aggregate({
        _sum: { costUsd: true },
        where: { digestId: digest.id, ts: { gte: computeStartedAt } },
      });
      const costUsd = agg._sum.costUsd ?? 0;

      await this.prisma.digest.update({
        where: { id: digest.id },
        data: {
          status: 'ready',
          costUsd,
          params: {
            ...opts,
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
        `Pipeline done (digest ${digest.id}): ${items} items, cost $${Number(costUsd).toFixed(6)}`,
      );
      return { digestId: digest.id, items, costUsd: Number(costUsd) };
    } catch (err) {
      await this.prisma.digest.update({ where: { id: digest.id }, data: { status: 'failed' } });
      this.logger.error(`Pipeline failed (digest ${digest.id}): ${(err as Error).message}`);
      throw err;
    }
  }

  /** Structured interests drive personal scoring (replaces the old free-text profile). */
  private async loadInterests(userId: string): Promise<UserInterestDto[]> {
    const rows = await this.prisma.userInterest.findMany({
      where: { userId },
      select: { topicKey: true, stance: true, weight: true },
    });
    return rows.map((r) => ({
      topicKey: r.topicKey,
      stance: r.stance as InterestStance,
      weight: r.weight ?? undefined,
    }));
  }
}
