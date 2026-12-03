import { Injectable } from '@nestjs/common';
import { Prisma, type User } from '@prisma/client';
import type { DigestSummaryDto } from '@nexus/shared';
import { PrismaService } from '../prisma/prisma.service';

const HISTORY_LIMIT = 30;
const READY_STATUSES = ['ready', 'delivered'];

/**
 * Resolves which digests a user may read, by tier:
 *   personal           -> their own personal digests
 *   free / regional    -> the national segment digest for their (country, language)
 * (regional city digests come with the cities stage). This is the multi-tenant
 * read boundary — never return another tenant's personal digest.
 */
@Injectable()
export class DigestResolverService {
  constructor(private readonly prisma: PrismaService) {}

  async latestId(user: User): Promise<string | null> {
    const scope = await this.scope(user);
    if (!scope) return null;
    const d = await this.prisma.digest.findFirst({
      where: { ...scope, status: { in: READY_STATUSES } },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      select: { id: true },
    });
    return d?.id ?? null;
  }

  async listSummaries(user: User): Promise<DigestSummaryDto[]> {
    const scope = await this.scope(user);
    if (!scope) return [];
    const digests = await this.prisma.digest.findMany({
      where: { ...scope, status: { in: READY_STATUSES } },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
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

  /** True if the user is allowed to read this specific digest id. */
  async canAccess(user: User, digestId: string): Promise<boolean> {
    const scope = await this.scope(user);
    if (!scope) return false;
    const found = await this.prisma.digest.findFirst({
      where: { ...scope, id: digestId },
      select: { id: true },
    });
    return found !== null;
  }

  /** The where-clause selecting the digests this user may read, or null if none apply. */
  private async scope(user: User): Promise<Prisma.DigestWhereInput | null> {
    if (user.tier === 'personal') {
      return { kind: 'personal', userId: user.id };
    }
    if (user.tier === 'free' || user.tier === 'regional') {
      const segmentId = await this.nationalSegmentId(user.country);
      if (!segmentId) return null;
      return { kind: 'segment', segmentId, language: user.language };
    }
    return null; // not onboarded / unknown tier
  }

  private async nationalSegmentId(country: string | null): Promise<string | null> {
    if (!country) return null;
    const seg = await this.prisma.segment.findFirst({
      where: { countryCode: country, type: 'national', cityKey: null },
      select: { id: true },
    });
    return seg?.id ?? null;
  }
}
