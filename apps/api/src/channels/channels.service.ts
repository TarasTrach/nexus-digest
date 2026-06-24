import { Injectable, Logger } from '@nestjs/common';
import type { Channel } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MtprotoClientService } from '../mtproto/mtproto.client.service';

export interface ChannelInfo {
  tgId: string;
  username: string | null;
  title: string;
  subscribers: number | null;
  avatar: string | null;
}

const SEARCH_LIMIT = 6;

@Injectable()
export class ChannelsService {
  private readonly logger = new Logger(ChannelsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mtproto: MtprotoClientService,
  ) {}

  list(): Promise<Channel[]> {
    return this.prisma.channel.findMany({ orderBy: { title: 'asc' } });
  }

  private normalize(input: string): string {
    return input
      .trim()
      .replace(/^https?:\/\/t\.me\//i, '')
      .replace(/^@/, '');
  }

  /** Fetch live info (subscribers + avatar) for a resolvable channel ref (username). */
  async fetchInfo(ref: string): Promise<ChannelInfo> {
    await this.mtproto.ensureStarted();
    const client = this.mtproto.getClient();
    // mtcute's high-level types are heavily generic; access fields defensively.
    const full = (await client.getFullChat(ref)) as unknown as {
      id: number | bigint;
      username?: string | null;
      title?: string;
      membersCount?: number | null;
      photo?: unknown;
    };

    return {
      tgId: String(full.id),
      username: full.username ?? null,
      title: full.title ?? this.normalize(ref),
      subscribers: typeof full.membersCount === 'number' ? full.membersCount : null,
      avatar: await this.downloadAvatar(full.photo),
    };
  }

  private async downloadAvatar(photo: unknown): Promise<string | null> {
    if (!photo) return null;
    try {
      const p = photo as { small?: unknown; big?: unknown };
      const loc = (p.small ?? p.big ?? photo) as never;
      const buf = await this.mtproto.getClient().downloadAsBuffer(loc);
      return `data:image/jpeg;base64,${Buffer.from(buf).toString('base64')}`;
    } catch (err) {
      this.logger.warn(`Avatar download failed: ${(err as Error).message}`);
      return null;
    }
  }

  async addByUsername(input: string): Promise<Channel> {
    const ref = this.normalize(input);
    if (!ref) throw new Error('Порожнє імʼя каналу');

    const info = await this.fetchInfo(ref);
    const channel = await this.prisma.channel.upsert({
      where: { tgId: BigInt(info.tgId) },
      update: {
        username: info.username,
        title: info.title,
        isActive: true,
        subscribers: info.subscribers,
        avatar: info.avatar,
      },
      create: {
        tgId: BigInt(info.tgId),
        username: info.username,
        title: info.title,
        isActive: true,
        subscribers: info.subscribers,
        avatar: info.avatar,
        userId: process.env.DIGEST_USER_ID || null,
      },
    });
    await this.prisma.ingestState.upsert({
      where: { channelId: channel.id },
      update: {},
      create: { channelId: channel.id, lastMessageId: 0 },
    });
    return channel;
  }

  /** Global public-channel search (mtcute has no high-level wrapper → raw contacts.search). */
  async search(query: string): Promise<ChannelInfo[]> {
    const q = query.trim();
    if (q.length < 2) return [];

    await this.mtproto.ensureStarted();
    const client = this.mtproto.getClient() as unknown as {
      call: (req: object) => Promise<{ chats?: unknown[] }>;
    };
    const res = await client.call({ _: 'contacts.search', q, limit: 20 });

    const channels = (res.chats ?? []).filter((c) => {
      const ch = c as { _?: string; broadcast?: boolean; username?: string; usernames?: unknown[] };
      return ch._ === 'channel' && ch.broadcast && (ch.username || (ch.usernames?.length ?? 0) > 0);
    });

    const out: ChannelInfo[] = [];
    for (const c of channels.slice(0, SEARCH_LIMIT)) {
      const ch = c as { username?: string; usernames?: { username?: string }[] };
      const username = ch.username ?? ch.usernames?.[0]?.username;
      if (!username) continue;
      try {
        out.push(await this.fetchInfo(username));
      } catch (err) {
        this.logger.warn(`Search info failed for @${username}: ${(err as Error).message}`);
      }
    }
    return out;
  }

  async setActive(id: string, isActive: boolean): Promise<Channel | null> {
    const channel = await this.prisma.channel.findUnique({ where: { id } });
    if (!channel) return null;
    return this.prisma.channel.update({ where: { id }, data: { isActive } });
  }

  async toggle(id: string): Promise<Channel | null> {
    const channel = await this.prisma.channel.findUnique({ where: { id } });
    if (!channel) return null;
    return this.prisma.channel.update({ where: { id }, data: { isActive: !channel.isActive } });
  }

  async remove(id: string): Promise<void> {
    await this.prisma.channel.delete({ where: { id } }).catch(() => undefined);
  }
}
