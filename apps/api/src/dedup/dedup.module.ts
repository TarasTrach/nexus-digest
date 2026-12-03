import { Module } from '@nestjs/common';
import { DedupService } from './dedup.service';
import { RepeatGuardService } from './repeat-guard.service';

@Module({
  providers: [DedupService, RepeatGuardService],
  exports: [DedupService, RepeatGuardService],
})
export class DedupModule {}
