-- A CSV file can correct orders that already exist. Their number stays, because it is how the
-- file finds them.
GRANT UPDATE ("customer_name", "email", "phone", "address", "items", "total_taka", "delivery_taka")
    ON "orders" TO app_user;
