import { Injectable, Logger } from '@nestjs/common';
import type { UserInterestDto } from '@nexus/shared';
import { LlmService } from '../llm/llm.service';
import { LlmContext } from '../llm/types';

const TITLE_LIMIT = 140;
const MAX_RECENT_TITLES = 20;

/** A buffer entry the model chooses from (one shared/personal DigestItem). */
export interface RerankBufferItem {
  id: string;
  title: string;
  topicKey: string;
  importance: number;
}

export interface AiRerankResult {
  /** Personal top-N DigestItem ids, in display order. */
  orderedItemIds: string[];
  /** Ids the model marked as unwanted (disliked / off-interest). */
  hiddenItemIds: string[];
}

const SCHEMA = {
  type: 'object',
  properties: {
    ordered: { type: 'array', items: { type: 'string' } },
    hidden: { type: 'array', items: { type: 'string' } },
  },
  required: ['ordered', 'hidden'],
} as const;

function buildSystem(): string {
  return [
    'You personalize a news feed for one user by reranking a buffer of ready items.',
    'Order ALL items the user would want by relevance (best first) in "ordered".',
    'Put ids the user clearly would not want (disliked topics / off-interest) in "hidden".',
    'Every buffer id must appear in exactly one of "ordered" or "hidden".',
    'Already-shown headlines are provided: skip exact repeats of them, but KEEP genuine updates/developments of an ongoing story.',
    'Use only ids from the buffer. Return strictly the JSON object from the schema.',
  ].join(' ');
}

function interestLine(interests: UserInterestDto[]): string {
  const liked = interests.filter((i) => i.stance === 'like').map((i) => i.topicKey);
  const disliked = interests.filter((i) => i.stance === 'dislike').map((i) => i.topicKey);
  const parts: string[] = [];
  if (liked.length) parts.push(`Interested in: ${liked.join(', ')}.`);
  if (disliked.length) parts.push(`Not interested in: ${disliked.join(', ')}.`);
  return parts.length ? parts.join(' ') : 'No explicit interests; judge by general newsworthiness.';
}

/**
 * Per-user AI rerank: a single cheap LLM call that selects/sorts a personal top-N
 * from a shared buffer and flags unwanted items. Continuation-aware via recently
 * shown headlines. Cost is attributed with LlmContext.kind = 'personalize'.
 */
@Injectable()
export class AiRerankService {
  private readonly logger = new Logger(AiRerankService.name);

  constructor(private readonly llm: LlmService) {}

  async rerank(params: {
    buffer: RerankBufferItem[];
    interests: UserInterestDto[];
    recentTitles: string[];
    ctx: LlmContext;
  }): Promise<AiRerankResult> {
    const { buffer, interests, recentTitles, ctx } = params;
    if (buffer.length === 0) return { orderedItemIds: [], hiddenItemIds: [] };

    const allowed = new Set(buffer.map((b) => b.id));
    const items = buffer.map((b) => ({
      id: b.id,
      title: b.title.slice(0, TITLE_LIMIT),
      topicKey: b.topicKey,
      importance: Number(b.importance.toFixed(2)),
    }));
    const recent = recentTitles.slice(0, MAX_RECENT_TITLES).map((t) => t.slice(0, TITLE_LIMIT));

    const userContent = [
      interestLine(interests),
      recent.length ? `Already shown recently:\n${JSON.stringify(recent)}` : '',
      `Buffer:\n${JSON.stringify(items)}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const res = await this.llm.chat<{ ordered: string[]; hidden: string[] }>(
      'personalize',
      {
        system: buildSystem(),
        json: true,
        jsonSchema: SCHEMA as unknown as Record<string, unknown>,
        maxTokens: 1024,
        messages: [{ role: 'user', content: userContent }],
      },
      ctx,
    );

    const hidden = new Set((res.data?.hidden ?? []).filter((id) => allowed.has(id)));
    const seen = new Set<string>();
    const ordered: string[] = [];
    for (const id of res.data?.ordered ?? []) {
      if (!allowed.has(id) || hidden.has(id) || seen.has(id)) continue;
      seen.add(id);
      ordered.push(id);
    }

    return { orderedItemIds: ordered, hiddenItemIds: [...hidden] };
  }
}
