-- Read receipts are separate from the append-only event history.
-- Each event belongs to exactly one account. No message content is copied.
create table if not exists job_notification_reads (
  event_id bigint primary key references user_job_events(id) on delete cascade,
  read_at timestamptz not null default now()
);

create index if not exists user_job_events_terminal_idx
  on user_job_events (user_id, project_id, job_id, id desc)
  where event in ('completed','failed');
