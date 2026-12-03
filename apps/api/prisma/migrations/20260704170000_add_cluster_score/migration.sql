-- CreateTable
CREATE TABLE "ClusterScore" (
    "id" TEXT NOT NULL,
    "digestId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "segmentId" TEXT,
    "userId" TEXT,
    "representativePostId" TEXT NOT NULL,
    "postIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sourceCount" INTEGER NOT NULL,
    "topicKey" TEXT NOT NULL,
    "adScore" DOUBLE PRECISION NOT NULL,
    "importanceRaw" DOUBLE PRECISION NOT NULL,
    "importance" DOUBLE PRECISION NOT NULL,
    "selectionScore" DOUBLE PRECISION NOT NULL,
    "priorScoreId" TEXT,
    "matchSim" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClusterScore_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClusterScore_digestId_runId_idx" ON "ClusterScore"("digestId", "runId");

-- CreateIndex
CREATE INDEX "ClusterScore_segmentId_createdAt_idx" ON "ClusterScore"("segmentId", "createdAt");

-- CreateIndex
CREATE INDEX "ClusterScore_userId_createdAt_idx" ON "ClusterScore"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "ClusterScore_createdAt_idx" ON "ClusterScore"("createdAt");

-- AddForeignKey
ALTER TABLE "ClusterScore" ADD CONSTRAINT "ClusterScore_digestId_fkey" FOREIGN KEY ("digestId") REFERENCES "Digest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
