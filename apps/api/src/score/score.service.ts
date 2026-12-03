import { Injectable, Logger } from '@nestjs/common';
import type { UserInterestDto } from '@nexus/shared';
import { PrismaService } from '../prisma/prisma.service';
import { LlmService } from '../llm/llm.service';
import { LlmContext } from '../llm/types';
import { Cluster, ScoredCluster, selectionScore } from '../dedup/cluster.types';
import { PriorMatch, ScoreHistoryService, smoothImportance } from './score-history.service';

const BATCH_SIZE = 10;
const TEXT_LIMIT = 800;
// Catch-all key; must exist in the Topic taxonomy (seeded).
const FALLBACK_TOPIC = 'other';
// An unconfirmed single-channel claim cannot outrank confirmed news: without cross-source
// confirmation importance is capped (caught live: one "monitors report" rumor scored 0.9).
const SINGLE_SOURCE_CAP = 0.8;
// A single-source story from a large, established outlet is often an exclusive (agency
// scoop, ministry announcement) rather than a rumor — cap it less aggressively.
const AUTHORITY_MIN_SUBSCRIBERS = 500_000;
const AUTHORITY_SINGLE_SOURCE_CAP = 0.85;
// Big stories evolve while posts accumulate (casualty counts grow all day). The medoid
// is a mid-story snapshot, so for large clusters the LATEST post is attached to the
// scoring input — the judge must see the outcome, not the first report.
const LARGE_CLUSTER_POSTS = 12;
const LATEST_TEXT_LIMIT = 400;
// Gray-zone stabilization: LLM importance varies ±0.05-0.1 run-to-run, so near the
// selection gate one roll of the dice decides whether a borderline story ships. Clusters
// whose selectionScore lands within this band of the gate get a second, independent
// scoring pass and keep the average — variance drops ~1/sqrt(2) exactly where it matters,
// for a few extra batches instead of double-scoring everything.
const RESCORE_BAND = 0.07;

// Calibration shared by both prompts: a 0-100 integer scale with an anchored rubric
// forces importance to actually discriminate (it previously collapsed to ~0.8 for
// almost everything on the 0-1 scale). Scores are normalized back to 0..1 on ingest.
const RANGE_GUIDE =
  'Score importance as an INTEGER from 0 to 100 and SPREAD the scores — do NOT cluster everything ' +
  'around one value. Rubric: 90-100 = rare, decisive, high-impact events (war-changing moments, mass ' +
  'casualties/damage, major agreements or escalations); 70-89 = clearly significant new developments; ' +
  '40-69 = ordinary notable news of limited consequence; 10-39 = minor or marginal; 0-9 = routine filler. ' +
  'Differentiate within each batch — avoid giving several items the same score.';

// The core curation rule the owner cares about: recurring operational updates are
// noise, not news, and must be scored low even when many channels repost them.
const ROUTINE_GUIDE =
  'Score as routine (<=30) UNLESS the item carries a major NEW development: air-raid alerts, daily General ' +
  'Staff battle-clash ("боєзіткнення") summaries, daily enemy-loss tallies, routine regional shelling/casualty ' +
  'reports, and multi-topic channel round-ups ("Головні новини дня/ранку"). These are recurring operational ' +
  'updates, not standalone news. Each cluster includes a sourceCount (distinct channels): many sources can mean ' +
  'broad importance OR mass reposting of routine — judge by content and keep routine low even when widely reposted. ' +
  'NOT routine: mass-impact practical announcements that change daily life for millions — nationwide/citywide power ' +
  'outage schedules, mobilization or curfew rule changes, tariff changes. Score those as significant news. ' +
  'ALSO NOT routine: PERIODIC STRATEGIC assessments (monthly frontline-change summaries, monthly deep-strike ' +
  'campaign results, major think-tank/agency studies) — unlike daily tallies these are significant analysis events. ' +
  'ALSO NOT routine: rising CASUALTY-TOLL updates of a major attack (death toll revised upward, new victims found, ' +
  'war-crime proceedings opened over it) — that is the day\'s top news; only recurring daily ENEMY-loss and ' +
  'battle-count summaries are routine.';

// Exclusive-vs-rumor calibration: legitimate top news often surfaces as a single-source
// cluster (agency scoop, government decision reported once in the window), while true
// junk single-source items are opinion pieces or unverifiable claims.
const EXCLUSIVE_GUIDE =
  'A cluster with few sources is NOT automatically unimportant: exclusive reports by major agencies or outlets ' +
  '(Reuters, FT, Bloomberg, Guardian, national ministries, IMF/EU institutions) about concrete high-impact ' +
  'developments (government decisions, aid packages, negotiations, strikes on military-industrial targets) are ' +
  'significant news — judge the substance. HOWEVER single-source opinion columns, essays and personal analysis ' +
  '("авторська колонка", "аналізує", "розмірковує") are NOT events — score them <=50.';

// Live operational tracking is moment-bound: by the time a daily digest is read it is
// stale, and the durable coverage of the same attack (results, casualties, damage,
// statistics) arrives as separate clusters. Caught live: "missile inbound to Kyiv"-style
// posts scored 0.9 during a mass attack and shipped alongside the outcome items.
const EPHEMERAL_GUIDE =
  'Score as ephemeral (<=30) moment-bound LIVE status updates that will be stale when the digest is read: ' +
  'missiles/drones currently inbound ("ракета рухається на", "дрони летять"), air defence at work ("ППО працює"), ' +
  'bombers airborne ("борти в повітрі"), threat warnings and pre-attack cautions to stay sheltered. ' +
  'These track a moment, not an outcome — the same attack\'s results (casualties, damage, statistics) come as ' +
  'separate clusters and must be preferred. A warning or in-progress status is ephemeral; a result is news.';

// A breaking stub with no outcome yet otherwise scores like the outcome story itself:
// a "gas station hit, casualties being clarified" cluster shipped at 0.92 carrying zero
// facts. Language-neutral (judges substance, not phrasing). The flip side — reactions
// of major leaders to the day's top event — was scored as statement-noise and missed.
const DEVELOPING_GUIDE =
  'A breaking report with NO concrete outcome yet (no casualty/damage/impact figures, only "details are ' +
  'being clarified") is a developing stub, not the story: score it <=60 regardless of drama — the outcome ' +
  'arrives as its own cluster and must outrank it. Conversely, direct reactions of major world leaders or ' +
  "governments to the day's top event are significant news for the audience, not routine statements.";

// Audience-relevance guide for a national digest: rank by relevance to the country's
// audience so distant foreign stories don't sit level with major domestic news.
function geoGuide(country: string): string {
  return (
    `This digest serves a national audience in the country with ISO code "${country}". ` +
    'Weight importance by relevance to that audience: domestic events, its population, war/security ' +
    'affecting it, its economy, and foreign decisions that directly affect it rank higher. Purely ' +
    'foreign news counts only when its global impact is large — do not rate distant foreign stories ' +
    'as high as major domestic ones.'
  );
}

interface ScoreVerdict {
  key: string;
  importance: number;
  topicKey: string;
  adScore: number;
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

function clamp01(n: number): number {
  if (Number.isNaN(n)) return 0.5;
  return Math.max(0, Math.min(1, n));
}

/** Normalize the model's 0-100 importance to 0..1 (tolerant of a stray already-0..1 value). */
function normalizeImportance(raw: unknown): number {
  const v = Number(raw);
  if (Number.isNaN(v)) return 0.5;
  const unit = v > 1 ? v / 100 : v;
  return Math.max(0, Math.min(1, unit));
}

/** JSON schema constrains topicKey to the active taxonomy (enum). */
function buildSchema(topicKeys: string[]): Record<string, unknown> {
  return {
    type: 'object',
    properties: {
      results: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            key: { type: 'string' },
            importance: { type: 'number' },
            topicKey: { type: 'string', enum: topicKeys },
            adScore: { type: 'number' },
          },
          required: ['key', 'importance', 'topicKey', 'adScore'],
        },
      },
    },
    required: ['results'],
  };
}

// System prompt stays language-neutral: the model classifies into neutral keys,
// never localized text. The allowed keys are injected from the DB taxonomy.
function buildSystemPrompt(topicKeys: string[], hasProfile: boolean, country?: string | null): string {
  const classify =
    `Also classify each cluster into exactly one topicKey from this fixed list: [${topicKeys.join(', ')}]. ` +
    `Pick the single best fit; if none fits, use "${FALLBACK_TOPIC}". ` +
    'These keys are language-neutral identifiers — never translate or invent them.';

  // Combined judge: ad/junk detection moved here (per-cluster) instead of per-post.
  const adJudge =
    'Also return adScore in [0,1] for each cluster: 1 = advertising, spam, self-promotion, ' +
    'referral/promo, or contentless "water" (filler/chatter); 0 = substantive news. Judge by content only.';

  const latest =
    'Some clusters include a "latest" field — the newest post of a fast-evolving story. Judge significance ' +
    'by the latest state (final casualty counts, confirmed outcome), not the earliest report.';

  const geo = country ? geoGuide(country) : '';

  if (hasProfile) {
    return [
      'You rank news clusters for a personal Telegram digest by relevance to the user, and classify each into a topic.',
      'Judge importance by relevance and significance for this user given their interests.',
      geo,
      RANGE_GUIDE,
      ROUTINE_GUIDE,
      EPHEMERAL_GUIDE,
      DEVELOPING_GUIDE,
      EXCLUSIVE_GUIDE,
      latest,
      classify,
      adJudge,
      'Match each result to the provided "key". Return strictly the JSON object from the schema.',
    ]
      .filter(Boolean)
      .join(' ');
  }
  return [
    'You rank news clusters for a daily Telegram digest and classify each into a topic.',
    'The user has NOT specified any interests, so judge importance by intrinsic newsworthiness:',
    'real-world impact, novelty, scale, and how many people are affected.',
    geo,
    RANGE_GUIDE,
    ROUTINE_GUIDE,
    EPHEMERAL_GUIDE,
    DEVELOPING_GUIDE,
    EXCLUSIVE_GUIDE,
    latest,
    classify,
    adJudge,
    'Match each result to the provided "key". Return strictly the JSON object from the schema.',
  ]
    .filter(Boolean)
    .join(' ');
}

/** Turn structured interests into a short prose profile for the LLM (or null if empty). */
function projectInterests(interests: UserInterestDto[] | null | undefined): string | null {
  if (!interests || interests.length === 0) return null;
  const liked = interests.filter((i) => i.stance === 'like').map((i) => i.topicKey);
  const disliked = interests.filter((i) => i.stance === 'dislike').map((i) => i.topicKey);
  if (liked.length === 0 && disliked.length === 0) return null;
  const parts: string[] = [];
  if (liked.length) parts.push(`Interested in: ${liked.join(', ')}.`);
  if (disliked.length) parts.push(`Not interested in: ${disliked.join(', ')}.`);
  return parts.join(' ');
}

export interface ScoreResult {
  clusters: ScoredCluster[];
  /** Id of the persisted ClusterScore batch (null when nothing was persisted). */
  scoreRunId: string | null;
}

@Injectable()
export class ScoreService {
  private readonly logger = new Logger(ScoreService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmService,
    private readonly history: ScoreHistoryService,
  ) {}

  async scoreClusters(
    clusters: Cluster[],
    ctx?: LlmContext,
    interests?: UserInterestDto[] | null,
    country?: string | null,
    stabilizeGate?: number,
  ): Promise<ScoreResult> {
    if (clusters.length === 0) return { clusters: [], scoreRunId: null };

    const topicKeys = await this.activeTopicKeys();
    const allowed = new Set(topicKeys);
    const profile = projectInterests(interests);
    const useProfile = profile !== null;
    this.logger.log(
      `Scoring mode: ${useProfile ? 'interest profile' : 'neutral newsworthiness'}` +
        `${country ? `, audience ${country}` : ''} (${topicKeys.length} topics)`,
    );

    const schema = buildSchema(topicKeys);
    const system = buildSystemPrompt(topicKeys, useProfile, country);
    const latestTexts = await this.latestTexts(clusters);
    const singleSourceCaps = await this.singleSourceCaps(clusters);

    // Deterministic batch composition: scores are batch-context-sensitive even at
    // temperature 0, and clusters otherwise arrive in formation order, which shifts
    // with any upstream change — borderline stories then oscillate around the gate
    // between otherwise-identical runs.
    const orderedClusters = [...clusters].sort((a, b) =>
      a.representativePostId.localeCompare(b.representativePostId),
    );

    const scored: ScoredCluster[] = [];
    for (const batch of chunk(orderedClusters, BATCH_SIZE)) {
      const verdicts = await this.scoreBatch(batch, system, schema, profile, latestTexts, ctx);
      for (const cluster of batch) {
        const v = verdicts.get(cluster.representativePostId);
        const topicKey = v && allowed.has(v.topicKey) ? v.topicKey : FALLBACK_TOPIC;
        scored.push({
          ...cluster,
          importance: this.cappedImportance(cluster, v?.importance, singleSourceCaps),
          topicKey,
          adScore: clamp01(Number(v?.adScore ?? 0)),
        });
      }
    }

    if (stabilizeGate !== undefined) {
      await this.stabilizeGrayZone(scored, stabilizeGate, system, schema, profile, latestTexts, singleSourceCaps, ctx);
    }

    // Cross-run smoothing: LLM importance is batch-context-sensitive even at temp 0,
    // so gate-adjacent stories oscillate in and out between otherwise-identical runs
    // (a recompute of the same window, or a continuation rescored the next day).
    // Blend each cluster's fresh score with its best-matching prior of the same scope
    // so one low roll does not repeatedly kill a story. SCORE_SMOOTHING=off keeps the
    // persistence but disables the blend (clean A/B during audits).
    const raws = new Map<string, number>(scored.map((c) => [c.representativePostId, c.importance]));
    let matches = new Map<string, PriorMatch>();
    if (process.env.SCORE_SMOOTHING !== 'off') {
      matches = await this.history.matchPriors(scored, ctx);
      let smoothed = 0;
      for (const c of scored) {
        const m = matches.get(c.representativePostId);
        if (!m) continue;
        const next = smoothImportance(
          c.importance,
          m.prior.importance,
          m.prior.digestId === ctx?.digestId,
        );
        if (next !== c.importance) {
          c.importance = next;
          smoothed++;
        }
      }
      if (matches.size > 0) {
        this.logger.log(
          `Smoothing: matched ${matches.size} prior score(s), adjusted ${smoothed} cluster(s).`,
        );
      }
    }

    this.logger.log(`Scored ${scored.length} clusters.`);
    // Rank-log AFTER smoothing — these are the numbers selection actually ranks by;
    // the persisted ClusterScore rows carry both raw and smoothed values for audits.
    const top = [...scored].sort((a, b) => selectionScore(b) - selectionScore(a)).slice(0, 60);
    for (const c of top) {
      this.logger.log(
        `rank ${selectionScore(c).toFixed(2)} imp=${c.importance.toFixed(2)} src=${String(c.sourceCount).padStart(3)} ` +
          `${c.topicKey.padEnd(9)} :: ${c.representativeText.replace(/\s+/g, ' ').slice(0, 70)}`,
      );
    }
    const scoreRunId = await this.history.persist(scored, raws, matches, ctx);
    return { clusters: scored, scoreRunId };
  }

  /** Normalized importance with the (authority-aware) single-source cap applied. */
  private cappedImportance(
    cluster: Cluster,
    raw: unknown,
    caps: Map<string, number>,
  ): number {
    const v = normalizeImportance(raw);
    if (cluster.sourceCount > 1) return v;
    const cap = caps.get(cluster.representativePostId) ?? SINGLE_SOURCE_CAP;
    return Math.min(v, cap);
  }

  /**
   * Per-cluster single-source cap: large established channels (by subscriber count)
   * get the softer exclusive cap; unknown/small channels keep the strict one.
   */
  private async singleSourceCaps(clusters: Cluster[]): Promise<Map<string, number>> {
    const single = clusters.filter((c) => c.sourceCount <= 1 && c.channelIds.length > 0);
    const caps = new Map<string, number>();
    if (single.length === 0) return caps;
    const channelIds = [...new Set(single.map((c) => c.channelIds[0]))];
    const channels = await this.prisma.channel.findMany({
      where: { id: { in: channelIds } },
      select: { id: true, subscribers: true },
    });
    const subs = new Map(channels.map((ch) => [ch.id, ch.subscribers ?? 0]));
    for (const c of single) {
      const cap =
        (subs.get(c.channelIds[0]) ?? 0) >= AUTHORITY_MIN_SUBSCRIBERS
          ? AUTHORITY_SINGLE_SOURCE_CAP
          : SINGLE_SOURCE_CAP;
      caps.set(c.representativePostId, cap);
    }
    return caps;
  }

  /**
   * Newest post text for fast-evolving (large) clusters, keyed by representative id.
   * One query for all such clusters; missing texts are simply omitted.
   */
  private async latestTexts(clusters: Cluster[]): Promise<Map<string, string>> {
    const wanted = new Map<string, string>(); // latestPostId -> representativePostId
    for (const c of clusters) {
      if (c.members.length < LARGE_CLUSTER_POSTS) continue;
      const latest = c.members[c.members.length - 1]; // members are chronological
      if (latest.id !== c.representativePostId) wanted.set(latest.id, c.representativePostId);
    }
    const out = new Map<string, string>();
    if (wanted.size === 0) return out;
    const posts = await this.prisma.post.findMany({
      where: { id: { in: [...wanted.keys()] } },
      select: { id: true, text: true },
    });
    for (const p of posts) {
      const repId = wanted.get(p.id);
      if (repId) out.set(repId, p.text.slice(0, LATEST_TEXT_LIMIT));
    }
    return out;
  }

  /**
   * Second, independent scoring pass for clusters whose selectionScore lies within
   * RESCORE_BAND of the gate; the cluster keeps the average of both passes. Mutates
   * `scored` in place. Topic/adScore keep the first-pass verdict.
   */
  private async stabilizeGrayZone(
    scored: ScoredCluster[],
    gate: number,
    system: string,
    schema: Record<string, unknown>,
    profile: string | null,
    latestTexts: Map<string, string>,
    singleSourceCaps: Map<string, number>,
    ctx?: LlmContext,
  ): Promise<void> {
    const gray = scored.filter((c) => Math.abs(selectionScore(c) - gate) <= RESCORE_BAND);
    if (gray.length === 0) return;
    this.logger.log(`Stabilizing ${gray.length} gray-zone clusters with a second scoring pass.`);
    for (const batch of chunk(gray, BATCH_SIZE)) {
      const verdicts = await this.scoreBatch(batch, system, schema, profile, latestTexts, ctx);
      for (const cluster of batch) {
        const v = verdicts.get(cluster.representativePostId);
        if (!v) continue;
        cluster.importance =
          (cluster.importance + this.cappedImportance(cluster, v.importance, singleSourceCaps)) / 2;
      }
    }
  }

  /** Active taxonomy keys (ordered), always including the fallback. */
  private async activeTopicKeys(): Promise<string[]> {
    const topics = await this.prisma.topic.findMany({
      where: { isActive: true },
      orderBy: { order: 'asc' },
      select: { key: true },
    });
    const keys = topics.map((t) => t.key);
    if (!keys.includes(FALLBACK_TOPIC)) keys.push(FALLBACK_TOPIC);
    return keys.length ? keys : [FALLBACK_TOPIC];
  }

  private async scoreBatch(
    batch: Cluster[],
    system: string,
    schema: Record<string, unknown>,
    profile: string | null,
    latestTexts: Map<string, string>,
    ctx?: LlmContext,
  ): Promise<Map<string, ScoreVerdict>> {
    const items = batch.map((c) => {
      const latest = latestTexts.get(c.representativePostId);
      return {
        key: c.representativePostId,
        sourceCount: c.sourceCount,
        text: c.representativeText.slice(0, TEXT_LIMIT),
        ...(latest ? { latest } : {}),
      };
    });

    const userContent = profile
      ? `Interest profile:\n${profile}\n\nClusters:\n${JSON.stringify(items)}`
      : `Clusters:\n${JSON.stringify(items)}`;

    const res = await this.llm.chat<{ results: ScoreVerdict[] }>(
      'score',
      {
        system,
        json: true,
        jsonSchema: schema,
        maxTokens: 1024,
        // Deterministic scoring: temperature-driven importance jitter reshuffled
        // borderline stories in and out of the digest between identical runs.
        temperature: 0,
        messages: [{ role: 'user', content: userContent }],
      },
      ctx,
    );

    const map = new Map<string, ScoreVerdict>();
    for (const v of res.data?.results ?? []) {
      map.set(v.key, v);
    }
    return map;
  }
}
