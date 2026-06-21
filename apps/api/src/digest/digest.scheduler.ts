import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';
import { DIGEST_QUEUE, DigestJobData } from '../queue/queue.constants';

@Injectable()
export class DigestScheduler implements OnModuleInit {
  private readonly logger = new Logger(DigestScheduler.name);

  constructor(
    @InjectQueue(DIGEST_QUEUE) private readonly queue: Queue<DigestJobData>,
    private readonly prisma: PrismaService,
  ) {}

  async onModuleInit(): Promise<void> {
    const settings = await this.prisma.settings.findUnique({ where: { id: 'default' } });
    const cron = settings?.scheduleCron ?? process.env.DIGEST_CRON ?? '0 8 * * *';

    // Re-adding an identical repeatable job is idempotent (keyed by name + pattern).
    await this.queue.add(
      'scheduled',
      { trigger: 'cron' },
      { repeat: { pattern: cron }, removeOnComplete: 50, removeOnFail: 50 },
    );
    this.logger.log(`Daily digest scheduled with cron "${cron}"`);
  }
}
