-- Stage 3 (Segments engine): reuse identity for shared segment digests.
-- One digest per (segmentId, language, date). Personal digests have
-- segmentId = NULL; NULLs are distinct in Postgres, so they are unconstrained.

-- CreateIndex
CREATE UNIQUE INDEX "Digest_segmentId_language_date_key" ON "Digest"("segmentId", "language", "date");
