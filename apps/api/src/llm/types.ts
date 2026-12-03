export type Provider = 'gemini' | 'anthropic';

export type LlmFlow = 'filter' | 'score' | 'compose' | 'embed' | 'smoke' | 'personalize' | 'dedupe' | 'review';

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ChatRequest {
  system?: string;
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
  /** Ask the provider to return JSON. */
  json?: boolean;
  /** JSON schema for structured output (used by both providers when `json` is set). */
  jsonSchema?: Record<string, unknown>;
  /** Override the model resolved from Settings.model. */
  model?: string;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

export interface ChatResponse<T = unknown> {
  text: string;
  /** Parsed JSON, present when the request set `json: true`. */
  data?: T;
  usage: Usage;
  /** Canonical model id (catalog key) that served the request. */
  model: string;
}

export interface EmbedResponse {
  /** L2-normalized embedding vectors, each of length 768. */
  vectors: number[][];
  usage: Usage;
  model: string;
}

/** Cost-attribution bucket for an LLM call. */
export type LlmKind = 'ingest' | 'segment' | 'personal' | 'personalize';

/** Optional context threaded through calls to attribute cost to a digest run. */
export interface LlmContext {
  digestId?: string;
  userId?: string;
  segmentId?: string;
  language?: string;
  kind?: LlmKind;
}

export interface ChatProvider {
  readonly provider: Provider;
  chat(apiModel: string, req: ChatRequest): Promise<{ text: string; usage: Usage }>;
}

export interface EmbeddingProvider {
  readonly provider: Provider;
  embed(apiModel: string, texts: string[], dim: number): Promise<{ vectors: number[][]; usage: Usage }>;
}
