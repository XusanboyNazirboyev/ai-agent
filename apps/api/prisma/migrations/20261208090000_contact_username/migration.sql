-- The customer's Telegram @username, so a manager can contact them.
-- Additive: one nullable column.
ALTER TABLE "contacts" ADD COLUMN "username" VARCHAR(64);
