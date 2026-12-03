import { Injectable, Logger } from '@nestjs/common';
import type { Channel } from '@prisma/client';
import type { Message } from '@mtcute/node';
import { PrismaService } from '../prisma/prisma.service';
import { MtprotoClientService } from '../mtproto/mtproto.client.service';
import { withFloodRetry } from '../mtproto/flood.util';
import { toJsonSafe } from './json-safe';

export interface IngestResult {
  channel: string;
  added: number;
  error?: string;
}

// Cold-start depth (first sight of a channel, lastMessageId=0). Aligned to the
// 24h digest window + a small margin; older posts would be filtered/embedded but
// never enter the digest, so pulling more is wasted cost.
const BACKFILL_MS = 26 * 60 * 60 * 1000;
// Hard safety cap on messages pulled per channel per run.
const MAX_PER_RUN = 500;
// Gentle pause between channels to stay friendly with rate limits.
const PER_CHANNEL_DELAY_MS = 1500;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

@Injectable()
export class IngestService {
  private readonly logger = new Logger(IngestService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mtproto: MtprotoClientService,
  ) {}

  async runAll(): Promise<IngestResult[]> {
    // Global ingest: active channels that are either followed by a user (personal)
    // or curated into a segment (shared) — otherwise segment-only channels never ingest.
    const channels = await this.prisma.channel.findMany({
      where: {
        isActive: true,
        OR: [{ followers: { some: { active: true } } }, { segments: { some: { active: true } } }],
      },
    });
    if (channels.length === 0) {
      this.logger.warn('No active followed channels to ingest. Add one with add-channel.');
      return [];
    }

    // Connect and load the session/peers repository before resolving peers.
    await this.mtproto.ensureStarted();

    const results: IngestResult[] = [];
    for (const channel of channels) {
      const label = channel.username ? `@${channel.username}` : channel.title;
      try {
        // Pause + retry this channel on FLOOD_WAIT instead of skipping it.
        const added = await withFloodRetry(() => this.ingestChannel(channel), {
          onWait: (seconds, attempt) =>
            this.logger.warn(`${label}: FLOOD_WAIT ${seconds}s (attempt ${attempt}); waiting`),
        });
        results.push({ channel: label, added });
        this.logger.log(`${label}: ${added} new posts`);
      } catch (err) {
        const message = (err as Error).message;
        this.logger.error(`${label}: ingest failed - ${message}`);
        results.push({ channel: label, added: 0, error: message });
      }
      await sleep(PER_CHANNEL_DELAY_MS);
    }
    return results;
  }

  private async ingestChannel(channel: Channel): Promise<number> {
    const client = this.mtproto.getClient();

    const state = await this.prisma.ingestState.findUnique({ where: { channelId: channel.id } });
    const lastMessageId = state?.lastMessageId ?? 0;
    const cutoff = Date.now() - BACKFILL_MS;

    const ref = channel.username ?? Number(channel.tgId);
    const peer = await client.resolvePeer(ref);

    // History is returned newest-first. Collect everything newer than lastMessageId
    // (and, on first run, newer than the 48h cutoff).
    const fresh: Message[] = [];
    let maxId = lastMessageId;

    for await (const msg of client.iterHistory(peer, { limit: MAX_PER_RUN })) {
      if (msg.id <= lastMessageId) break;
      if (lastMessageId === 0 && msg.date.getTime() < cutoff) break;
      fresh.push(msg);
      if (msg.id > maxId) maxId = msg.id;
      if (fresh.length >= MAX_PER_RUN) break;
    }

    // Insert oldest-first for stable ordering.
    fresh.reverse();
    for (const msg of fresh) {
      await this.upsertPost(channel.id, msg);
    }

    await this.prisma.ingestState.upsert({
      where: { channelId: channel.id },
      update: { lastMessageId: maxId, lastPolledAt: new Date() },
      create: { channelId: channel.id, lastMessageId: maxId, lastPolledAt: new Date() },
    });

    return fresh.length;
  }

  private async upsertPost(channelId: string, msg: Message): Promise<void> {
    const media = msg.media;
    await this.prisma.post.upsert({
      where: { channelId_tgMessageId: { channelId, tgMessageId: msg.id } },
      // Append-only: never clobber analysis fields (embedding/adScore) on re-ingest.
      update: {},
      create: {
        channelId,
        tgMessageId: msg.id,
        date: msg.date,
        text: msg.text ?? '',
        hasMedia: Boolean(media),
        mediaType: media?.type ?? null,
        raw: toJsonSafe(msg.raw) as object,
      },
    });
  }
}
