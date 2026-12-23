-- Paused jobs remain queued work: they keep their account slot but are not
-- claimed by the runner until explicitly resumed.
drop index if exists user_jobs_live_slot_idx;

create unique index user_jobs_live_slot_idx
  on user_jobs (user_id, slot)
  where status in ('queued', 'running', 'paused');
