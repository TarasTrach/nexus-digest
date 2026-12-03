import { Module } from '@nestjs/common';
import { LlmModule } from '../llm/llm.module';
import { IngestModule } from '../ingest/ingest.module';
import { FilterModule } from '../filter/filter.module';
import { EmbeddingModule } from '../embedding/embedding.module';
import { DedupModule } from '../dedup/dedup.module';
import { ScoreModule } from '../score/score.module';
import { ChannelsModule } from '../channels/channels.module';
import { ComposeService } from './compose.service';
import { DigestPipelineService } from './digest-pipeline.service';
import { SharedPrepareService } from './shared-prepare.service';
import { SegmentDigestService } from './segment-digest.service';
import { SegmentCycleService } from './segment-cycle.service';

// Note: the BullMQ worker (DigestProcessor) and DigestScheduler live in BotModule,
// so they only run in the long-lived daemon process (nest start), not in one-shot scripts.
@Module({
  imports: [
    LlmModule,
    IngestModule,
    FilterModule,
    EmbeddingModule,
    DedupModule,
    ScoreModule,
    ChannelsModule,
  ],
  providers: [
    ComposeService,
    DigestPipelineService,
    SharedPrepareService,
    SegmentDigestService,
    SegmentCycleService,
  ],
  exports: [DigestPipelineService, SharedPrepareService, SegmentDigestService, SegmentCycleService],
})
export class DigestModule {}
