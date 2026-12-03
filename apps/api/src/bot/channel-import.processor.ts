import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';
import { ChannelsService } from '../channels/channels.service';
import { withFloodRetry } from '../mtproto/flood.util';
import {
  CHANNEL_IMPORT_QUEUE,
  ChannelImportJobData,
  ChannelImportProgress,
} from '../queue/queue.constants';

// Gentle pacing between Telegram resolves to stay under FLOOD_WAIT.
const RESOLVE_DELAY_MS = 1200;
const MAX_FAILURES = 100;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalize(input: string): string {
  return input
    .trim()
    .replace(/^https?:\/\/t\.me\//i, '')
    .replace(/^@/, '')
    .trim();
}

/**
 * Bulk-imports channels into a segment in the background: resolves each username
 * (skipping already-known channels to avoid Telegram calls), links it to the
 * segment as active, and reports progress via the BullMQ job. Daemon-only (lives
 * in BotModule like DigestProcessor), worker concurrency 1 to avoid hammering mtproto.
 */
@Processor(CHANNEL_IMPORT_QUEUE, { concurrency: 1 })
export class ChannelImportProcessor extends WorkerHost {
  private readonly logger = new Logger(ChannelImportProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly channels: ChannelsService,
  ) {
    super();
  }

  async process(job: Job<ChannelImportJobData>): Promise<ChannelImportProgress> {
    const { segmentId, usernames } = job.data;
    const p: ChannelImportProgress = {
      total: usernames.length,
      done: 0,
      added: 0,
      linked: 0,
      skipped: 0,
      failed: 0,
      failures: [],
    };
    this.logger.log(`Importing ${p.total} channels into segment ${segmentId}`);

    const linked = new Set(
      (
        await this.prisma.segmentChannel.findMany({
          where: { segmentId },
          select: { channelId: true },
        })
      ).map((r) => r.channelId),
    );

    for (const raw of usernames) {
      const username = normalize(raw);
      if (!username) {
        p.done++;
        continue;
      }
      try {
        const known = await this.prisma.channel.findFirst({
          where: { username: { equals: username, mode: 'insensitive' } },
          select: { id: true },
        });

        let channelId: string;
        if (known) {
          channelId = known.id;
          if (linked.has(channelId)) p.skipped++;
          else p.linked++;
        } else {
          const ch = await withFloodRetry(
            () => this.channels.ensureGlobalChannel(username, { withAvatar: false }),
            {
              onWait: async (seconds) => {
                p.note = `Rate-limited by Telegram — waiting ${seconds}s…`;
                await job.updateProgress(p);
              },
            },
          );
          if (p.note) {
            p.note = undefined;
            await job.updateProgress(p);
          }
          channelId = ch.id;
          if (linked.has(channelId)) p.skipped++;
          else p.added++;
          await sleep(RESOLVE_DELAY_MS);
        }

        await this.prisma.segmentChannel.upsert({
          where: { segmentId_channelId: { segmentId, channelId } },
          update: { active: true },
          create: { segmentId, channelId, active: true },
        });
        linked.add(channelId);
      } catch (err) {
        p.failed++;
        if (p.failures.length < MAX_FAILURES) {
          p.failures.push({ username, error: (err as Error).message });
        }
        this.logger.warn(`Import failed for @${username}: ${(err as Error).message}`);
      }
      p.done++;
      await job.updateProgress(p);
    }

    this.logger.log(
      `Import done (segment ${segmentId}): +${p.added} added, ${p.linked} linked, ${p.skipped} skipped, ${p.failed} failed`,
    );
    return p;
  }
}
