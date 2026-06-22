import { join } from 'node:path';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './prisma/prisma.module';
import { LlmModule } from './llm/llm.module';
import { MtprotoModule } from './mtproto/mtproto.module';
import { IngestModule } from './ingest/ingest.module';
import { FilterModule } from './filter/filter.module';
import { EmbeddingModule } from './embedding/embedding.module';
import { DedupModule } from './dedup/dedup.module';
import { ScoreModule } from './score/score.module';
import { QueueModule } from './queue/queue.module';
import { DigestModule } from './digest/digest.module';
import { HttpApiModule } from './http/http-api.module';
import { HealthController } from './health.controller';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [join(__dirname, '..', '..', '..', '.env')],
    }),
    PrismaModule,
    LlmModule,
    MtprotoModule,
    IngestModule,
    FilterModule,
    EmbeddingModule,
    DedupModule,
    ScoreModule,
    QueueModule,
    DigestModule,
    HttpApiModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
