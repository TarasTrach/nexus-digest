import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { MtprotoClientService } from '../mtproto/mtproto.client.service';
import { PrismaService } from '../prisma/prisma.service';

async function main() {
  const input = process.argv[2];
  if (!input) {
    console.error('Usage: add-channel <@username | https://t.me/username>');
    process.exit(1);
  }
  const username = input.replace(/^https?:\/\/t\.me\//i, '').replace(/^@/, '');

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });

  try {
    const mtproto = app.get(MtprotoClientService);
    const prisma = app.get(PrismaService);

    try {
      await mtproto.getMe();
    } catch {
      console.error('Not logged in (no valid session). Run: pnpm --filter @nexus/api login');
      return;
    }

    const client = mtproto.getClient();
    const chat = await client.getChat(username);

    const channel = await prisma.channel.upsert({
      where: { tgId: BigInt(chat.id) },
      update: {
        username: chat.username ?? null,
        title: chat.title ?? username,
        isActive: true,
      },
      create: {
        tgId: BigInt(chat.id),
        username: chat.username ?? null,
        title: chat.title ?? username,
        isActive: true,
        userId: process.env.DIGEST_USER_ID || null,
      },
    });

    await prisma.ingestState.upsert({
      where: { channelId: channel.id },
      update: {},
      create: { channelId: channel.id, lastMessageId: 0 },
    });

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
