import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

// Fixed topic taxonomy (foundation). The interest quiz and score classification
// wire this up in a later stage; titles here are dev/uk fallbacks (localized on render).
const TOPICS: { key: string; title: string; order: number }[] = [
  { key: 'politics', title: 'Політика', order: 10 },
  { key: 'war', title: 'Війна', order: 20 },
  { key: 'economy', title: 'Економіка', order: 30 },
  { key: 'tech', title: 'Технології', order: 40 },
  { key: 'ai', title: 'AI', order: 50 },
  { key: 'crypto', title: 'Крипто', order: 60 },
  { key: 'sports', title: 'Спорт', order: 70 },
  { key: 'science', title: 'Наука', order: 80 },
  { key: 'world', title: 'Світ', order: 90 },
  { key: 'society', title: 'Суспільство', order: 100 },
  { key: 'culture', title: 'Культура', order: 110 },
  { key: 'health', title: 'Здоровʼя', order: 120 },
  // Catch-all rubric for clusters that fit no topic (and the score fallback).
  { key: 'other', title: 'Інше', order: 999 },
];

async function main() {
  const model = process.env.DEFAULT_MODEL || 'gemini-2.5-flash-lite';
  const scheduleCron = process.env.DIGEST_CRON || '0 8 * * *';
  const ownerId = process.env.DIGEST_USER_ID;

  // Country catalog (Stage 1: UA only).
  await prisma.country.upsert({
    where: { code: 'UA' },
    update: { title: 'Україна', defaultLanguage: 'uk', isActive: true },
    create: { code: 'UA', title: 'Україна', defaultLanguage: 'uk', isActive: true },
  });

  // National content segment (Stage 3). Channels are curated via the segment-channels script.
  // find-or-create (not upsert): the (countryCode,type,cityKey) unique has a NULL cityKey.
  const nationalUa = await prisma.segment.findFirst({
    where: { countryCode: 'UA', type: 'national', cityKey: null },
  });
  if (!nationalUa) {
    await prisma.segment.create({
      data: { type: 'national', countryCode: 'UA', title: 'Україна' },
    });
  }

  // Global defaults (per-user overrides live on User).
  await prisma.appSettings.upsert({
    where: { id: 'default' },
    update: { model, scheduleCron },
    create: { id: 'default', model, scheduleCron, signalBudget: 12 },
  });

  // Fixed topic taxonomy (foundation).
  for (const t of TOPICS) {
    await prisma.topic.upsert({
      where: { key: t.key },
      update: { title: t.title, order: t.order, isActive: true },
      create: { key: t.key, title: t.title, order: t.order, isActive: true },
    });
  }

  // First user = me (personal tier), pre-onboarded so the existing pipeline keeps working.
  if (ownerId) {
    await prisma.user.upsert({
      where: { id: ownerId },
      // Do not overwrite language on re-seed so manual edits persist.
      update: { tier: 'personal', country: 'UA' },
      create: {
        id: ownerId,
        language: 'uk',
        country: 'UA',
        tier: 'personal',
        scheduleCron,
        onboardedAt: new Date(),
      },
    });
  }

  console.log('Seeded:', {
    country: 'UA',
    nationalSegment: 'UA/national',
    appSettings: { model, scheduleCron, signalBudget: 12 },
    topics: TOPICS.length,
    owner: ownerId ?? '(DIGEST_USER_ID not set)',
  });
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
