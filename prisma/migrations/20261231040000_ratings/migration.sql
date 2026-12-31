-- What the customer thinks of the chat.
ALTER TABLE "conversations"
    ADD COLUMN "rating" SMALLINT CHECK ("rating" BETWEEN 1 AND 5),
    ADD COLUMN "rating_comment" TEXT,
    ADD COLUMN "rated_at" TIMESTAMPTZ(3);
GRANT UPDATE ("rating", "rating_comment", "rated_at") ON "conversations" TO app_user;
