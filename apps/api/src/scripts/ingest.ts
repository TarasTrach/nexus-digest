import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { IngestService } from '../ingest/ingest.service';
import { MtprotoClientService } from '../mtproto/mtproto.client.service';

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn', 'log'],
  });

  try {
    const mtproto = app.get(MtprotoClientService);
    try {
      const me = await mtproto.getMe();
      console.log(`Logged in as ${me.displayName} (id ${me.id})`);
    } catch {
      console.error('Not logged in (no valid session). Run: pnpm --filter @nexus/api login');
      return;
    }

    const ingest = app.get(IngestService);
    const results = await ingest.runAll();

    console.log('\nIngest summary:');
    for (const r of results) {
      console.log(`  ${r.channel}: ${r.error ? `ERROR (${r.error})` : `${r.added} new`}`);
    }
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
