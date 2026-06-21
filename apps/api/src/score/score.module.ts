import { Module } from '@nestjs/common';
import { LlmModule } from '../llm/llm.module';
import { ScoreService } from './score.service';

@Module({
  imports: [LlmModule],
  providers: [ScoreService],
  exports: [ScoreService],
})
export class ScoreModule {}
