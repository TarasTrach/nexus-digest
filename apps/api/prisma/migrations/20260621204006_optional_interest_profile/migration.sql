-- DropIndex
DROP INDEX "Post_embedding_hnsw_idx";

-- AlterTable
ALTER TABLE "Settings" ALTER COLUMN "interestProfile" DROP NOT NULL;
