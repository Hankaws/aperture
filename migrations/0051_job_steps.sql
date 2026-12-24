-- A server job can be continued by another server. Each finished step (a model
-- reply, a script run, a page or tool read) is saved, sealed like the rest of the
-- job, and played back instead of being paid for again.
--
-- The released version runs on this schema for a while. It writes none of these
-- columns, so a job it claimed has no job_seen_at from after its claim and keeps
-- the older 15-minute rule.
alter table user_jobs
  add column job_seen_at timestamptz,
  add column recoveries int not null default 0 check (recoveries >= 0),
  add column ran_seconds int not null default 0 check (ran_seconds >= 0),
  add column run_counted boolean not null default false;

create table user_job_steps (
  job_id text not null references user_jobs(id) on delete cascade,
  step text not null,
  result text not null,
  saved_at timestamptz not null default now(),
  primary key (job_id, step)
);

-- For the sweep that looks for jobs whose server is gone, across accounts.
create index user_jobs_running_seen_idx on user_jobs (job_seen_at) where status = 'running';

-- Steps are for finishing a job. One that is done or stopped has no use for them;
-- a failed one keeps them for Retry, until the job itself is pruned.
create function aperture_drop_job_steps()
returns trigger language plpgsql as $$
begin
  delete from user_job_steps where job_id = new.id;
  return null;
end;
$$;
create trigger user_jobs_drop_steps after update of status on user_jobs
  for each row when (new.status in ('done','stopped') and old.status is distinct from new.status)
  execute function aperture_drop_job_steps();

-- As in 0041, with one more transition: running to queued is a job handed to
-- another server.
create or replace function aperture_record_job_event()
returns trigger language plpgsql as $$
declare
  event_name text;
  prior_status text;
begin
  if tg_op = 'INSERT' then
    event_name := case new.status
      when 'queued' then 'queued'
      when 'running' then 'started'
      when 'paused' then 'paused'
      when 'done' then 'completed'
      when 'failed' then 'failed'
      when 'stopped' then 'stopped'
      else null
    end;
  elsif old.status is distinct from new.status then
    prior_status := case when old.status in
      ('queued','running','paused','done','failed','stopped') then old.status end;
    event_name := case
      when old.status = 'queued' and new.status = 'running' then 'started'
      when old.status = 'queued' and new.status = 'paused' then 'paused'
      when old.status in ('paused','running') and new.status = 'queued' then 'resumed'
      when old.status in ('failed','stopped') and new.status = 'queued' then 'retried'
      when old.status = 'running' and new.status = 'done' then 'completed'
      when new.status = 'failed' then 'failed'
      when new.status = 'stopped' then 'stopped'
      else null
    end;
  else
    return new;
  end if;

  if event_name is not null then
    insert into user_job_events(job_id,user_id,project_id,event,from_status,to_status)
    values (new.id,new.user_id,new.project_id,event_name,prior_status,new.status);
  end if;
  return new;
end;
$$;
