import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { LlmService } from '../llm/llm.service';
import { LlmContext } from '../llm/types';
import { JUNK_THRESHOLD } from '../filter/filter.constants';

export interface EmbeddingRunResult {
  embedded: number;
}

// Process pending posts in pages, looping until none remain (or the safety cap).
const PAGE_SIZE = 256;
const SAFETY_CAP = 5000;
const BATCH_SIZE = 64;
// gemini-embedding-001 input limit is 2048 tokens; cap chars well under that.
const TEXT_LIMIT = 6000;
const MIN_TEXT_LEN = 10;

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

@Injectable()
export class EmbeddingService {
  private readonly logger = new Logger(EmbeddingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmService,
  ) {}

  async run(ctx?: LlmContext): Promise<EmbeddingRunResult> {
    let embedded = 0;
    let processed = 0;

    // Loop over pages of pending posts until the backlog is cleared.
    for (;;) {
      if (processed >= SAFETY_CAP) {
        this.logger.warn(`Embedding safety cap (${SAFETY_CAP}) reached; stopping this run.`);
        break;
      }

      // embedding is an Unsupported("vector") column, so it must be read via raw SQL.
      // Embed posts that aren't obvious junk: adScore NULL (deferred to the cluster
      // judge) or below the junk threshold; only rules-flagged junk is skipped.
      const rows = await this.prisma.$queryRaw<{ id: string; text: string }[]>`
        SELECT id, text
        FROM "Post"
        WHERE embedding IS NULL
          AND ("adScore" IS NULL OR "adScore" < ${JUNK_THRESHOLD})
          AND char_length(trim(text)) >= ${MIN_TEXT_LEN}
        ORDER BY date DESC
        LIMIT ${PAGE_SIZE}
      `;
      if (rows.length === 0) break;

      for (const batch of chunk(rows, BATCH_SIZE)) {
        const texts = batch.map((r) => r.text.slice(0, TEXT_LIMIT));
        const { vectors } = await this.llm.embed('embed', texts, ctx);

        for (let i = 0; i < batch.length; i++) {
          const vec = vectors[i];
          if (!vec || vec.length === 0) {
            this.logger.warn(`Empty embedding for post ${batch[i].id}, skipping`);
            continue;
          }
          await this.writeEmbedding(batch[i].id, vec);
          embedded++;
        }
      }

      processed += rows.length;
    }

    if (processed === 0) {
      this.logger.log('No posts pending embedding.');
    } else {
      this.logger.log(`Embedded ${embedded} posts.`);
    }
    return { embedded };
  }

  private async writeEmbedding(id: string, vector: number[]): Promise<void> {
    const literal = `[${vector.join(',')}]`;
    await this.prisma.$executeRaw`UPDATE "Post" SET embedding = ${literal}::vector WHERE id = ${id}`;
  }
}
