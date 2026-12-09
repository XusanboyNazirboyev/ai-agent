-- ADR 110: one-time challenges that link an OWNER/ADMIN's personal Telegram id.
-- CreateTable
CREATE TABLE "operator_telegram_links" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "operator_id" UUID NOT NULL,
    "channel_account_id" UUID,
    "code_hash" VARCHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "used_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),
    "created_by_operator_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "operator_telegram_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "operator_telegram_links_code_hash_key" ON "operator_telegram_links"("code_hash");
CREATE INDEX "operator_telegram_links_tenant_id_operator_id_idx" ON "operator_telegram_links"("tenant_id", "operator_id");

-- AddForeignKey
ALTER TABLE "operator_telegram_links" ADD CONSTRAINT "operator_telegram_links_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "operator_telegram_links" ADD CONSTRAINT "operator_telegram_links_tenant_id_operator_id_fkey" FOREIGN KEY ("tenant_id", "operator_id") REFERENCES "operators"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "operator_telegram_links" ADD CONSTRAINT "operator_telegram_links_tenant_id_channel_account_id_fkey" FOREIGN KEY ("tenant_id", "channel_account_id") REFERENCES "channel_accounts"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row level security (ADR 050), same four policies as every tenant table.
ALTER TABLE "operator_telegram_links" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_select ON "operator_telegram_links"
  FOR SELECT USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY tenant_isolation_insert ON "operator_telegram_links"
  FOR INSERT WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY tenant_isolation_update ON "operator_telegram_links"
  FOR UPDATE USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY tenant_isolation_delete ON "operator_telegram_links"
  FOR DELETE USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
