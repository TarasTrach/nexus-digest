import { Module } from '@nestjs/common';
import { LlmModule } from '../llm/llm.module';
import { ScoreService } from './score.service';
import { ScoreHistoryService } from './score-history.service';

@Module({
  imports: [LlmModule],
  providers: [ScoreService, ScoreHistoryService],
  exports: [ScoreService],
})
export class ScoreModule {}
