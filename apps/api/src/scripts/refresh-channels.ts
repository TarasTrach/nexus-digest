import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { ChannelsService } from '../channels/channels.service';
import { PrismaService } from '../prisma/prisma.service';

// One-off: backfill avatar + subscriber count + title for already-added channels.
async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn', 'log'],
  });

  try {
    const channels = app.get(ChannelsService);
    const prisma = app.get(PrismaService);
    const all = await prisma.channel.findMany();

    for (const ch of all) {
      if (!ch.username) {
        console.log(`skip ${ch.title} (no username)`);
        continue;
      }
      try {
        const info = await channels.fetchInfo(ch.username);
        await prisma.channel.update({
          where: { id: ch.id },
          data: { subscribers: info.subscribers, avatar: info.avatar, title: info.title },
        });
        console.log(`refreshed @${ch.username}: subs=${info.subscribers} avatar=${info.avatar ? 'yes' : 'no'}`);
      } catch (err) {
        console.warn(`failed @${ch.username}: ${(err as Error).message}`);
      }
    }
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
