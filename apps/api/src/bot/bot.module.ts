import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TelegrafModule } from 'nestjs-telegraf';
import { DigestModule } from '../digest/digest.module';
import { ChannelsModule } from '../channels/channels.module';
import { UsersModule } from '../users/users.module';
import { BotUpdate } from './bot.update';
import { DeliveryService } from './delivery.service';
import { DigestProcessor } from './digest.processor';
import { ChannelImportProcessor } from './channel-import.processor';
import { DigestScheduler } from './digest.scheduler';

@Module({
  imports: [
    TelegrafModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        token: config.get<string>('BOT_TOKEN') ?? '',
      }),
    }),
    DigestModule,
    ChannelsModule,
    UsersModule,
  ],
  providers: [BotUpdate, DeliveryService, DigestProcessor, ChannelImportProcessor, DigestScheduler],
})
export class BotModule {}
