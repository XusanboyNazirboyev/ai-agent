-- ADR 117: a question the knowledge search could not answer is listed as a gap
-- even when the bot went on asking a detail. Additive; old rows stay false.
ALTER TABLE "agent_turns" ADD COLUMN "knowledge_missed" BOOLEAN NOT NULL DEFAULT false;
