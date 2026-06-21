import { join } from 'node:path';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './prisma/prisma.module';
import { LlmModule } from './llm/llm.module';
import { MtprotoModule } from './mtproto/mtproto.module';
import { IngestModule } from './ingest/ingest.module';
import { FilterModule } from './filter/filter.module';
import { EmbeddingModule } from './embedding/embedding.module';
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
  ],
  controllers: [HealthController],
})
export class AppModule {}
