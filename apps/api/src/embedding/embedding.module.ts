import { Module } from '@nestjs/common';
import { LlmModule } from '../llm/llm.module';
import { EmbeddingService } from './embedding.service';

@Module({
  imports: [LlmModule],
  providers: [EmbeddingService],
  exports: [EmbeddingService],
})
export class EmbeddingModule {}
