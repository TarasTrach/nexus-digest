import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import {
  computeCostUsd,
  EMBEDDING_DIM,
  EMBEDDING_MODEL_ID,
  getModelSpec,
  MODEL_CATALOG,
  ModelSpec,
} from './model-catalog';
import { GeminiChatProvider } from './providers/gemini.chat.provider';
import { AnthropicChatProvider } from './providers/anthropic.chat.provider';
import { GeminiEmbeddingProvider } from './providers/gemini.embedding.provider';
import { ChatProvider, ChatRequest, ChatResponse, EmbedResponse, LlmContext, LlmFlow, Provider, Usage } from './types';

const FALLBACK_MODEL = 'gemini-2.5-flash-lite';

// Retry transient provider errors (rate limits / server overload).
const MAX_RETRIES = 5;
const MAX_BACKOFF_MS = 30_000;
// Fewer attempts on a non-final model before escalating to its fallback, so a
// persistently overloaded model (503) hands off quickly instead of stalling.
const PRIMARY_RETRIES = 2;
// Guard against fallback loops/runaway chains.
const MAX_MODEL_CHAIN = 3;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errToString(err: unknown): string {
  if (err instanceof Error) return err.message;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

function getStatus(err: unknown): number | undefined {
  if (err && typeof err === 'object') {
    const anyErr = err as { status?: unknown; error?: { code?: unknown } };
    if (typeof anyErr.status === 'number') return anyErr.status;
    if (anyErr.error && typeof anyErr.error.code === 'number') return anyErr.error.code;
  }
  return undefined;
}

function isRetryable(err: unknown): boolean {
  const status = getStatus(err);
  if (status && [429, 500, 502, 503, 504].includes(status)) return true;
  const msg = errToString(err).toUpperCase();
  return (
    msg.includes('UNAVAILABLE') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('OVERLOADED') ||
    /"CODE":\s*(429|500|502|503|504)/.test(msg)
  );
}

function parseRetryDelayMs(err: unknown): number | null {
  const m = errToString(err).match(/"retryDelay":\s*"(\d+(?:\.\d+)?)s"/i);
  return m ? Math.ceil(parseFloat(m[1]) * 1000) : null;
}

@Injectable()
export class LlmService {
  private readonly logger = new Logger(LlmService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly gemini: GeminiChatProvider,
    private readonly anthropic: AnthropicChatProvider,
    private readonly geminiEmbed: GeminiEmbeddingProvider,
  ) {}

  private chatProviderFor(provider: Provider): ChatProvider {
    return provider === 'anthropic' ? this.anthropic : this.gemini;
  }

  /** Retry transient provider errors (429/5xx) with backoff, honoring retryDelay when present. */
  private async withRetry<T>(label: string, fn: () => Promise<T>, maxRetries: number = MAX_RETRIES): Promise<T> {
    let attempt = 0;
    for (;;) {
      try {
        return await fn();
      } catch (err) {
        attempt++;
        if (attempt > maxRetries || !isRetryable(err)) throw err;
        const suggested = parseRetryDelayMs(err);
        const backoff = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** (attempt - 1));
        const delay = (suggested ?? backoff) + Math.floor(Math.random() * 500);
        this.logger.warn(
          `${label}: transient error (attempt ${attempt}/${MAX_RETRIES}), retrying in ${delay}ms`,
        );
        await sleep(delay);
      }
    }
  }

  /** Resolve the chat model id: explicit override -> AppSettings.model -> env default. */
  async resolveChatModelId(override?: string): Promise<string> {
    if (override) return override;
    const settings = await this.prisma.appSettings.findUnique({ where: { id: 'default' } });
    return settings?.model ?? this.config.get<string>('DEFAULT_MODEL') ?? FALLBACK_MODEL;
  }

  async chat<T = unknown>(
    flow: LlmFlow,
    req: ChatRequest,
    ctx?: LlmContext,
  ): Promise<ChatResponse<T>> {
    const chain = this.modelChain(await this.resolveChatModelId(req.model));
    let lastErr: unknown;

    for (let i = 0; i < chain.length; i++) {
      const modelId = chain[i];
      const spec = getModelSpec(modelId);
      if (spec.kind !== 'chat') throw new Error(`Model "${modelId}" is not a chat model`);
      const isLast = i === chain.length - 1;
      // Escalate quickly off an overloaded primary; spend the full retry budget on the last model.
      const maxRetries = isLast ? MAX_RETRIES : PRIMARY_RETRIES;

      try {
        const { text, usage } = await this.withRetry(
          `chat[${flow}]`,
          () => this.chatProviderFor(spec.provider).chat(spec.apiModel, req),
          maxRetries,
        );
        await this.logCall(flow, spec, usage, ctx);
        if (i > 0) this.logger.log(`chat[${flow}]: served by fallback model ${modelId}`);

        let data: T | undefined;
        if (req.json && text) {
          try {
            data = JSON.parse(text) as T;
          } catch {
            this.logger.warn(`Failed to parse JSON response for flow "${flow}" (model ${modelId})`);
          }
        }
        return { text, data, usage, model: modelId };
      } catch (err) {
        lastErr = err;
        if (!isLast && isRetryable(err)) {
          this.logger.warn(
            `chat[${flow}]: model ${modelId} unavailable; falling back to ${chain[i + 1]} (${errToString(err).slice(0, 100)})`,
          );
          continue;
        }
        throw err;
      }
    }
    throw lastErr;
  }

  /** Build the model fallback chain by following `fallback` links (loop-guarded). */
  private modelChain(startId: string): string[] {
    const chain: string[] = [];
    const seen = new Set<string>();
    let id: string | undefined = startId;
    while (id && !seen.has(id) && chain.length < MAX_MODEL_CHAIN) {
      seen.add(id);
      chain.push(id);
      id = MODEL_CATALOG[id]?.fallback;
    }
    return chain;
  }

  async embed(flow: LlmFlow, texts: string[], ctx?: LlmContext): Promise<EmbedResponse> {
    const spec = getModelSpec(EMBEDDING_MODEL_ID);
    const { vectors, usage } = await this.withRetry(`embed[${flow}]`, () =>
      this.geminiEmbed.embed(spec.apiModel, texts, spec.dim ?? EMBEDDING_DIM),
    );
    await this.logCall(flow, spec, usage, ctx);
    return { vectors, usage, model: spec.id };
  }

  private async logCall(
    flow: LlmFlow,
    spec: ModelSpec,
    usage: Usage,
    ctx?: LlmContext,
  ): Promise<void> {
    const costUsd = computeCostUsd(spec, usage.inputTokens, usage.outputTokens);
    await this.prisma.llmCall.create({
      data: {
        flow,
        model: spec.id,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        costUsd,
        digestId: ctx?.digestId ?? null,
        userId: ctx?.userId ?? null,
        segmentId: ctx?.segmentId ?? null,
        language: ctx?.language ?? null,
        kind: ctx?.kind ?? null,
      },
    });
  }
}
