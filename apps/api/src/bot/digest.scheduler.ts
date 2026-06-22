import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';
import { DIGEST_QUEUE, DigestJobData } from '../queue/queue.constants';

function cronEnabled(): boolean {
  return ['1', 'true', 'yes'].includes((process.env.ENABLE_CRON ?? '').toLowerCase());
}

@Injectable()
export class DigestScheduler implements OnModuleInit {
  private readonly logger = new Logger(DigestScheduler.name);

  constructor(
    @InjectQueue(DIGEST_QUEUE) private readonly queue: Queue<DigestJobData>,
    private readonly prisma: PrismaService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!cronEnabled()) {
      // Clean slate so stale/missed occurrences (incl. stalled jobs from a killed
      // dev process) never fire a full pipeline on boot. App-scoped to the digest queue.
      try {
        await this.queue.obliterate({ force: true });
      } catch (err) {
        this.logger.warn(`Could not obliterate digest queue: ${(err as Error).message}`);
      }
      this.logger.log('Daily cron disabled (set ENABLE_CRON=1 to enable scheduled digests).');
      return;
    }

    // Enabled: remove any existing schedulers to avoid duplicates, then (re)register.
    await this.clearSchedulers();

    const settings = await this.prisma.settings.findUnique({ where: { id: 'default' } });
    const cron = settings?.scheduleCron ?? process.env.DIGEST_CRON ?? '0 8 * * *';

    await this.queue.add(
      'scheduled',
      { trigger: 'cron' },
      { repeat: { pattern: cron }, removeOnComplete: 50, removeOnFail: 50 },
    );
    this.logger.log(`Daily digest scheduled with cron "${cron}"`);
  }

  private async clearSchedulers(): Promise<void> {
    const q = this.queue as unknown as {
      getJobSchedulers?: () => Promise<{ key?: string; id?: string }[]>;
      removeJobScheduler?: (id: string) => Promise<unknown>;
      getRepeatableJobs?: () => Promise<{ key: string }[]>;
      removeRepeatableByKey?: (key: string) => Promise<unknown>;
    };
    try {
      if (q.getJobSchedulers && q.removeJobScheduler) {
        const schedulers = await q.getJobSchedulers();
        for (const s of schedulers) {
          const id = s.id ?? s.key;
          if (id) await q.removeJobScheduler(id);
        }
      } else if (q.getRepeatableJobs && q.removeRepeatableByKey) {
        const repeatables = await q.getRepeatableJobs();
        for (const r of repeatables) await q.removeRepeatableByKey(r.key);
      }
    } catch (err) {
      this.logger.warn(`Could not clear schedulers: ${(err as Error).message}`);
    }
  }
}
