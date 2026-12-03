/*
  Warnings:

  - You are about to drop the column `section` on the `DigestItem` table. All the data in the column will be lost.
  - You are about to drop the column `interestProfile` on the `User` table. All the data in the column will be lost.

  Stage 2 (Topic foundation): the free-form `section` becomes a language-neutral
  `topicKey` (Topic.key, rendered localized); existing dev rows default to 'other'.
  The free-text `User.interestProfile` is removed in favour of structured
  `UserInterest` records written by the interest quiz.
*/
-- AlterTable
ALTER TABLE "DigestItem" DROP COLUMN "section",
ADD COLUMN     "topicKey" TEXT NOT NULL DEFAULT 'other';

-- AlterTable
ALTER TABLE "User" DROP COLUMN "interestProfile";
