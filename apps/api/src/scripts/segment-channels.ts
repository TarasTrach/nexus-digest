import { PrismaClient } from '@prisma/client';

// Curate the national UA segment's channels (editorial; admin UI comes later).
//   pnpm segment-channels              -> bootstrap: link all active channels
//   pnpm segment-channels --list       -> show the segment's channels
//   pnpm segment-channels --add @a @b  -> link existing channels by username
//   pnpm segment-channels --remove @a  -> unlink channels by username
const prisma = new PrismaClient();

function normUsername(s: string): string {
  return s
    .trim()
    .replace(/^https?:\/\/t\.me\//i, '')
    .replace(/^@/, '');
}

async function nationalSegment() {
  const existing = await prisma.segment.findFirst({
    where: { countryCode: 'UA', type: 'national', cityKey: null },
  });
  if (existing) return existing;
  return prisma.segment.create({ data: { type: 'national', countryCode: 'UA', title: 'Україна' } });
}

async function link(segmentId: string, channelId: string): Promise<void> {
  await prisma.segmentChannel.upsert({
    where: { segmentId_channelId: { segmentId, channelId } },
    update: {},
    create: { segmentId, channelId },
  });
}

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2);
  const seg = await nationalSegment();
  const label = `${seg.title} (${seg.type}/${seg.countryCode})`;

  if (cmd === '--list') {
    const rows = await prisma.segmentChannel.findMany({
      where: { segmentId: seg.id },
      include: { channel: true },
      orderBy: { channel: { title: 'asc' } },
    });
    console.log(`Segment ${label} — ${rows.length} channels:`);
    for (const r of rows) console.log(`  - ${r.channel.title} (@${r.channel.username ?? '-'})`);
    return;
  }

  if (cmd === '--add' || cmd === '--remove') {
    const usernames = rest.map(normUsername).filter(Boolean);
    if (usernames.length === 0) {
      console.error(`Usage: segment-channels ${cmd} @username [@username...]`);
      return;
    }
    for (const u of usernames) {
      const ch = await prisma.channel.findFirst({
        where: { username: { equals: u, mode: 'insensitive' } },
      });
      if (!ch) {
        console.warn(`skip @${u}: channel not found (add it first via add-channel)`);
        continue;
      }
      if (cmd === '--add') {
        await link(seg.id, ch.id);
        console.log(`+ @${u}`);
      } else {
        await prisma.segmentChannel.deleteMany({ where: { segmentId: seg.id, channelId: ch.id } });
        console.log(`- @${u}`);
      }
    }
    return;
  }

  // Default: bootstrap — link every active channel into the national segment.
  const channels = await prisma.channel.findMany({ where: { isActive: true } });
  for (const ch of channels) await link(seg.id, ch.id);
  console.log(`Bootstrapped ${label}: linked ${channels.length} active channels.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
