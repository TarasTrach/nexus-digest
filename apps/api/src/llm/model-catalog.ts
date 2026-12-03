import { Provider } from './types';

export type ModelKind = 'chat' | 'embedding';

export interface ModelSpec {
  /** Canonical id used as the value of Settings.model and the `model` override. */
  id: string;
  provider: Provider;
  /** The identifier the provider's API expects. */
  apiModel: string;
  kind: ModelKind;
  /** USD per 1M input tokens. */
  inputPerMTok: number;
  /** USD per 1M output tokens. */
  outputPerMTok: number;
  /** Embedding dimensionality (embedding models only). */
  dim?: number;
  /** On persistent overload (503) / rate-limit, escalate chat calls to this model id. */
  fallback?: string;
}

// Prices verified Jun 2026. Update here when provider pricing changes.
export const MODEL_CATALOG: Record<string, ModelSpec> = {
  'gemini-2.5-flash-lite': {
    id: 'gemini-2.5-flash-lite',
    provider: 'gemini',
    apiModel: 'gemini-2.5-flash-lite',
    kind: 'chat',
    inputPerMTok: 0.1,
    outputPerMTok: 0.4,
    // flash-lite overloads (503) often; escalate to the higher-capacity flash.
    fallback: 'gemini-2.5-flash',
  },
  'gemini-2.5-flash': {
    id: 'gemini-2.5-flash',
    provider: 'gemini',
    apiModel: 'gemini-2.5-flash',
    kind: 'chat',
    inputPerMTok: 0.3,
    outputPerMTok: 2.5,
  },
  'gemini-3.1-flash-lite': {
    id: 'gemini-3.1-flash-lite',
    provider: 'gemini',
    apiModel: 'gemini-3.1-flash-lite',
    kind: 'chat',
    inputPerMTok: 0.25,
    outputPerMTok: 1.5,
  },
  'claude-sonnet-4.6': {
    id: 'claude-sonnet-4.6',
    provider: 'anthropic',
    apiModel: 'claude-sonnet-4-6',
    kind: 'chat',
    inputPerMTok: 3.0,
    outputPerMTok: 15.0,
  },
  'gemini-embedding-001': {
    id: 'gemini-embedding-001',
    provider: 'gemini',
    apiModel: 'gemini-embedding-001',
    kind: 'embedding',
    inputPerMTok: 0.15,
    outputPerMTok: 0,
    dim: 768,
  },
};

/** The fixed embedding model. Dimension is locked by the pgvector column. */
export const EMBEDDING_MODEL_ID = 'gemini-embedding-001';
export const EMBEDDING_DIM = 768;

export function getModelSpec(id: string): ModelSpec {
  const spec = MODEL_CATALOG[id];
  if (!spec) {
    throw new Error(`Unknown model id "${id}". Known: ${Object.keys(MODEL_CATALOG).join(', ')}`);
  }
  return spec;
}

export function computeCostUsd(spec: ModelSpec, inputTokens: number, outputTokens: number): number {
  return (inputTokens / 1_000_000) * spec.inputPerMTok + (outputTokens / 1_000_000) * spec.outputPerMTok;
}
