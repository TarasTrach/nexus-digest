import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { LlmService } from '../llm/llm.service';
import { PrismaService } from '../prisma/prisma.service';

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });

  try {
    const llm = app.get(LlmService);
    const prisma = app.get(PrismaService);

    if (!process.env.GEMINI_API_KEY) {
      console.log('GEMINI_API_KEY is not set — skipping live LLM smoke test.');
      console.log('Add GEMINI_API_KEY to .env and re-run: pnpm --filter @nexus/api smoke:llm');
      return;
    }

    const modelId = await llm.resolveChatModelId();
    console.log(`Resolved chat model: ${modelId}`);

    const chat = await llm.chat('smoke', {
      messages: [{ role: 'user', content: 'Reply with exactly one word: pong' }],
      maxTokens: 16,
    });
    console.log(
      `chat -> "${chat.text.trim()}" | in=${chat.usage.inputTokens} out=${chat.usage.outputTokens} | model=${chat.model}`,
    );

    const emb = await llm.embed('smoke', ['hello world', 'привіт світ']);
    console.log(
      `embed -> ${emb.vectors.length} vectors x ${emb.vectors[0]?.length ?? 0} dims | in=${emb.usage.inputTokens}`,
    );

    const calls = await prisma.llmCall.findMany({ orderBy: { ts: 'desc' }, take: 5 });
    console.log('recent LlmCall rows:');
    for (const c of calls) {
      console.log(
        `  ${c.flow} ${c.model} in=${c.inputTokens} out=${c.outputTokens} cost=$${c.costUsd.toString()}`,
      );
    }
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
