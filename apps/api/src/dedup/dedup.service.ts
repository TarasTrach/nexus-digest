import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { JUNK_THRESHOLD } from '../filter/filter.constants';
import { Cluster } from './cluster.types';
import { cosine, normalize, parseVector } from './vector.util';

interface CandidatePost {
  id: string;
  channelId: string;
  text: string;
  date: Date;
  /** Unit-normalized embedding, so centroid sums are direction-only (no length bias). */
  vec: number[];
}

/** A cluster being built: its members plus a running sum of their (unit) vectors. */
interface ClusterAcc {
  members: CandidatePost[];
  sum: number[];
}

const DEFAULT_WINDOW_HOURS = 24;
// Defensive cap when an explicit `since` is supplied — never scan further back.
const MAX_WINDOW_HOURS = 48;
// Cosine similarity to a cluster centroid above this merges a post into it.
// Centroid linkage (not single-linkage) + this threshold avoids the chaining
// that previously fused unrelated stories into giant clusters. Tuned to 0.90
// empirically: it cleanly separates distinct stories in dense semantic regions
// (e.g. the Gripen deal vs. other defense-aid news) while keeping genuinely
// same-story posts (many channels reporting one event) together.
const COSINE_THRESHOLD = 0.9;
// Second pass: fold clusters whose medoids are this close — the same story that the
// order-dependent greedy pass fragmented into separate clusters. Medoid-to-medoid is
// used (not centroid) because it separates cleanly: a real same-event pair measured
// 0.907 while distinct same-template stories (strikes on different cities) sat <=0.875.
// Running before scoring lets a fragmented story accumulate its true sourceCount and
// signal so it is not gated out, and cuts the number of clusters to score.
const MERGE_THRESHOLD = 0.9;
// A mass event (major attack) attracts hundreds of posts whose centroid drifts wide
// enough to swallow adjacent sub-stories (business damage, telecom outages, metro
// shelters). Clusters larger than this are re-clustered internally at a stricter
// threshold so each facet becomes its own story and is scored/composed on its own.
// 40 (not 60): a 56-post cluster still fused KAB strikes on four different oblasts,
// duplicating one oblast's casualties against its dedicated item.
const MEGA_CLUSTER_SIZE = 40;
const FACET_THRESHOLD = 0.93;
// Facets this small are usually fragments of the core story, not sub-stories; fold
// them into the most similar larger facet when reasonably close.
const FACET_MIN_SIZE = 3;
const FACET_FOLD_THRESHOLD = 0.88;
// Post-hoc hygiene: a member whose similarity to its FINAL cluster centroid (leave-
// one-out) fell below this joined during centroid drift and does not belong. Slightly
// below the join bar so legitimate members are not churned by marginal drift.
const PRUNE_THRESHOLD = 0.88;

export interface ClusterRecentOptions {
  /** Fixed look-back window in hours. Ignored when `since` is provided. */
  windowHours?: number;
  /** Restrict to these channel ids. An empty array means "no channels in scope". */
  channelIds?: string[];
  /** Incremental window: cluster posts newer than this instant (capped at MAX_WINDOW_HOURS). */
  since?: Date;
  /**
   * Upper bound of the window (inclusive). Used to recompute a digest over its exact
   * original coverage window. When set, the MAX_WINDOW cap anchors to `until`, not now.
   */
  until?: Date;
}

function extractLinks(text: string): string[] {
  return text.match(/https?:\/\/[^\s)]+/gi) ?? [];
}

/** Accumulate `src` into `dst` in place (running centroid sum). */
function addInto(dst: number[], src: number[]): void {
  for (let i = 0; i < dst.length; i++) dst[i] += src[i];
}

/** Subtract `src` from `dst` into a new vector (leave-one-out centroid). */
function subtracted(dst: number[], src: number[]): number[] {
  const out = new Array<number>(dst.length);
  for (let i = 0; i < dst.length; i++) out[i] = dst[i] - src[i];
  return out;
}

@Injectable()
export class DedupService {
  private readonly logger = new Logger(DedupService.name);

  constructor(private readonly prisma: PrismaService) {}

  async clusterRecent(opts: ClusterRecentOptions = {}): Promise<Cluster[]> {
    const { windowHours = DEFAULT_WINDOW_HOURS, channelIds, since, until } = opts;
    const cutoff = this.resolveCutoff(since, windowHours, until);

    // An explicit (but empty) channel list means the user follows nothing.
    if (channelIds && channelIds.length === 0) {
      this.logger.log('No channels in scope for clustering.');
      return [];
    }

    const channelFilter =
      channelIds && channelIds.length > 0
        ? Prisma.sql`AND "channelId" IN (${Prisma.join(channelIds)})`
        : Prisma.empty;
    const untilFilter = until ? Prisma.sql`AND date <= ${until}` : Prisma.empty;

    const rows = await this.prisma.$queryRaw<
      { id: string; channelId: string; text: string; date: Date; embedding: string }[]
    >`
      SELECT id, "channelId", text, date, embedding::text AS embedding
      FROM "Post"
      WHERE embedding IS NOT NULL
        AND ("adScore" IS NULL OR "adScore" < ${JUNK_THRESHOLD})
        AND date >= ${cutoff}
        ${untilFilter}
        ${channelFilter}
      ORDER BY date ASC
    `;

    const posts: CandidatePost[] = rows.map((r) => ({
      id: r.id,
      channelId: r.channelId,
      text: r.text,
      date: r.date,
      vec: normalize(parseVector(r.embedding)),
    }));

    if (posts.length === 0) {
      this.logger.log('No candidate posts in window for clustering.');
      return [];
    }

    // Greedy centroid-linkage clustering: a post joins the cluster whose centroid
    // it is most similar to (not merely some single member), which prevents the
    // single-linkage chaining that fused unrelated stories. Cosine is scale-
    // invariant, so the running sum vector stands in for the mean centroid.
    const accs = this.greedyCluster(posts, COSINE_THRESHOLD);
    const merged = this.mergeNearDuplicateClusters(accs);
    const faceted = this.splitMegaClusters(merged);
    const pruned = this.pruneDriftedMembers(faceted);

    const clusters = pruned.map((acc) => this.toCluster(acc.members, acc.sum));
    this.logger.log(
      `Clustered ${posts.length} posts: ${accs.length} greedy -> ${merged.length} merged -> ` +
        `${faceted.length} after mega-split -> ${clusters.length} after prune.`,
    );
    return clusters;
  }

  /**
   * Incremental `since` (capped) takes precedence over the fixed look-back window.
   * With an explicit `until` (digest recompute) the cap anchors to the window end,
   * so re-running days later still covers the original window.
   */
  private resolveCutoff(since: Date | undefined, windowHours: number, until?: Date): Date {
    const anchor = until ? until.getTime() : Date.now();
    if (since) {
      const floor = anchor - MAX_WINDOW_HOURS * 60 * 60 * 1000;
      return new Date(Math.max(since.getTime(), floor));
    }
    return new Date(anchor - windowHours * 60 * 60 * 1000);
  }

  /** Greedy centroid-linkage pass over `posts` (order-dependent, cheap). */
  private greedyCluster(posts: CandidatePost[], threshold: number): ClusterAcc[] {
    const accs: ClusterAcc[] = [];
    for (const post of posts) {
      let bestIdx = -1;
      let bestSim = -1;
      for (let i = 0; i < accs.length; i++) {
        const sim = cosine(post.vec, accs[i].sum);
        if (sim > bestSim) {
          bestSim = sim;
          bestIdx = i;
        }
      }
      if (bestIdx >= 0 && bestSim >= threshold) {
        accs[bestIdx].members.push(post);
        addInto(accs[bestIdx].sum, post.vec);
      } else {
        accs.push({ members: [post], sum: [...post.vec] });
      }
    }
    return accs;
  }

  /**
   * Merge clusters whose medoids are near-identical (MERGE_THRESHOLD) — the same story
   * split by the order-dependent greedy pass. Greedy over medoids: each cluster folds
   * into the most similar already-kept cluster above the bar, else starts a new one.
   * Members and centroid sums combine so toCluster sees the whole story.
   */
  private mergeNearDuplicateClusters(accs: ClusterAcc[]): ClusterAcc[] {
    const kept: ClusterAcc[] = [];
    const keptMedoids: number[][] = [];
    for (const acc of accs) {
      const med = this.medoid(acc);
      let best = -1;
      let bestSim = MERGE_THRESHOLD;
      for (let j = 0; j < kept.length; j++) {
        const sim = cosine(med, keptMedoids[j]);
        if (sim >= bestSim) {
          bestSim = sim;
          best = j;
        }
      }
      if (best >= 0) {
        kept[best].members.push(...acc.members);
        addInto(kept[best].sum, acc.sum);
      } else {
        kept.push({ members: [...acc.members], sum: [...acc.sum] });
        keptMedoids.push(med);
      }
    }
    return kept;
  }

  /**
   * Re-cluster oversized clusters internally at FACET_THRESHOLD so a mass event's
   * sub-stories (each internally cohesive) become separate clusters. Tiny facets are
   * fragments of the core story — folded into the most similar larger facet.
   */
  private splitMegaClusters(accs: ClusterAcc[]): ClusterAcc[] {
    const out: ClusterAcc[] = [];
    for (const acc of accs) {
      if (acc.members.length <= MEGA_CLUSTER_SIZE) {
        out.push(acc);
        continue;
      }
      const facets = this.greedyCluster(acc.members, FACET_THRESHOLD);
      if (facets.length === 1) {
        out.push(acc);
        continue;
      }
      const big = facets.filter((f) => f.members.length >= FACET_MIN_SIZE);
      const small = facets.filter((f) => f.members.length < FACET_MIN_SIZE);
      // No sizable facet at all — keep the original cluster rather than shattering it.
      if (big.length === 0) {
        out.push(acc);
        continue;
      }
      for (const frag of small) {
        let best = 0;
        let bestSim = -1;
        for (let i = 0; i < big.length; i++) {
          const sim = cosine(frag.sum, big[i].sum);
          if (sim > bestSim) {
            bestSim = sim;
            best = i;
          }
        }
        if (bestSim >= FACET_FOLD_THRESHOLD) {
          big[best].members.push(...frag.members);
          addInto(big[best].sum, frag.sum);
        } else {
          out.push(frag); // genuinely different content — let scoring judge it
        }
      }
      this.logger.log(
        `Mega-cluster split: ${acc.members.length} posts -> ${big.length} facet(s) ` +
          `(${big.map((f) => f.members.length).join('/')}).`,
      );
      out.push(...big);
    }
    return out;
  }

  /**
   * Hygiene pass over final clusters: members whose leave-one-out similarity to their
   * cluster centroid fell below PRUNE_THRESHOLD joined while the centroid was drifting
   * (e.g. unrelated posts absorbed early into a mass-event cluster). They are detached
   * and re-assigned to the best other cluster above the join bar, else kept as
   * singletons so no post is silently lost.
   */
  private pruneDriftedMembers(accs: ClusterAcc[]): ClusterAcc[] {
    const detached: CandidatePost[] = [];
    for (const acc of accs) {
      if (acc.members.length < 3) continue; // pairwise similarity already honest
      const keep: CandidatePost[] = [];
      for (const m of acc.members) {
        const loo = subtracted(acc.sum, m.vec);
        if (cosine(m.vec, loo) >= PRUNE_THRESHOLD) {
          keep.push(m);
        } else {
          detached.push(m);
        }
      }
      if (keep.length !== acc.members.length) {
        acc.members = keep;
        acc.sum = keep.reduce(
          (sum, m) => (addInto(sum, m.vec), sum),
          new Array<number>(acc.sum.length).fill(0),
        );
      }
    }
    if (detached.length === 0) return accs.filter((a) => a.members.length > 0);

    const alive = accs.filter((a) => a.members.length > 0);
    let reassigned = 0;
    const singletons: ClusterAcc[] = [];
    for (const post of detached) {
      let bestIdx = -1;
      let bestSim = -1;
      for (let i = 0; i < alive.length; i++) {
        const sim = cosine(post.vec, alive[i].sum);
        if (sim > bestSim) {
          bestSim = sim;
          bestIdx = i;
        }
      }
      if (bestIdx >= 0 && bestSim >= COSINE_THRESHOLD) {
        alive[bestIdx].members.push(post);
        addInto(alive[bestIdx].sum, post.vec);
        reassigned++;
      } else {
        singletons.push({ members: [post], sum: [...post.vec] });
      }
    }
    this.logger.log(
      `Prune: detached ${detached.length} drifted member(s); reassigned ${reassigned}, ` +
        `${singletons.length} became singletons.`,
    );
    return [...alive, ...singletons];
  }

  /** The member vector closest to a cluster's centroid (its running sum). */
  private medoid(acc: ClusterAcc): number[] {
    let best = acc.members[0].vec;
    let bestSim = -Infinity;
    for (const m of acc.members) {
      const sim = cosine(m.vec, acc.sum);
      if (sim > bestSim) {
        bestSim = sim;
        best = m.vec;
      }
    }
    return best;
  }

  private toCluster(members: CandidatePost[], centroid: number[]): Cluster {
    // Representative = medoid (member closest to the centroid). Its title/text and
    // source links are on-topic for the cluster, unlike the longest post (often an
    // off-topic multi-story roundup that previously hijacked the headline).
    let representative = members[0];
    let bestSim = -Infinity;
    for (const m of members) {
      const sim = cosine(m.vec, centroid);
      if (sim > bestSim) {
        bestSim = sim;
        representative = m;
      }
    }
    const sorted = [...members].sort((a, b) => a.date.getTime() - b.date.getTime());
    const channelIds = [...new Set(sorted.map((m) => m.channelId))];
    const links = [...new Set(sorted.flatMap((m) => extractLinks(m.text)))];
    return {
      representativePostId: representative.id,
      representativeText: representative.text,
      postIds: sorted.map((m) => m.id),
      members: sorted.map((m) => ({ id: m.id, channelId: m.channelId, date: m.date })),
      channelIds,
      sourceCount: channelIds.length,
      links,
    };
  }
}
