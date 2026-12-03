import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { CHANNEL_IMPORT_QUEUE, DIGEST_QUEUE, parseRedisConnection } from './queue.constants';

@Global()
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: parseRedisConnection(
          config.get<string>('REDIS_URL') ?? 'redis://localhost:6379',
        ),
      }),
    }),
    BullModule.registerQueue({ name: DIGEST_QUEUE }),
    BullModule.registerQueue({ name: CHANNEL_IMPORT_QUEUE }),
  ],
  exports: [BullModule],
})
export class QueueModule {}
