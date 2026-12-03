import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { SharedPrepareService } from './shared-prepare.service';
import { SegmentDigestService } from './segment-digest.service';

export interface SegmentCycleResult {
  pairs: number;
  computed: number;
  reused: number;
}

/**
 * The daily shared batch: prepare content once, then get-or-compute the national
 * digest for every active (country, language) pair. Shared by the cron job and
 * the dev `segment-digest` script.
 */
@Injectable()
export class SegmentCycleService {
  private readonly logger = new Logger(SegmentCycleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly shared: SharedPrepareService,
    private readonly segmentDigest: SegmentDigestService,
  ) {}

  async runCycle(opts: { skipIngest?: boolean } = {}): Promise<SegmentCycleResult> {
    await this.shared.prepare({ skipIngest: opts.skipIngest, ctx: { kind: 'ingest' } });

    const pairs = await this.activePairs();
    if (pairs.length === 0) {
      this.logger.log('No active free/regional (country, language) pairs; nothing to compute.');
      return { pairs: 0, computed: 0, reused: 0 };
    }

    let computed = 0;
    let reused = 0;
    for (const { country, language } of pairs) {
      const seg = await this.nationalSegment(country);
      if (!seg) {
        this.logger.warn(`No national segment for ${country}; skipping ${country}/${language}`);
        continue;
      }
      const res = await this.segmentDigest.getOrCompute(seg.id, language, undefined, {
        enrichMedia: !opts.skipIngest,
      });
      if (res.reused) reused++;
      else computed++;
    }

    this.logger.log(
      `Segment cycle done: ${pairs.length} pairs (${computed} computed, ${reused} reused).`,
    );
    return { pairs: pairs.length, computed, reused };
  }

  /** Distinct (country, language) among onboarded free/regional users — only needed work. */
  private async activePairs(): Promise<{ country: string; language: string }[]> {
    const rows = await this.prisma.user.findMany({
      where: {
        tier: { in: ['free', 'regional'] },
        onboardedAt: { not: null },
        country: { not: null },
      },
      select: { country: true, language: true },
      distinct: ['country', 'language'],
    });
    return rows
      .filter((r): r is { country: string; language: string } => r.country !== null)
      .map((r) => ({ country: r.country, language: r.language }));
  }

  private nationalSegment(country: string) {
    return this.prisma.segment.findFirst({
      where: { countryCode: country, type: 'national', cityKey: null },
    });
  }
}
