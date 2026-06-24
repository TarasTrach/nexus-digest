import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TelegrafModule } from 'nestjs-telegraf';
import { DigestModule } from '../digest/digest.module';
import { ChannelsModule } from '../channels/channels.module';
import { BotUpdate } from './bot.update';
import { DeliveryService } from './delivery.service';
import { DigestProcessor } from './digest.processor';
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
  ],
  providers: [BotUpdate, DeliveryService, DigestProcessor, DigestScheduler],
})
export class BotModule {}
