import { Module } from '@nestjs/common';
import { ChannelsModule } from '../channels/channels.module';
import { DigestsController } from './digests.controller';
import { ChannelsController } from './channels.controller';
import { DigestMapper } from './digest.mapper';
import { InitDataGuard } from './init-data.guard';

@Module({
  imports: [ChannelsModule],
  controllers: [DigestsController, ChannelsController],
  providers: [DigestMapper, InitDataGuard],
})
export class HttpApiModule {}
