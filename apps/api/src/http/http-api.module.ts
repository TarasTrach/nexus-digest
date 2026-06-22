import { Module } from '@nestjs/common';
import { DigestsController } from './digests.controller';
import { DigestMapper } from './digest.mapper';
import { InitDataGuard } from './init-data.guard';

@Module({
  controllers: [DigestsController],
  providers: [DigestMapper, InitDataGuard],
})
export class HttpApiModule {}
