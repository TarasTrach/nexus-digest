import { Module } from '@nestjs/common';
import { ChannelsModule } from '../channels/channels.module';
import { UsersModule } from '../users/users.module';
import { LlmModule } from '../llm/llm.module';
import { DigestsController } from './digests.controller';
import { ChannelsController } from './channels.controller';
import { MeController } from './me.controller';
import { CountriesController } from './countries.controller';
import { TopicsController } from './topics.controller';
import { MediaController } from './media.controller';
import { DigestMapper } from './digest.mapper';
import { DigestResolverService } from './digest-resolver.service';
import { FeedRerankService } from './feed-rerank.service';
import { AiRerankService } from './ai-rerank.service';
import { FeedService } from './feed.service';
import { InitDataGuard } from './init-data.guard';

@Module({
  imports: [ChannelsModule, UsersModule, LlmModule],
  controllers: [
    DigestsController,
    ChannelsController,
    MeController,
    CountriesController,
    TopicsController,
    MediaController,
  ],
  providers: [
    DigestMapper,
    DigestResolverService,
    FeedRerankService,
    AiRerankService,
    FeedService,
    InitDataGuard,
  ],
})
export class HttpApiModule {}
