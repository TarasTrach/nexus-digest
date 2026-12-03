import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { MtprotoClientService } from '../mtproto/mtproto.client.service';
import { ChannelsService } from '../channels/channels.service';

// Adds a global channel and follows it for the owner (DIGEST_USER_ID).
async function main() {
  const input = process.argv[2];
  if (!input) {
    console.error('Usage: add-channel <@username | https://t.me/username>');
    process.exit(1);
  }
  const ownerId = process.env.DIGEST_USER_ID;
  if (!ownerId) {
    console.error('DIGEST_USER_ID is not set — needed to follow the channel for the owner.');
    process.exit(1);
  }

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });

  try {
    const mtproto = app.get(MtprotoClientService);
    const channels = app.get(ChannelsService);

    try {
      await mtproto.getMe();
    } catch {
      console.error('Not logged in (no valid session). Run: pnpm --filter @nexus/api login');
      return;
    }

    const channel = await channels.addByUsername(input, ownerId);
    console.log(
      `Added/updated channel: ${channel.title} (@${channel.username ?? '-'}) tgId=${channel.tgId.toString()}`,
    );
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
