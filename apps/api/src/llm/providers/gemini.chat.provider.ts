import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleGenAI } from '@google/genai';
import { ChatProvider, ChatRequest, Provider, Usage } from '../types';

@Injectable()
export class GeminiChatProvider implements ChatProvider {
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

  async chat(apiModel: string, req: ChatRequest): Promise<{ text: string; usage: Usage }> {
    const ai = this.getClient();

    const contents = req.messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));

    const config: Record<string, unknown> = {
      // Our flows (filter/score/compose/personalize) are structured classification
      // and generation — no reasoning needed. Disabling thinking is essential for
      // the higher "flash" models: otherwise thinking tokens consume maxOutputTokens
      // and truncate the JSON (causing parse failures). Also cheaper and faster.
      thinkingConfig: { thinkingBudget: 0 },
    };
    if (req.system) config.systemInstruction = req.system;
    if (req.temperature !== undefined) config.temperature = req.temperature;
    if (req.maxTokens !== undefined) config.maxOutputTokens = req.maxTokens;
    if (req.json) {
      config.responseMimeType = 'application/json';
      if (req.jsonSchema) config.responseJsonSchema = req.jsonSchema;
    }

    const res = await ai.models.generateContent({ model: apiModel, contents, config });

    const um = res.usageMetadata;
    const usage: Usage = {
      inputTokens: um?.promptTokenCount ?? 0,
      // Thinking tokens are billed as output on Gemini 2.5 models.
      outputTokens: (um?.candidatesTokenCount ?? 0) + (um?.thoughtsTokenCount ?? 0),
    };

    return { text: res.text ?? '', usage };
  }
}
