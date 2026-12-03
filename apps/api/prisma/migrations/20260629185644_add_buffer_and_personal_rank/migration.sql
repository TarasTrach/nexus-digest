-- DropIndex
DROP INDEX "Post_embedding_hnsw_idx";

-- AlterTable
ALTER TABLE "AppSettings" ADD COLUMN     "bufferSize" INTEGER NOT NULL DEFAULT 24;

-- CreateTable
CREATE TABLE "PersonalRank" (
    "userId" TEXT NOT NULL,
    "sourceDigestId" TEXT NOT NULL,
    "orderedItemIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "hiddenItemIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PersonalRank_pkey" PRIMARY KEY ("userId","sourceDigestId")
);

-- CreateIndex
CREATE INDEX "PersonalRank_sourceDigestId_idx" ON "PersonalRank"("sourceDigestId");

-- AddForeignKey
ALTER TABLE "PersonalRank" ADD CONSTRAINT "PersonalRank_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonalRank" ADD CONSTRAINT "PersonalRank_sourceDigestId_fkey" FOREIGN KEY ("sourceDigestId") REFERENCES "Digest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
