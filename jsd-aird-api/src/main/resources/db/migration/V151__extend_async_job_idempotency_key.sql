-- PDF translation retry keys include the model revision and the previous job UUID.
ALTER TABLE ops.async_job ALTER COLUMN idempotency_key TYPE varchar(200);
