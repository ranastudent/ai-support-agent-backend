-- A person of the business can write in a chat.
ALTER TYPE "message_role" ADD VALUE 'team';

-- The agent is quiet until then, because a person answers.
ALTER TABLE "conversations" ADD COLUMN "agent_paused_until" TIMESTAMPTZ(3);
GRANT UPDATE ("agent_paused_until") ON "conversations" TO app_user;
