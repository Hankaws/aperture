-- What a server job has used: tokens, an estimate of their price, retries and time, for
-- each model it asked (src/lib/agent/figures.ts). Model names and numbers, so it is not
-- sealed. It counts on when another server goes on with the job, and when it is retried.
--
-- The released version runs on this schema for a while. It neither reads nor writes it.
alter table user_jobs add column figures jsonb;
