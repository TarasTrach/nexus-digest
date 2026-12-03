import type { PrismaClient } from '@prisma/client';
import type {
  ChannelView,
  DigestStore,
  DigestSummary,
  DigestView,
  PostHit,
} from './store';

const PUBLIC_STATUSES = ['ready', 'delivered'];

const toDay = (date: Date): string => date.toISOString().slice(0, 10);

export class PrismaDigestStore implements DigestStore {
  constructor(private readonly prisma: PrismaClient) {}

  async listDigests(args: { limit: number; language?: string }): Promise<DigestSummary[]> {
    const rows = await this.prisma.digest.findMany({
      where: {
        kind: 'segment',
        status: { in: PUBLIC_STATUSES },
        ...(args.language ? { language: args.language } : {}),
      },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      take: args.limit,
      select: {
        id: true,
        date: true,
        language: true,
        status: true,
        segmentId: true,
        _count: { select: { items: true } },
      },
    });
    return rows.map((row) => ({
      id: row.id,
      date: toDay(row.date),
      language: row.language,
      status: row.status,
      segmentId: row.segmentId,
      itemCount: row._count.items,
    }));
  }

  async getDigest(args: { id?: string; date?: string; language?: string }): Promise<DigestView | null> {
    const row = await this.prisma.digest.findFirst({
      where: {
        kind: 'segment',
        status: { in: PUBLIC_STATUSES },
        ...(args.id ? { id: args.id } : {}),
        ...(args.date ? { date: new Date(`${args.date}T00:00:00.000Z`) } : {}),
        ...(args.language ? { language: args.language } : {}),
      },
      orderBy: { createdAt: 'desc' },
      include: { items: { orderBy: { order: 'asc' } } },
    });
    if (!row) return null;
    return {
      id: row.id,
      date: toDay(row.date),
      language: row.language,
      status: row.status,
      segmentId: row.segmentId,
      itemCount: row.items.length,
      items: row.items.map((item) => ({
        title: item.title,
        summary: item.summary,
        importance: item.importance,
        topicKey: item.topicKey,
        sourceCount: item.sourceCount,
        links: item.links,
      })),
    };
  }

  async searchPosts(args: { query: string; since: Date; limit: number }): Promise<PostHit[]> {
    const rows = await this.prisma.post.findMany({
      where: {
        text: { contains: args.query, mode: 'insensitive' },
        date: { gte: args.since },
        channel: { isActive: true },
      },
      orderBy: { date: 'desc' },
      take: args.limit,
      select: {
        tgMessageId: true,
        date: true,
        text: true,
        channel: { select: { title: true, username: true } },
      },
    });
    return rows.map((row) => ({
      channelTitle: row.channel.title,
      channelUsername: row.channel.username,
      tgMessageId: row.tgMessageId,
      date: row.date.toISOString(),
      text: row.text,
    }));
  }

  async listChannels(args: { limit: number }): Promise<ChannelView[]> {
    return this.prisma.channel.findMany({
      where: { isActive: true },
      orderBy: { subscribers: { sort: 'desc', nulls: 'last' } },
      take: args.limit,
      select: { title: true, username: true, subscribers: true },
    });
  }
}
