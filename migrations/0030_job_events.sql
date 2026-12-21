-- Record every background-job lifecycle transition in an immutable, project-scoped event stream.
-- Keep event rows independent of user_jobs retention so job summaries can be pruned
-- without erasing the operational history. Do not copy prompts, payloads, results or errors.

create table if not exists user_job_events (
  id text primary key,
  job_id text not null,
  user_id text not null,
  project_id text,
  event_type text not null check (
    event_type in ('queued', 'started', 'paused', 'resumed', 'retried', 'completed', 'failed', 'stopped')
  ),
  from_status text,
  to_status text not null check (
    to_status in ('queued', 'running', 'paused', 'done', 'failed', 'stopped')
  ),
  occurred_at timestamptz not null default now(),
  foreign key (user_id, project_id)
    references user_projects (user_id, id) on delete cascade
);

create index if not exists user_job_events_project_time_idx
  on user_job_events (user_id, project_id, occurred_at desc);

create index if not exists user_job_events_job_time_idx
  on user_job_events (user_id, job_id, occurred_at asc);

create or replace function append_user_job_event()
returns trigger
language plpgsql
as $$
declare
  recorded_event text;
  previous_status text;
begin
  if tg_op = 'INSERT' then
    previous_status := null;
    recorded_event := case new.status
      when 'queued' then 'queued'
      when 'running' then 'started'
      when 'paused' then 'paused'
      when 'done' then 'completed'
      when 'failed' then 'failed'
      when 'stopped' then 'stopped'
      else null
    end;
  else
    if old.status is not distinct from new.status then
      return new;
    end if;
    previous_status := old.status;
    recorded_event := case
      when new.status = 'running' then 'started'
      when new.status = 'paused' then 'paused'
      when new.status = 'queued' and old.status = 'paused' then 'resumed'
      when new.status = 'queued' and old.status in ('failed', 'stopped') then 'retried'
      when new.status = 'queued' then 'queued'
      when new.status = 'done' then 'completed'
      when new.status = 'failed' then 'failed'
      when new.status = 'stopped' then 'stopped'
      else null
    end;
  end if;

  if recorded_event is not null then
    insert into user_job_events (
      id, job_id, user_id, project_id, event_type, from_status, to_status
    ) values (
      'evt_' || gen_random_uuid()::text,
      new.id,
      new.user_id,
      new.project_id,
      recorded_event,
      previous_status,
      new.status
    );
  end if;

  return new;
end;
$$;

drop trigger if exists user_jobs_append_event on user_jobs;
create trigger user_jobs_append_event
after insert or update of status on user_jobs
for each row execute function append_user_job_event();
