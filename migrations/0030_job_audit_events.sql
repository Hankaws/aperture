-- Durable, privacy-preserving lifecycle history for background agent jobs.
-- Identity ordering gives consumers a deterministic event sequence even when timestamps tie.
-- Event rows intentionally contain no prompts, source files, model output or secrets.
create table if not exists user_job_events (
  id bigint generated always as identity primary key,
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

create or replace function aperture_record_job_event()
returns trigger
language plpgsql
as $$
declare
  event_name text;
begin
  if tg_op = 'INSERT' then
    if new.status = 'queued' then
      event_name := 'queued';
    else
      return new;
    end if;
  elsif old.status is distinct from new.status then
    event_name := case
      when old.status = 'queued' and new.status = 'running' then 'started'
      when old.status = 'queued' and new.status = 'paused' then 'paused'
      when old.status = 'paused' and new.status = 'queued' then 'resumed'
      when old.status in ('failed', 'stopped') and new.status = 'queued' then 'retried'
      when old.status = 'running' and new.status = 'done' then 'completed'
      when new.status = 'failed' then 'failed'
      when new.status = 'stopped' then 'stopped'
      else null
    end;
  else
    return new;
  end if;

  if event_name is not null then
    insert into user_job_events (job_id, user_id, project_id, event)
    values (
      new.id,
      new.user_id,
      new.project_id,
      event_name
    );
  end if;

  return new;
end;
$$;

drop trigger if exists user_jobs_audit_event on user_jobs;
create trigger user_jobs_audit_event
after insert or update of status on user_jobs
for each row execute function aperture_record_job_event();
