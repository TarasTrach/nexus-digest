import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { IngestService } from '../ingest/ingest.service';
import { FilterService } from '../filter/filter.service';
import { EmbeddingService } from '../embedding/embedding.service';
import { DedupService } from '../dedup/dedup.service';
import { ScoreService } from '../score/score.service';
import { ComposeService } from './compose.service';
import { DigestJobData } from '../queue/queue.constants';

const DEFAULT_WINDOW_HOURS = 24;
const DEFAULT_SIGNAL_BUDGET = 12;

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
    private readonly ingest: IngestService,
    private readonly filter: FilterService,
    private readonly embedding: EmbeddingService,
    private readonly dedup: DedupService,
    private readonly score: ScoreService,
    private readonly compose: ComposeService,
  ) {}

  async run(opts: DigestJobData = {}): Promise<PipelineResult> {
    const settings = await this.prisma.settings.findUnique({ where: { id: 'default' } });
    const signalBudget = opts.signalBudget ?? settings?.signalBudget ?? DEFAULT_SIGNAL_BUDGET;
    const windowHours = opts.windowHours ?? DEFAULT_WINDOW_HOURS;
    const model = settings?.model ?? 'gemini-2.5-flash-lite';

    const digest = await this.prisma.digest.create({
      data: {
        date: new Date(),
        model,
        status: 'pending',
        userId: settings?.userId ?? null,
        params: { ...opts, signalBudget, windowHours },
      },
    });
    const ctx = { digestId: digest.id };
    this.logger.log(`Pipeline start (digest ${digest.id}, trigger=${opts.trigger ?? 'manual'})`);

    try {
      if (!opts.skipIngest) {
        await this.ingest.runAll();
      }
      await this.filter.run(ctx);
      await this.embedding.run(ctx);

      const clusters = await this.dedup.clusterRecent(windowHours);
      const scored = await this.score.scoreClusters(clusters, ctx);
      const items = await this.compose.compose(digest.id, scored, signalBudget, ctx);

      const agg = await this.prisma.llmCall.aggregate({
        _sum: { costUsd: true },
        where: { digestId: digest.id },
      });
      const costUsd = agg._sum.costUsd ?? 0;

      await this.prisma.digest.update({
        where: { id: digest.id },
        data: { status: 'ready', costUsd },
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
}
