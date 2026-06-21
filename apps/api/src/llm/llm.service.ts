import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import {
  computeCostUsd,
  EMBEDDING_DIM,
  EMBEDDING_MODEL_ID,
  getModelSpec,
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
  private async withRetry<T>(label: string, fn: () => Promise<T>): Promise<T> {
    let attempt = 0;
    for (;;) {
      try {
        return await fn();
      } catch (err) {
        attempt++;
        if (attempt > MAX_RETRIES || !isRetryable(err)) throw err;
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

  /** Resolve the chat model id: explicit override -> Settings.model -> env default. */
  async resolveChatModelId(override?: string): Promise<string> {
    if (override) return override;
    const settings = await this.prisma.settings.findUnique({ where: { id: 'default' } });
    return settings?.model ?? this.config.get<string>('DEFAULT_MODEL') ?? FALLBACK_MODEL;
  }

  async chat<T = unknown>(
    flow: LlmFlow,
    req: ChatRequest,
    ctx?: LlmContext,
  ): Promise<ChatResponse<T>> {
    const modelId = await this.resolveChatModelId(req.model);
    const spec = getModelSpec(modelId);
    if (spec.kind !== 'chat') {
      throw new Error(`Model "${modelId}" is not a chat model`);
    }

    const provider = this.chatProviderFor(spec.provider);
    const { text, usage } = await this.withRetry(`chat[${flow}]`, () =>
      provider.chat(spec.apiModel, req),
    );
    await this.logCall(flow, spec, usage, ctx?.digestId);

    let data: T | undefined;
    if (req.json && text) {
      try {
        data = JSON.parse(text) as T;
      } catch {
        this.logger.warn(`Failed to parse JSON response for flow "${flow}" (model ${modelId})`);
      }
    }

    return { text, data, usage, model: modelId };
  }

  async embed(flow: LlmFlow, texts: string[], ctx?: LlmContext): Promise<EmbedResponse> {
    const spec = getModelSpec(EMBEDDING_MODEL_ID);
    const { vectors, usage } = await this.withRetry(`embed[${flow}]`, () =>
      this.geminiEmbed.embed(spec.apiModel, texts, spec.dim ?? EMBEDDING_DIM),
    );
    await this.logCall(flow, spec, usage, ctx?.digestId);
    return { vectors, usage, model: spec.id };
  }

  private async logCall(
    flow: LlmFlow,
    spec: ModelSpec,
    usage: Usage,
    digestId?: string,
  ): Promise<void> {
    const costUsd = computeCostUsd(spec, usage.inputTokens, usage.outputTokens);
    await this.prisma.llmCall.create({
      data: {
        flow,
        model: spec.id,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        costUsd,
        digestId: digestId ?? null,
      },
    });
  }
}
