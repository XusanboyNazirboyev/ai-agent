-- Owner 2026-12-02 (ADR 102): existing tour agencies move to travel@2, where
-- the bot reads the catalog, never states a price, collects the request
-- details and a contact, and hands over. Data only; no schema change.
UPDATE "tenants"
SET "pack_version" = '2'
WHERE "pack_key" = 'travel' AND "pack_version" = '1';
