-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "vector";

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'uk',
    "country" TEXT,
    "tier" TEXT,
    "cityKey" TEXT,
    "interestProfile" TEXT,
    "scheduleCron" TEXT,
    "timezone" TEXT,
    "onboardedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Country" (
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "defaultLanguage" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Country_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "Channel" (
    "id" TEXT NOT NULL,
    "tgId" BIGINT NOT NULL,
    "username" TEXT,
    "title" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "subscribers" INTEGER,
    "avatar" TEXT,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Channel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserChannel" (
    "userId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserChannel_pkey" PRIMARY KEY ("userId","channelId")
);

-- CreateTable
CREATE TABLE "Post" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "tgMessageId" INTEGER NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "text" TEXT NOT NULL,
    "hasMedia" BOOLEAN NOT NULL DEFAULT false,
    "mediaType" TEXT,
    "raw" JSONB NOT NULL,
    "embedding" vector(768),
    "adScore" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Post_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IngestState" (
    "channelId" TEXT NOT NULL,
    "lastMessageId" INTEGER NOT NULL DEFAULT 0,
    "lastPolledAt" TIMESTAMP(3),

    CONSTRAINT "IngestState_pkey" PRIMARY KEY ("channelId")
);

-- CreateTable
CREATE TABLE "Segment" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "countryCode" TEXT NOT NULL,
    "cityKey" TEXT,
    "title" TEXT NOT NULL,

    CONSTRAINT "Segment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SegmentChannel" (
    "segmentId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,

    CONSTRAINT "SegmentChannel_pkey" PRIMARY KEY ("segmentId","channelId")
);

-- CreateTable
CREATE TABLE "Topic" (
    "key" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Topic_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "UserInterest" (
    "userId" TEXT NOT NULL,
    "topicKey" TEXT NOT NULL,
    "stance" TEXT NOT NULL DEFAULT 'like',
    "weight" DOUBLE PRECISION,

    CONSTRAINT "UserInterest_pkey" PRIMARY KEY ("userId","topicKey")
);

-- CreateTable
CREATE TABLE "Digest" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'personal',
    "date" DATE NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'uk',
    "userId" TEXT,
    "segmentId" TEXT,
    "model" TEXT,
    "params" JSONB,
    "costUsd" DECIMAL(12,6) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "deliveredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Digest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DigestItem" (
    "id" TEXT NOT NULL,
    "digestId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "details" TEXT NOT NULL,
    "importance" DOUBLE PRECISION NOT NULL,
    "section" TEXT NOT NULL,
    "sourceCount" INTEGER NOT NULL DEFAULT 1,
    "sourcePostIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "links" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "DigestItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LlmCall" (
    "id" TEXT NOT NULL,
    "ts" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "flow" TEXT NOT NULL,
    "kind" TEXT,
    "model" TEXT NOT NULL,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DECIMAL(12,6) NOT NULL DEFAULT 0,
    "digestId" TEXT,
    "userId" TEXT,
    "segmentId" TEXT,
    "language" TEXT,

    CONSTRAINT "LlmCall_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CostDaily" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "kind" TEXT NOT NULL,
    "flow" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "segmentId" TEXT,
    "language" TEXT,
    "costUsd" DECIMAL(12,6) NOT NULL DEFAULT 0,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "CostDaily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AppSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "model" TEXT NOT NULL DEFAULT 'gemini-2.5-flash-lite',
    "signalBudget" INTEGER NOT NULL DEFAULT 12,
    "scheduleCron" TEXT NOT NULL DEFAULT '0 8 * * *',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AppSettings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "User_tier_idx" ON "User"("tier");

-- CreateIndex
CREATE UNIQUE INDEX "Channel_tgId_key" ON "Channel"("tgId");

-- CreateIndex
CREATE UNIQUE INDEX "Channel_username_key" ON "Channel"("username");

-- CreateIndex
CREATE INDEX "UserChannel_channelId_idx" ON "UserChannel"("channelId");

-- CreateIndex
CREATE INDEX "Post_channelId_date_idx" ON "Post"("channelId", "date");

-- CreateIndex
CREATE INDEX "Post_date_idx" ON "Post"("date");

-- CreateIndex
CREATE UNIQUE INDEX "Post_channelId_tgMessageId_key" ON "Post"("channelId", "tgMessageId");

-- CreateIndex
CREATE INDEX "Segment_countryCode_idx" ON "Segment"("countryCode");

-- CreateIndex
CREATE UNIQUE INDEX "Segment_countryCode_type_cityKey_key" ON "Segment"("countryCode", "type", "cityKey");

-- CreateIndex
CREATE INDEX "SegmentChannel_channelId_idx" ON "SegmentChannel"("channelId");

-- CreateIndex
CREATE INDEX "UserInterest_topicKey_idx" ON "UserInterest"("topicKey");

-- CreateIndex
CREATE INDEX "Digest_date_idx" ON "Digest"("date");

-- CreateIndex
CREATE INDEX "Digest_userId_createdAt_idx" ON "Digest"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "DigestItem_digestId_idx" ON "DigestItem"("digestId");

-- CreateIndex
CREATE INDEX "LlmCall_ts_idx" ON "LlmCall"("ts");

-- CreateIndex
CREATE INDEX "LlmCall_digestId_idx" ON "LlmCall"("digestId");

-- CreateIndex
CREATE INDEX "LlmCall_userId_ts_idx" ON "LlmCall"("userId", "ts");

-- CreateIndex
CREATE INDEX "CostDaily_date_idx" ON "CostDaily"("date");

-- CreateIndex
CREATE UNIQUE INDEX "CostDaily_date_kind_flow_model_segmentId_language_key" ON "CostDaily"("date", "kind", "flow", "model", "segmentId", "language");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_country_fkey" FOREIGN KEY ("country") REFERENCES "Country"("code") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserChannel" ADD CONSTRAINT "UserChannel_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserChannel" ADD CONSTRAINT "UserChannel_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "Channel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Post" ADD CONSTRAINT "Post_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "Channel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IngestState" ADD CONSTRAINT "IngestState_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "Channel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Segment" ADD CONSTRAINT "Segment_countryCode_fkey" FOREIGN KEY ("countryCode") REFERENCES "Country"("code") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SegmentChannel" ADD CONSTRAINT "SegmentChannel_segmentId_fkey" FOREIGN KEY ("segmentId") REFERENCES "Segment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SegmentChannel" ADD CONSTRAINT "SegmentChannel_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "Channel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserInterest" ADD CONSTRAINT "UserInterest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserInterest" ADD CONSTRAINT "UserInterest_topicKey_fkey" FOREIGN KEY ("topicKey") REFERENCES "Topic"("key") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Digest" ADD CONSTRAINT "Digest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DigestItem" ADD CONSTRAINT "DigestItem_digestId_fkey" FOREIGN KEY ("digestId") REFERENCES "Digest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LlmCall" ADD CONSTRAINT "LlmCall_digestId_fkey" FOREIGN KEY ("digestId") REFERENCES "Digest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateIndex (manual): HNSW index for cosine similarity on Post.embedding.
-- Prisma migrate does not generate pgvector indexes, so it is added by hand.
CREATE INDEX "Post_embedding_hnsw_idx" ON "Post" USING hnsw ("embedding" vector_cosine_ops);
