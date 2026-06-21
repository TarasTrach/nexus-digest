import { Module } from '@nestjs/common';
import { LlmModule } from '../llm/llm.module';
import { FilterService } from './filter.service';

@Module({
  imports: [LlmModule],
  providers: [FilterService],
  exports: [FilterService],
})
export class FilterModule {}
