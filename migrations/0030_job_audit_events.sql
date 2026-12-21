-- Durable, privacy-preserving lifecycle history for background agent jobs.
-- Event rows intentionally contain no prompts, source files, model output or secrets.
create table if not exists user_job_events (
  id text primary key,
  job_id text not null,
  user_id text not null,
  project_id text,
  event text not null check (
    event in ('queued', 'started', 'paused', 'resumed', 'retried', 'completed', 'failed', 'stopped')
  ),
  created_at timestamptz not null default now()
);

create index if not exists user_job_events_project_created_idx
  on user_job_events (user_id, project_id, created_at desc);

create index if not exists user_job_events_job_created_idx
  on user_job_events (job_id, created_at asc);
