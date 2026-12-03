import { Injectable, Logger } from '@nestjs/common';
import { IngestService } from '../ingest/ingest.service';
import { FilterService } from '../filter/filter.service';
import { EmbeddingService } from '../embedding/embedding.service';
import { LlmContext } from '../llm/types';

/**
 * Content-side work shared by every digest (personal and segment): ingest new
 * posts, filter ads/spam, embed. It is global and idempotent (filter/embed only
 * touch pending posts), so a cycle runs it once before generating any digests.
 */
@Injectable()
export class SharedPrepareService {
  private readonly logger = new Logger(SharedPrepareService.name);

  constructor(
    private readonly ingest: IngestService,
    private readonly filter: FilterService,
    private readonly embedding: EmbeddingService,
  ) {}

  async prepare(opts: { skipIngest?: boolean; ctx?: LlmContext } = {}): Promise<void> {
    if (!opts.skipIngest) await this.ingest.runAll();
    // Rules-only pre-filter (no LLM). Nuanced ad/spam judgement happens per-cluster
    // after dedup (combined with scoring), which is far fewer LLM calls than per-post.
    await this.filter.runRules();
    await this.embedding.run(opts.ctx);
    this.logger.log('Shared prepare complete (ingest + rules-filter + embed).');
  }
}
