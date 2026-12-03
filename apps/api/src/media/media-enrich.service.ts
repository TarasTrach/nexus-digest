import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { MtprotoClientService } from '../mtproto/mtproto.client.service';
import { withFloodRetry } from '../mtproto/flood.util';
import { S3Service } from './s3.service';

const DEFAULT_MAX_BYTES = 50 * 1024 * 1024;
const MEDIA_TYPES = ['photo', 'video'] as const;

interface Candidate {
  tgMessageId: number;
  channelRef: string | number;
  channelUsername: string | null;
}

/** Minimal shape of the fields we read off an mtcute media object (heavy generics). */
interface MediaLike {
  type?: string;
  fileSize?: number;
  mimeType?: string;
}

/**
 * Attaches ONE representative media (photo/video) to each item of a freshly composed
 * digest: pick a random source post that carries media, download it via mtproto when
 * under the size cap, and store it in S3. Best-effort per item (never throws). When
 * `enabled` is false (e.g. the --skip-ingest test path) it is skipped entirely, so no
 * second mtproto client is ever started.
 */
@Injectable()
export class MediaEnrichService {
  private readonly logger = new Logger(MediaEnrichService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mtproto: MtprotoClientService,
    private readonly s3: S3Service,
    private readonly config: ConfigService,
  ) {}

  async enrich(digestId: string, opts: { enabled?: boolean } = {}): Promise<void> {
    if (opts.enabled === false) return;
    if (!this.s3.isConfigured()) {
      this.logger.warn('S3 not configured; skipping media enrichment.');
      return;
    }

    const prefix = this.config.get<string>('MEDIA_PREFIX') ?? 'digest-media';
    const maxBytes = Number(this.config.get('MEDIA_MAX_BYTES')) || DEFAULT_MAX_BYTES;

    const items = await this.prisma.digestItem.findMany({
      where: { digestId },
      select: { id: true, sourcePostIds: true },
    });
    if (items.length === 0) return;

    await this.mtproto.ensureStarted();
    const client = this.mtproto.getClient();

    let enriched = 0;
    for (const item of items) {
      try {
        const candidates = shuffle(await this.candidatesFor(item.sourcePostIds));
        for (const c of candidates) {
          if (await this.tryOne(client, digestId, item.id, c, prefix, maxBytes)) {
            enriched++;
            break;
          }
        }
      } catch (err) {
        this.logger.warn(`Media enrich failed for item ${item.id}: ${(err as Error).message}`);
      }
    }
    this.logger.log(`Media: enriched ${enriched}/${items.length} items for digest ${digestId}.`);
  }

  /** Source posts (of one item) that carry a photo/video, with channel ref info. */
  private async candidatesFor(postIds: string[]): Promise<Candidate[]> {
    if (postIds.length === 0) return [];
    const posts = await this.prisma.post.findMany({
      where: { id: { in: postIds }, hasMedia: true, mediaType: { in: [...MEDIA_TYPES] } },
      select: { tgMessageId: true, channel: { select: { username: true, tgId: true } } },
    });
    return posts.map((p) => ({
      tgMessageId: p.tgMessageId,
      channelRef: p.channel.username ?? Number(p.channel.tgId),
      channelUsername: p.channel.username,
    }));
  }

  /** Fetch, size-check, download and store one candidate's media; returns success. */
  private async tryOne(
    client: ReturnType<MtprotoClientService['getClient']>,
    digestId: string,
    itemId: string,
    c: Candidate,
    prefix: string,
    maxBytes: number,
  ): Promise<boolean> {
    const msg = await withFloodRetry(async () => {
      const peer = await client.resolvePeer(c.channelRef);
      return client.getMessages(peer, [c.tgMessageId]);
    });

    const rawMedia = msg[0]?.media;
    const media = rawMedia as MediaLike | null | undefined;
    if (!media?.type || !MEDIA_TYPES.includes(media.type as (typeof MEDIA_TYPES)[number])) return false;
    // Size is known for videos/documents; photos are always small (size may be undefined).
    if (typeof media.fileSize === 'number' && media.fileSize > maxBytes) return false;

    const isVideo = media.type === 'video';
    const mime = isVideo ? media.mimeType ?? 'video/mp4' : 'image/jpeg';
    const ext = isVideo ? extFromMime(mime) : 'jpg';
    const key = `${prefix}/${digestId}/${itemId}.${ext}`;

    // Stream straight from Telegram into S3 (no full-file buffering in memory).
    const stream = client.downloadAsNodeStream(rawMedia as never);
    await this.s3.put(key, stream, mime);

    // For videos, also store a preview frame (poster) so the card is not blank before
    // playback. Best-effort — a missing poster just falls back to a blank frame.
    const posterKey = isVideo
      ? await this.tryPoster(client, rawMedia, `${prefix}/${digestId}/${itemId}_poster.jpg`)
      : null;

    await this.prisma.digestItem.update({
      where: { id: itemId },
      data: {
        mediaKey: key,
        mediaType: isVideo ? 'video' : 'photo',
        mediaMime: mime,
        mediaPosterKey: posterKey,
        mediaSourceUrl: c.channelUsername
          ? `https://t.me/${c.channelUsername}/${c.tgMessageId}`
          : null,
      },
    });
    return true;
  }

  /** Download a video's largest static (non-animated) thumbnail as a JPEG poster. */
  private async tryPoster(
    client: ReturnType<MtprotoClientService['getClient']>,
    rawMedia: unknown,
    key: string,
  ): Promise<string | null> {
    try {
      const thumbs =
        (rawMedia as { thumbnails?: { width: number; isVideo: boolean }[] }).thumbnails ?? [];
      const images = thumbs.filter((t) => !t.isVideo && Number.isFinite(t.width));
      if (images.length === 0) return null;
      const best = images.reduce((a, b) => (b.width > a.width ? b : a));
      const buf = await client.downloadAsBuffer(best as never);
      await this.s3.put(key, Buffer.from(buf), 'image/jpeg');
      return key;
    } catch (err) {
      this.logger.warn(`Poster fetch failed: ${(err as Error).message}`);
      return null;
    }
  }
}

/** In-place Fisher-Yates shuffle; returns the same array for chaining. */
function shuffle<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function extFromMime(mime: string): string {
  if (mime.includes('webm')) return 'webm';
  if (mime.includes('quicktime')) return 'mov';
  return 'mp4';
}
