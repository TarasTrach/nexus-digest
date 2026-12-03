import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { DIGEST_QUEUE, DigestJobData } from '../queue/queue.constants';
import { DigestPipelineService } from '../digest/digest-pipeline.service';
import { SegmentCycleService } from '../digest/segment-cycle.service';
import { DeliveryService } from './delivery.service';

@Processor(DIGEST_QUEUE)
export class DigestProcessor extends WorkerHost {
  private readonly logger = new Logger(DigestProcessor.name);

  constructor(
    private readonly pipeline: DigestPipelineService,
    private readonly segmentCycle: SegmentCycleService,
    private readonly delivery: DeliveryService,
  ) {
    super();
  }

  async process(job: Job<DigestJobData>): Promise<unknown> {
    const data = job.data ?? {};
    this.logger.log(
      `Processing job ${job.id} (kind=${data.kind ?? 'personal'}, trigger=${data.trigger ?? 'manual'})`,
    );

    // Shared segment batch: prepare content + compute national digests (no bot delivery).
    if (data.kind === 'segment-cycle') {
      return this.segmentCycle.runCycle();
    }

    // Personal pipeline: generate + deliver to the target user.
    const result = await this.pipeline.run(data);
    await this.delivery.deliver(result.digestId);
    return result;
  }
}
