import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { DIGEST_QUEUE, DigestJobData } from '../queue/queue.constants';
import { DigestPipelineService, PipelineResult } from './digest-pipeline.service';

@Processor(DIGEST_QUEUE)
export class DigestProcessor extends WorkerHost {
  private readonly logger = new Logger(DigestProcessor.name);

  constructor(private readonly pipeline: DigestPipelineService) {
    super();
  }

  async process(job: Job<DigestJobData>): Promise<PipelineResult> {
    this.logger.log(`Processing digest job ${job.id} (trigger=${job.data?.trigger ?? 'manual'})`);
    return this.pipeline.run(job.data ?? {});
  }
}
