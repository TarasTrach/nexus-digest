import { TelegramClient } from '@mtcute/node';
import { resolveSessionPath } from '../mtproto/session-path';

async function main() {
  const apiId = Number(process.env.TG_API_ID);
  const apiHash = process.env.TG_API_HASH;
  if (!apiId || !apiHash) {
    console.error('TG_API_ID / TG_API_HASH are not set in .env (get them at https://my.telegram.org/apps)');
    process.exit(1);
  }

  const sessionPath = resolveSessionPath(process.env.TG_SESSION);
  const tg = new TelegramClient({ apiId, apiHash, storage: sessionPath });

  // `start()` on the node client uses readline to prompt for phone / code / 2FA.
  const me = await tg.start();
  console.log(`Logged in as ${me.displayName} (id ${me.id}, username @${me.username ?? '-'})`);
  console.log(`Session saved to: ${sessionPath}`);

  await tg.destroy();
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
