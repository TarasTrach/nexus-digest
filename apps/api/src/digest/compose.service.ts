import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { LlmService } from '../llm/llm.service';
import { LlmContext } from '../llm/types';
import { ScoredCluster } from '../dedup/cluster.types';

export const MIN_IMPORTANCE = 0.3;
const BATCH_SIZE = 8;
const TEXT_LIMIT = 1500;

interface ComposedItem {
  key: string;
  title: string;
  summary: string;
  details: string;
}

const COMPOSE_SCHEMA = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          key: { type: 'string' },
          title: { type: 'string' },
          summary: { type: 'string' },
          details: { type: 'string' },
        },
        required: ['key', 'title', 'summary', 'details'],
      },
    },
  },
  required: ['results'],
} as const;

const SYSTEM_PROMPT = [
  'Ти готуєш персональний новинний дайджест українською мовою.',
  'Для кожного кластера новин створи три рівні (ЗАВЖДИ українською, навіть якщо джерело іншою мовою):',
  '1) title — короткий заголовок (до ~80 символів);',
  '2) summary — TL;DR на 1-2 речення (найсуттєвіше);',
  '3) details — кілька речень з деталями і контекстом.',
  'Пиши стисло, по суті, без води і без рекламних формулювань. Зіставляй кожен результат із наданим "key".',
  'Поверни строго JSON-обʼєкт за схемою.',
].join(' ');

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

@Injectable()
export class ComposeService {
  private readonly logger = new Logger(ComposeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmService,
  ) {}

  /** Select, generate multi-level items, and persist DigestItems for an existing Digest. */
  async compose(
    digestId: string,
    clusters: ScoredCluster[],
    signalBudget: number,
    ctx?: LlmContext,
  ): Promise<number> {
    const selected = clusters
      .filter((c) => c.importance >= MIN_IMPORTANCE)
      .sort((a, b) => b.importance - a.importance)
      .slice(0, signalBudget);

    if (selected.length === 0) {
      this.logger.warn('No clusters passed the importance threshold; digest will be empty.');
      return 0;
    }

    const generated = new Map<string, ComposedItem>();
    for (const batch of chunk(selected, BATCH_SIZE)) {
      const items = await this.generate(batch, ctx);
      for (const it of items) generated.set(it.key, it);
    }

    // Stable ordering: group by section, then by importance desc.
    const ordered = [...selected].sort(
      (a, b) => a.section.localeCompare(b.section) || b.importance - a.importance,
    );

    let order = 0;
    for (const c of ordered) {
      const g = generated.get(c.representativePostId);
      await this.prisma.digestItem.create({
        data: {
          digestId,
          title: g?.title?.trim() || c.representativeText.slice(0, 80),
          summary: g?.summary?.trim() || '',
          details: g?.details?.trim() || '',
          importance: c.importance,
          section: c.section,
          sourceCount: c.sourceCount,
          sourcePostIds: c.postIds,
          links: c.links,
          order: order++,
        },
      });
    }

    this.logger.log(`Composed ${ordered.length} digest items.`);
    return ordered.length;
  }

  private async generate(batch: ScoredCluster[], ctx?: LlmContext): Promise<ComposedItem[]> {
    const items = batch.map((c) => ({
      key: c.representativePostId,
      section: c.section,
      sourceCount: c.sourceCount,
      text: c.representativeText.slice(0, TEXT_LIMIT),
    }));

    const res = await this.llm.chat<{ results: ComposedItem[] }>(
      'compose',
      {
        system: SYSTEM_PROMPT,
        json: true,
        jsonSchema: COMPOSE_SCHEMA as unknown as Record<string, unknown>,
        maxTokens: 2048,
        messages: [{ role: 'user', content: `Кластери:\n${JSON.stringify(items)}` }],
      },
      ctx,
    );

    return res.data?.results ?? [];
  }
}
