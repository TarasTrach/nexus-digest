import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Readable } from 'node:stream';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';

export interface ObjectStream {
  stream: Readable;
  contentType?: string;
  contentLength?: number;
}

/**
 * Thin wrapper over an S3-compatible bucket (MinIO locally, self-hosted/AWS in
 * prod — only S3_ENDPOINT/creds differ). Stores digest media; the app never keeps
 * media bytes in Postgres. All config is env-driven so the code is deploy-agnostic.
 */
@Injectable()
export class S3Service {
  private readonly logger = new Logger(S3Service.name);
  private client?: S3Client;
  private readonly bucket: string;

  constructor(private readonly config: ConfigService) {
    this.bucket = this.config.get<string>('S3_BUCKET') ?? '';
  }

  /** True when the minimum S3 config is present; media features no-op otherwise. */
  isConfigured(): boolean {
    return Boolean(
      this.config.get('S3_ENDPOINT') &&
        this.bucket &&
        this.config.get('S3_ACCESS_KEY') &&
        this.config.get('S3_SECRET_KEY'),
    );
  }

  private getClient(): S3Client {
    if (!this.client) {
      this.client = new S3Client({
        endpoint: this.config.get<string>('S3_ENDPOINT'),
        region: this.config.get<string>('S3_REGION') ?? 'us-east-1',
        // MinIO / self-hosted need path-style addressing.
        forcePathStyle: String(this.config.get('S3_FORCE_PATH_STYLE') ?? 'true') !== 'false',
        credentials: {
          accessKeyId: this.config.get<string>('S3_ACCESS_KEY') ?? '',
          secretAccessKey: this.config.get<string>('S3_SECRET_KEY') ?? '',
        },
      });
    }
    return this.client;
  }

  /** Upload a stream/buffer under `key`; multipart-streams so large files stay off-heap. */
  async put(key: string, body: Readable | Buffer | Uint8Array, contentType?: string): Promise<void> {
    const upload = new Upload({
      client: this.getClient(),
      params: { Bucket: this.bucket, Key: key, Body: body, ContentType: contentType },
    });
    await upload.done();
  }

  /** Open a read stream for `key` (used by the media proxy endpoint). */
  async getStream(key: string): Promise<ObjectStream> {
    const res = await this.getClient().send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    return {
      stream: res.Body as Readable,
      contentType: res.ContentType,
      contentLength: res.ContentLength,
    };
  }
}
