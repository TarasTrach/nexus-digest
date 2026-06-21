import { Module } from '@nestjs/common';
import { LlmModule } from '../llm/llm.module';
import { IngestModule } from '../ingest/ingest.module';
import { FilterModule } from '../filter/filter.module';
import { EmbeddingModule } from '../embedding/embedding.module';
import { DedupModule } from '../dedup/dedup.module';
import { ScoreModule } from '../score/score.module';
import { ComposeService } from './compose.service';
import { DigestPipelineService } from './digest-pipeline.service';
import { DigestProcessor } from './digest.processor';
import { DigestScheduler } from './digest.scheduler';

@Module({
  imports: [LlmModule, IngestModule, FilterModule, EmbeddingModule, DedupModule, ScoreModule],
  providers: [ComposeService, DigestPipelineService, DigestProcessor, DigestScheduler],
  exports: [DigestPipelineService],
})
export class DigestModule {}
