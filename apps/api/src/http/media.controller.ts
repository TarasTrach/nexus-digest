import { Controller, Get, NotFoundException, Param, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { S3Service } from '../media/s3.service';

/**
 * Public media proxy. Intentionally NOT behind InitDataGuard: <img>/<video> tags
 * cannot send initData headers, and the content is public news media. Streams the
 * item's stored object from S3 (private bucket) so the bucket is never exposed.
 */
@Controller('api/media')
export class MediaController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly s3: S3Service,
  ) {}

  @Get('item/:id')
  async item(
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const item = await this.prisma.digestItem.findUnique({
      where: { id },
      select: { mediaKey: true, mediaMime: true },
    });
    if (!item?.mediaKey) throw new NotFoundException('No media for this item');
    return this.stream(res, item.mediaKey, item.mediaMime ?? undefined);
  }

  @Get('poster/:id')
  async poster(
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const item = await this.prisma.digestItem.findUnique({
      where: { id },
      select: { mediaPosterKey: true },
    });
    if (!item?.mediaPosterKey) throw new NotFoundException('No poster for this item');
    return this.stream(res, item.mediaPosterKey, 'image/jpeg');
  }

  private async stream(res: Response, key: string, mime?: string): Promise<StreamableFile> {
    let obj;
    try {
      obj = await this.s3.getStream(key);
    } catch {
      throw new NotFoundException('Media object not found');
    }
    res.set({
      'Content-Type': mime ?? obj.contentType ?? 'application/octet-stream',
      // Shared national digest -> identical URL for all users, so cache hard.
      'Cache-Control': 'public, max-age=86400, immutable',
      ...(obj.contentLength ? { 'Content-Length': String(obj.contentLength) } : {}),
    });
    return new StreamableFile(obj.stream);
  }
}
