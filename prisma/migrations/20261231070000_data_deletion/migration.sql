-- An owner can delete the business, and an owner or a customer can delete a conversation.
-- The policies limit both to the own tenant. What belongs to them goes with them (ON DELETE CASCADE).
GRANT DELETE ON "tenants", "conversations" TO app_user;
