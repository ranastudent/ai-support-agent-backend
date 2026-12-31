-- An answer that the owner wrote. The filename is the question.
ALTER TYPE "document_type" ADD VALUE 'answer';

-- Set on the reply of the agent when the owner has taught the answer or does not want to.
ALTER TABLE "messages" ADD COLUMN "reviewed_at" TIMESTAMPTZ(3);
GRANT UPDATE ("reviewed_at") ON "messages" TO app_user;
