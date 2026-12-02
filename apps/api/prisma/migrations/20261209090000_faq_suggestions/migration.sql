-- ADR 104: FAQ suggestions learned from chats, reviewed by the owner.
-- CreateEnum
CREATE TYPE "FaqSuggestionSource" AS ENUM ('IMPORT_INSTAGRAM', 'IMPORT_FACEBOOK', 'CONVERSATIONS');
CREATE TYPE "FaqSuggestionStatus" AS ENUM ('PENDING', 'APPROVED', 'DISMISSED');

-- CreateTable
CREATE TABLE "faq_suggestions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "channel_account_id" UUID,
    "source" "FaqSuggestionSource" NOT NULL,
    "question" VARCHAR(200) NOT NULL,
    "answer" VARCHAR(600),
    "language" VARCHAR(8) NOT NULL,
    "evidence_count" INTEGER NOT NULL DEFAULT 1,
    "has_hard_fact" BOOLEAN NOT NULL DEFAULT false,
    "status" "FaqSuggestionStatus" NOT NULL DEFAULT 'PENDING',
    "faq_document_id" UUID,
    "question_key" VARCHAR(200) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "decided_at" TIMESTAMPTZ(6),

    CONSTRAINT "faq_suggestions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "faq_suggestions_tenant_id_status_evidence_count_idx" ON "faq_suggestions"("tenant_id", "status", "evidence_count");
-- One pending suggestion per normalised question.
CREATE UNIQUE INDEX "faq_suggestions_one_pending_question" ON "faq_suggestions"("tenant_id", "question_key") WHERE "status" = 'PENDING';

-- AddForeignKey
ALTER TABLE "faq_suggestions" ADD CONSTRAINT "faq_suggestions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "faq_suggestions" ADD CONSTRAINT "faq_suggestions_tenant_id_channel_account_id_fkey" FOREIGN KEY ("tenant_id", "channel_account_id") REFERENCES "channel_accounts"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row level security (ADR 050), same four policies as every tenant table.
ALTER TABLE "faq_suggestions" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_select ON "faq_suggestions"
  FOR SELECT USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY tenant_isolation_insert ON "faq_suggestions"
  FOR INSERT WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY tenant_isolation_update ON "faq_suggestions"
  FOR UPDATE USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY tenant_isolation_delete ON "faq_suggestions"
  FOR DELETE USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
