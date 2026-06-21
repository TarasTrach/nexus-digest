import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const model = process.env.DEFAULT_MODEL || 'gemini-2.5-flash-lite';
  const scheduleCron = process.env.DIGEST_CRON || '0 8 * * *';
  const userId = process.env.DIGEST_USER_ID || null;

  const interestProfile =
    'PLACEHOLDER interest profile. Replace with a description of the topics, ' +
    'people, and sources you care about, and what to ignore. Used by ScoreService ' +
    'to rank news relevance.';

  const settings = await prisma.settings.upsert({
    where: { id: 'default' },
    // Do not overwrite interestProfile/signalBudget on re-seed so manual edits persist.
    update: { model, scheduleCron, userId },
    create: {
      id: 'default',
      model,
      scheduleCron,
      userId,
      interestProfile,
      signalBudget: 12,
    },
  });

  console.log('Seeded Settings:', {
    id: settings.id,
    model: settings.model,
    scheduleCron: settings.scheduleCron,
    userId: settings.userId,
    signalBudget: settings.signalBudget,
  });
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
