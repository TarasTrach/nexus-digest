import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { JUNK_THRESHOLD } from '../filter/filter.constants';
import { Cluster } from './cluster.types';

interface CandidatePost {
  id: string;
  channelId: string;
  text: string;
  date: Date;
  vec: number[];
}

const DEFAULT_WINDOW_HOURS = 24;
// Cosine similarity above this merges posts into the same cluster.
const COSINE_THRESHOLD = 0.85;

function parseVector(literal: string): number[] {
  // pgvector ::text looks like "[0.1,0.2,...]"
  return literal
    .replace(/^\[/, '')
    .replace(/\]$/, '')
    .split(',')
    .map((s) => Number(s));
}

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function extractLinks(text: string): string[] {
  return text.match(/https?:\/\/[^\s)]+/gi) ?? [];
}

@Injectable()
export class DedupService {
  private readonly logger = new Logger(DedupService.name);

  constructor(private readonly prisma: PrismaService) {}

  async clusterRecent(windowHours: number = DEFAULT_WINDOW_HOURS): Promise<Cluster[]> {
    const cutoff = new Date(Date.now() - windowHours * 60 * 60 * 1000);

    const rows = await this.prisma.$queryRaw<
      { id: string; channelId: string; text: string; date: Date; embedding: string }[]
    >`
      SELECT id, "channelId", text, date, embedding::text AS embedding
      FROM "Post"
      WHERE embedding IS NOT NULL
        AND "adScore" < ${JUNK_THRESHOLD}
        AND date >= ${cutoff}
      ORDER BY date ASC
    `;

    const posts: CandidatePost[] = rows.map((r) => ({
      id: r.id,
      channelId: r.channelId,
      text: r.text,
      date: r.date,
      vec: parseVector(r.embedding),
    }));

    if (posts.length === 0) {
      this.logger.log('No candidate posts in window for clustering.');
      return [];
    }

    // Greedy single-linkage clustering.
    const groups: CandidatePost[][] = [];
    for (const post of posts) {
      let bestIdx = -1;
      let bestSim = -1;
      for (let i = 0; i < groups.length; i++) {
        let sim = -1;
        for (const member of groups[i]) sim = Math.max(sim, cosine(post.vec, member.vec));
        if (sim > bestSim) {
          bestSim = sim;
          bestIdx = i;
        }
      }
      if (bestIdx >= 0 && bestSim >= COSINE_THRESHOLD) {
        groups[bestIdx].push(post);
      } else {
        groups.push([post]);
      }
    }

    const clusters = groups.map((members) => this.toCluster(members));
    this.logger.log(`Clustered ${posts.length} posts into ${clusters.length} clusters.`);
    return clusters;
  }

  private toCluster(members: CandidatePost[]): Cluster {
    const representative = members.reduce((a, b) => (b.text.length > a.text.length ? b : a));
    const channelIds = [...new Set(members.map((m) => m.channelId))];
    const links = [...new Set(members.flatMap((m) => extractLinks(m.text)))];
    return {
      representativePostId: representative.id,
      representativeText: representative.text,
      postIds: members.map((m) => m.id),
      channelIds,
      sourceCount: channelIds.length,
      links,
    };
  }
}
