import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const model = process.env.DEFAULT_MODEL || 'gemini-2.5-flash-lite';
  const scheduleCron = process.env.DIGEST_CRON || '0 8 * * *';
  const userId = process.env.DIGEST_USER_ID || null;

  const settings = await prisma.settings.upsert({
    where: { id: 'default' },
    // Do not overwrite interestProfile/signalBudget on re-seed so manual edits persist.
    update: { model, scheduleCron, userId },
    create: {
      id: 'default',
      model,
      scheduleCron,
      userId,
      // interestProfile is optional: when null, scoring is neutral (by intrinsic newsworthiness).
      interestProfile: null,
      signalBudget: 12,
    },
  });

  // One-off cleanup: drop the legacy placeholder so neutral scoring kicks in.
  await prisma.settings.updateMany({
    where: { interestProfile: { startsWith: 'PLACEHOLDER' } },
    data: { interestProfile: null },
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
