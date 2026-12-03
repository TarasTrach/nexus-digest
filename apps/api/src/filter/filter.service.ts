import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { LlmService } from '../llm/llm.service';
import { LlmContext } from '../llm/types';
import { classifyByRules } from './ad-rules';

export interface FilterRunResult {
  total: number;
  byRules: number;
  byLlm: number;
}

interface PendingPost {
  id: string;
  text: string;
}

interface LlmVerdict {
  id: string;
  adScore: number;
  category: 'ad' | 'spam' | 'water' | 'news';
}

// Process pending posts in pages, looping until none remain (or the safety cap).
const PAGE_SIZE = 200;
const SAFETY_CAP = 5000;
// The rules pass is regex-only (no LLM cost), so its cap only guards against a
// pathological loop — it must comfortably exceed a full cold backlog, otherwise a
// single run leaves newer posts unscanned (bit us on a 10k backlog: the cap cut
// mid-window and alarm posts leaked into clustering).
const RULES_SCAN_CAP = 100_000;
const LLM_BATCH_SIZE = 20;
// Truncated text is enough to judge ad/spam/water and keeps token cost low.
const TEXT_LIMIT = 600;

const FILTER_SCHEMA = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          adScore: { type: 'number' },
          category: { type: 'string', enum: ['ad', 'spam', 'water', 'news'] },
        },
        required: ['id', 'adScore', 'category'],
      },
    },
  },
  required: ['results'],
} as const;

const SYSTEM_PROMPT = [
  'You filter posts for a personal news digest.',
  'For each post, return adScore in [0,1]: 1 = pure advertising, spam, self-promotion, or contentless "water" (filler/chatter);',
  '0 = substantive, informative news/signal.',
  'Judge by content only. Promotions, referral links, giveaways, "subscribe/click" calls, and empty chatter score high.',
  'Return strictly the JSON object described by the schema, one entry per input id.',
].join(' ');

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
export class FilterService {
  private readonly logger = new Logger(FilterService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmService,
  ) {}

  /**
   * Cheap rules-only pre-filter (no LLM): flag obvious ads/spam/empty so they are
   * not embedded or clustered. Posts not caught keep adScore = NULL and are judged
   * later by the per-cluster pass (filter+score after dedup). Cursor-paginated
   * because non-junk posts remain NULL and would otherwise be re-selected.
   */
  async runRules(): Promise<{ scanned: number; junk: number }> {
    let scanned = 0;
    let junk = 0;
    let cursor: string | undefined;

    for (;;) {
      if (scanned >= RULES_SCAN_CAP) {
        this.logger.warn(`Rules pre-filter cap (${RULES_SCAN_CAP}) reached; stopping this run.`);
        break;
      }
      const posts = await this.prisma.post.findMany({
        where: { adScore: null },
        orderBy: { id: 'asc' },
        take: PAGE_SIZE,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: { id: true, text: true },
      });
      if (posts.length === 0) break;

      for (const post of posts) {
        const verdict = classifyByRules(post.text);
        if (verdict) {
          await this.prisma.post.update({ where: { id: post.id }, data: { adScore: verdict.adScore } });
          junk++;
        }
      }
      scanned += posts.length;
      cursor = posts[posts.length - 1].id;
      if (posts.length < PAGE_SIZE) break;
    }

    this.logger.log(`Rules pre-filter: scanned ${scanned}, flagged ${junk} junk (rest judged on clusters).`);
    return { scanned, junk };
  }

  async run(ctx?: LlmContext): Promise<FilterRunResult> {
    let total = 0;
    let byRules = 0;
    let byLlm = 0;

    // Loop over pages of unfiltered posts until the backlog is cleared.
    for (;;) {
      if (total >= SAFETY_CAP) {
        this.logger.warn(`Filter safety cap (${SAFETY_CAP}) reached; stopping this run.`);
        break;
      }

      const posts = await this.prisma.post.findMany({
        where: { adScore: null },
        orderBy: { date: 'desc' },
        take: PAGE_SIZE,
        select: { id: true, text: true },
      });
      if (posts.length === 0) break;

      const llmQueue: PendingPost[] = [];
      for (const post of posts) {
        const verdict = classifyByRules(post.text);
        if (verdict) {
          await this.prisma.post.update({ where: { id: post.id }, data: { adScore: verdict.adScore } });
          byRules++;
        } else {
          llmQueue.push({ id: post.id, text: post.text });
        }
      }

      for (const batch of chunk(llmQueue, LLM_BATCH_SIZE)) {
        byLlm += await this.classifyBatch(batch, ctx);
      }

      total += posts.length;
    }

    if (total === 0) {
      this.logger.log('No posts pending filtering.');
    } else {
      this.logger.log(`Filtered ${total} posts (rules: ${byRules}, llm: ${byLlm}).`);
    }
    return { total, byRules, byLlm };
  }

  private async classifyBatch(batch: PendingPost[], ctx?: LlmContext): Promise<number> {
    const items = batch.map((p) => ({ id: p.id, text: p.text.slice(0, TEXT_LIMIT) }));

    const res = await this.llm.chat<{ results: LlmVerdict[] }>(
      'filter',
      {
        system: SYSTEM_PROMPT,
        json: true,
        jsonSchema: FILTER_SCHEMA as unknown as Record<string, unknown>,
        maxTokens: 1024,
        messages: [{ role: 'user', content: `Posts:\n${JSON.stringify(items)}` }],
      },
      ctx,
    );

    const verdicts = new Map<string, number>();
    for (const v of res.data?.results ?? []) {
      verdicts.set(v.id, clamp01(Number(v.adScore)));
    }

    let updated = 0;
    for (const p of batch) {
      // Posts the model omitted default to 0.5 (uncertain) so they are not re-picked endlessly.
      const adScore = verdicts.get(p.id) ?? 0.5;
      await this.prisma.post.update({ where: { id: p.id }, data: { adScore } });
      updated++;
    }
    return updated;
  }
}
