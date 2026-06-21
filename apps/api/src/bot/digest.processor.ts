import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { DIGEST_QUEUE, DigestJobData } from '../queue/queue.constants';
import { DigestPipelineService, PipelineResult } from '../digest/digest-pipeline.service';
import { DeliveryService } from './delivery.service';

@Processor(DIGEST_QUEUE)
export class DigestProcessor extends WorkerHost {
  private readonly logger = new Logger(DigestProcessor.name);

  constructor(
    private readonly pipeline: DigestPipelineService,
    private readonly delivery: DeliveryService,
  ) {
    super();
  }

  async process(job: Job<DigestJobData>): Promise<PipelineResult> {
    this.logger.log(`Processing digest job ${job.id} (trigger=${job.data?.trigger ?? 'manual'})`);
    const result = await this.pipeline.run(job.data ?? {});
    await this.delivery.deliver(result.digestId);
    return result;
  }
}
