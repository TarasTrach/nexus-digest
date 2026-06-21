import { Module } from '@nestjs/common';
import { LlmService } from './llm.service';
import { GeminiChatProvider } from './providers/gemini.chat.provider';
import { AnthropicChatProvider } from './providers/anthropic.chat.provider';
import { GeminiEmbeddingProvider } from './providers/gemini.embedding.provider';

@Module({
  providers: [LlmService, GeminiChatProvider, AnthropicChatProvider, GeminiEmbeddingProvider],
  exports: [LlmService],
})
export class LlmModule {}
