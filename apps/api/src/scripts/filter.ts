import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { FilterService } from '../filter/filter.service';

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn', 'log'],
  });

  try {
    if (!process.env.GEMINI_API_KEY) {
      console.error('GEMINI_API_KEY is not set — needed for the LLM filter step.');
      return;
    }
    const filter = app.get(FilterService);
    const result = await filter.run();
    console.log(`\nFilter done: total=${result.total}, byRules=${result.byRules}, byLlm=${result.byLlm}`);
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
