import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { LlmService } from '../llm/llm.service';
import { LlmContext } from '../llm/types';
import { Cluster, ScoredCluster } from '../dedup/cluster.types';

const BATCH_SIZE = 10;
const TEXT_LIMIT = 800;
const DEFAULT_SECTION = 'Інше';

interface ScoreVerdict {
  key: string;
  importance: number;
  section: string;
}

const SCORE_SCHEMA = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          key: { type: 'string' },
          importance: { type: 'number' },
          section: { type: 'string' },
        },
        required: ['key', 'importance', 'section'],
      },
    },
  },
  required: ['results'],
} as const;

const SYSTEM_PROMPT_PROFILE = [
  'You rank news clusters for a personal Telegram digest by relevance to the user.',
  'For each cluster return importance in [0,1]: 1 = highly relevant and important for this user given their interest profile, 0 = irrelevant.',
  'Also assign a short section label (1-3 words) describing the topic, in the same language as the content (e.g. "Крипто", "AI", "Політика", "Спорт").',
  'Match each result to the provided "key". Return strictly the JSON object from the schema.',
].join(' ');

const SYSTEM_PROMPT_NEUTRAL = [
  'You rank news clusters for a daily Telegram digest. The user has NOT specified any interest profile,',
  'so judge each item neutrally by its intrinsic newsworthiness: real-world impact, novelty, scale, and how many people would care.',
  'Return importance in [0,1]: 1 = highly significant/important news, 0 = trivial personal chatter or filler.',
  'Also assign a short section label (1-3 words) describing the topic, in the same language as the content (e.g. "Крипто", "AI", "Політика", "Спорт").',
  'Match each result to the provided "key". Return strictly the JSON object from the schema.',
].join(' ');

function hasInterestProfile(profile: string | null | undefined): boolean {
  return !!profile && profile.trim().length > 0;
}

function clamp01(n: number): number {
  if (Number.isNaN(n)) return 0.5;
  return Math.max(0, Math.min(1, n));
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

@Injectable()
export class ScoreService {
  private readonly logger = new Logger(ScoreService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmService,
  ) {}

  async scoreClusters(clusters: Cluster[], ctx?: LlmContext): Promise<ScoredCluster[]> {
    if (clusters.length === 0) return [];

    const settings = await this.prisma.settings.findUnique({ where: { id: 'default' } });
    const profile = settings?.interestProfile ?? null;
    const useProfile = hasInterestProfile(profile);
    this.logger.log(`Scoring mode: ${useProfile ? 'interest profile' : 'neutral newsworthiness'}`);

    const scored: ScoredCluster[] = [];
    for (const batch of chunk(clusters, BATCH_SIZE)) {
      const verdicts = await this.scoreBatch(batch, useProfile ? profile : null, ctx);
      for (const cluster of batch) {
        const v = verdicts.get(cluster.representativePostId);
        scored.push({
          ...cluster,
          importance: clamp01(Number(v?.importance ?? 0.5)),
          section: v?.section?.trim() || DEFAULT_SECTION,
        });
      }
    }

    this.logger.log(`Scored ${scored.length} clusters.`);
    return scored;
  }

  private async scoreBatch(
    batch: Cluster[],
    interestProfile: string | null,
    ctx?: LlmContext,
  ): Promise<Map<string, ScoreVerdict>> {
    const items = batch.map((c) => ({
      key: c.representativePostId,
      text: c.representativeText.slice(0, TEXT_LIMIT),
    }));

    const userContent = interestProfile
      ? `Interest profile:\n${interestProfile}\n\nClusters:\n${JSON.stringify(items)}`
      : `Clusters:\n${JSON.stringify(items)}`;

    const res = await this.llm.chat<{ results: ScoreVerdict[] }>(
      'score',
      {
        system: interestProfile ? SYSTEM_PROMPT_PROFILE : SYSTEM_PROMPT_NEUTRAL,
        json: true,
        jsonSchema: SCORE_SCHEMA as unknown as Record<string, unknown>,
        maxTokens: 1024,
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
