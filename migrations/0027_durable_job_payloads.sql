-- Store the sanitized agent input with each queued job so a new server instance
-- can resume jobs that never began before the previous instance stopped.
-- Payloads contain repository code and conversation context, so encrypt at rest.
alter table user_jobs add column if not exists payload text;
