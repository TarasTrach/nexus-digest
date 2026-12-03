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

/** A global channel enriched with the requesting user's per-follow `active` flag. */
export interface UserChannelView extends Channel {
  followActive: boolean;
}

const SEARCH_LIMIT = 6;

@Injectable()
export class ChannelsService {
  private readonly logger = new Logger(ChannelsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mtproto: MtprotoClientService,
  ) {}

  /** Channels the user follows, each with their per-user `active` flag. */
  async listForUser(userId: string): Promise<UserChannelView[]> {
    const rows = await this.prisma.userChannel.findMany({
      where: { userId },
      include: { channel: true },
      orderBy: { channel: { title: 'asc' } },
    });
    return rows.map((r) => ({ ...r.channel, followActive: r.active }));
  }

  /** Active followed channel ids — used to scope the personal pipeline. */
  async activeChannelIdsForUser(userId: string): Promise<string[]> {
    const rows = await this.prisma.userChannel.findMany({
      where: { userId, active: true },
      select: { channelId: true },
    });
    return rows.map((r) => r.channelId);
  }

  /** tgIds the user already follows (for marking search results as added). */
  async followedTgIds(userId: string): Promise<Set<string>> {
    const rows = await this.prisma.userChannel.findMany({
      where: { userId },
      select: { channel: { select: { tgId: true } } },
    });
    return new Set(rows.map((r) => r.channel.tgId.toString()));
  }

  private normalize(input: string): string {
    return input
      .trim()
      .replace(/^https?:\/\/t\.me\//i, '')
      .replace(/^@/, '');
  }

  /**
   * Fetch live info for a resolvable channel ref (username). Pass `{ avatar: false }`
   * to skip the extra avatar download (e.g. bulk import) — subscribers still come
   * for free from getFullChat.
   */
  async fetchInfo(ref: string, opts: { avatar?: boolean } = {}): Promise<ChannelInfo> {
    const withAvatar = opts.avatar !== false;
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
      avatar: withAvatar ? await this.downloadAvatar(full.photo) : null,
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

  /**
   * Add (or refresh) a GLOBAL channel (+ its IngestState) without following it for
   * any user. Pass `{ withAvatar: false }` for fast bulk imports: skips the avatar
   * download and does not clobber an already-stored avatar on update.
   */
  async ensureGlobalChannel(input: string, opts: { withAvatar?: boolean } = {}): Promise<Channel> {
    const withAvatar = opts.withAvatar !== false;
    const ref = this.normalize(input);
    if (!ref) throw new Error('Порожнє імʼя каналу');

    const info = await this.fetchInfo(ref, { avatar: withAvatar });
    const channel = await this.prisma.channel.upsert({
      where: { tgId: BigInt(info.tgId) },
      update: {
        username: info.username,
        title: info.title,
        isActive: true,
        subscribers: info.subscribers,
        // Only overwrite the avatar when we actually fetched one.
        ...(withAvatar ? { avatar: info.avatar } : {}),
      },
      create: {
        tgId: BigInt(info.tgId),
        username: info.username,
        title: info.title,
        isActive: true,
        subscribers: info.subscribers,
        avatar: info.avatar,
      },
    });
    await this.prisma.ingestState.upsert({
      where: { channelId: channel.id },
      update: {},
      create: { channelId: channel.id, lastMessageId: 0 },
    });
    return channel;
  }

  /** Add (or refresh) a global channel and follow it for this user. */
  async addByUsername(input: string, userId: string): Promise<Channel> {
    const channel = await this.ensureGlobalChannel(input);
    await this.prisma.userChannel.upsert({
      where: { userId_channelId: { userId, channelId: channel.id } },
      update: { active: true },
      create: { userId, channelId: channel.id, active: true },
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

  /** Set the per-user active flag for a followed channel. */
  async setActive(channelId: string, active: boolean, userId: string): Promise<UserChannelView | null> {
    const existing = await this.prisma.userChannel.findUnique({
      where: { userId_channelId: { userId, channelId } },
    });
    if (!existing) return null;
    const updated = await this.prisma.userChannel.update({
      where: { userId_channelId: { userId, channelId } },
      data: { active },
      include: { channel: true },
    });
    return { ...updated.channel, followActive: updated.active };
  }

  async toggle(channelId: string, userId: string): Promise<UserChannelView | null> {
    const existing = await this.prisma.userChannel.findUnique({
      where: { userId_channelId: { userId, channelId } },
    });
    if (!existing) return null;
    const updated = await this.prisma.userChannel.update({
      where: { userId_channelId: { userId, channelId } },
      data: { active: !existing.active },
      include: { channel: true },
    });
    return { ...updated.channel, followActive: updated.active };
  }

  /** Unfollow: removes the user's follow; the global channel and its posts stay. */
  async remove(channelId: string, userId: string): Promise<void> {
    await this.prisma.userChannel
      .delete({ where: { userId_channelId: { userId, channelId } } })
      .catch(() => undefined);
  }
}
