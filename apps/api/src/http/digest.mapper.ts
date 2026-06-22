import { Injectable } from '@nestjs/common';
import type { DigestDto, DigestItemDto, DigestSummaryDto, SourceRefDto } from '@nexus/shared';
import { PrismaService } from '../prisma/prisma.service';

const HISTORY_LIMIT = 30;

@Injectable()
export class DigestMapper {
  constructor(private readonly prisma: PrismaService) {}

  async listSummaries(): Promise<DigestSummaryDto[]> {
    const digests = await this.prisma.digest.findMany({
      where: { status: { in: ['ready', 'delivered'] } },
      orderBy: { createdAt: 'desc' },
      take: HISTORY_LIMIT,
      include: { _count: { select: { items: true } } },
    });
    return digests.map((d) => ({
      id: d.id,
      date: d.date.toISOString().slice(0, 10),
      status: d.status,
      itemCount: d._count.items,
      createdAt: d.createdAt.toISOString(),
    }));
  }

  async latestId(): Promise<string | null> {
    const d = await this.prisma.digest.findFirst({
      where: { status: { in: ['ready', 'delivered'] } },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    return d?.id ?? null;
  }

  async toDto(digestId: string): Promise<DigestDto | null> {
    const digest = await this.prisma.digest.findUnique({
      where: { id: digestId },
      include: { items: { orderBy: { order: 'asc' } } },
    });
    if (!digest) return null;

    const items: DigestItemDto[] = [];
    for (const it of digest.items) {
      items.push({
        id: it.id,
        title: it.title,
        summary: it.summary,
        details: it.details,
        section: it.section,
        importance: it.importance,
        sourceCount: it.sourceCount,
        links: it.links,
        sources: await this.sources(it.sourcePostIds),
        order: it.order,
      });
    }

    return {
      id: digest.id,
      date: digest.date.toISOString().slice(0, 10),
      status: digest.status,
      model: digest.model,
      costUsd: Number(digest.costUsd),
      itemCount: items.length,
      deliveredAt: digest.deliveredAt?.toISOString() ?? null,
      items,
    };
  }

  private async sources(sourcePostIds: string[]): Promise<SourceRefDto[]> {
    if (sourcePostIds.length === 0) return [];
    const posts = await this.prisma.post.findMany({
      where: { id: { in: sourcePostIds } },
      select: { tgMessageId: true, channel: { select: { username: true, title: true } } },
    });
    return posts.map((p) => ({
      url: p.channel.username
        ? `https://t.me/${p.channel.username}/${p.tgMessageId}`
        : undefined,
      channelTitle: p.channel.title,
    }));
  }
}
