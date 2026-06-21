import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleGenAI } from '@google/genai';
import { EmbeddingProvider, Provider, Usage } from '../types';

function l2normalize(vec: number[]): number[] {
  let sumSq = 0;
  for (const v of vec) sumSq += v * v;
  const norm = Math.sqrt(sumSq);
  if (norm === 0) return vec;
  return vec.map((v) => v / norm);
}

@Injectable()
export class GeminiEmbeddingProvider implements EmbeddingProvider {
  readonly provider: Provider = 'gemini';
  private client?: GoogleGenAI;

  constructor(private readonly config: ConfigService) {}

  private getClient(): GoogleGenAI {
    if (!this.client) {
      const apiKey = this.config.get<string>('GEMINI_API_KEY');
      if (!apiKey) {
        throw new Error('GEMINI_API_KEY is not set');
      }
      this.client = new GoogleGenAI({ apiKey });
    }
    return this.client;
  }

  async embed(
    apiModel: string,
    texts: string[],
    dim: number,
  ): Promise<{ vectors: number[][]; usage: Usage }> {
    const ai = this.getClient();

    const res = await ai.models.embedContent({
      model: apiModel,
      contents: texts,
      config: { outputDimensionality: dim, taskType: 'SEMANTIC_SIMILARITY' },
    });

    // gemini-embedding-001 does NOT auto-normalize when dim != 3072, so we do it.
    const vectors = (res.embeddings ?? []).map((e) => l2normalize(e.values ?? []));

    // The embeddings API does not return token usage; estimate for cost logging.
    const inputTokens = texts.reduce((acc, t) => acc + Math.ceil(t.length / 4), 0);

    return { vectors, usage: { inputTokens, outputTokens: 0 } };
  }
}
