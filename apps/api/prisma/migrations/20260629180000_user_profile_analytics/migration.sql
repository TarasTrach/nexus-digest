-- User profile snapshot for analytics (captured at /start and on Mini App requests).
-- All additive and nullable/defaulted — no data loss.

-- AlterTable
ALTER TABLE "User"
  ADD COLUMN "firstName" TEXT,
  ADD COLUMN "lastName" TEXT,
  ADD COLUMN "username" TEXT,
  ADD COLUMN "languageCode" TEXT,
  ADD COLUMN "isPremium" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "addedToAttachmentMenu" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "isBot" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "photoUrl" TEXT,
  ADD COLUMN "allowsWriteToPm" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "lastSeenAt" TIMESTAMP(3);
