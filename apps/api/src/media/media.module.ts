import { Global, Module } from '@nestjs/common';
import { S3Service } from './s3.service';
import { MediaEnrichService } from './media-enrich.service';

// Global so the digest pipelines (enrichment) and the HTTP media proxy can both
// use it without threading imports. Depends only on already-global Prisma/Mtproto.
@Global()
@Module({
  providers: [S3Service, MediaEnrichService],
  exports: [S3Service, MediaEnrichService],
})
export class MediaModule {}
