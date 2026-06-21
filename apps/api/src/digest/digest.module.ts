import { Module } from '@nestjs/common';
import { LlmModule } from '../llm/llm.module';
import { IngestModule } from '../ingest/ingest.module';
import { FilterModule } from '../filter/filter.module';
import { EmbeddingModule } from '../embedding/embedding.module';
import { DedupModule } from '../dedup/dedup.module';
import { ScoreModule } from '../score/score.module';
import { ComposeService } from './compose.service';
import { DigestPipelineService } from './digest-pipeline.service';

// Note: the BullMQ worker (DigestProcessor) and DigestScheduler live in BotModule,
// so they only run in the long-lived daemon process (nest start), not in one-shot scripts.
@Module({
  imports: [LlmModule, IngestModule, FilterModule, EmbeddingModule, DedupModule, ScoreModule],
  providers: [ComposeService, DigestPipelineService],
  exports: [DigestPipelineService],
})
export class DigestModule {}
