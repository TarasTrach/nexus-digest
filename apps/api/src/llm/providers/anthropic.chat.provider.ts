import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import { ChatProvider, ChatRequest, Provider, Usage } from '../types';

const JSON_TOOL_NAME = 'emit_result';

@Injectable()
export class AnthropicChatProvider implements ChatProvider {
  readonly provider: Provider = 'anthropic';
  private client?: Anthropic;

  constructor(private readonly config: ConfigService) {}

  private getClient(): Anthropic {
    if (!this.client) {
      const apiKey = this.config.get<string>('ANTHROPIC_API_KEY');
      if (!apiKey) {
        throw new Error('ANTHROPIC_API_KEY is not set');
      }
      this.client = new Anthropic({ apiKey });
    }
    return this.client;
  }

  async chat(apiModel: string, req: ChatRequest): Promise<{ text: string; usage: Usage }> {
    const client = this.getClient();

    const params: Anthropic.MessageCreateParamsNonStreaming = {
      model: apiModel,
      max_tokens: req.maxTokens ?? 1024,
      messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
    };
    if (req.system) params.system = req.system;
    if (req.temperature !== undefined) params.temperature = req.temperature;

    // Structured output via a forced single tool call (more reliable than free-text JSON).
    if (req.json) {
      params.tools = [
        {
          name: JSON_TOOL_NAME,
          description: 'Return the structured result for this request.',
          input_schema: (req.jsonSchema ?? { type: 'object' }) as Anthropic.Tool.InputSchema,
        },
      ];
      params.tool_choice = { type: 'tool', name: JSON_TOOL_NAME };
    }

    const msg = await client.messages.create(params);
    const usage: Usage = {
      inputTokens: msg.usage.input_tokens,
      outputTokens: msg.usage.output_tokens,
    };

    if (req.json) {
      const toolUse = msg.content.find((b) => b.type === 'tool_use');
      const text = toolUse ? JSON.stringify((toolUse as Anthropic.ToolUseBlock).input) : '';
      return { text, usage };
    }

    const text = msg.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('');
    return { text, usage };
  }
}
