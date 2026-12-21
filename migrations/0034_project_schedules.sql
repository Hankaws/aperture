create table if not exists project_schedules (
  id text primary key,
  user_id text not null,
  project_id text not null,
  instruction text not null,
  every_minutes integer not null check (every_minutes between 15 and 525600),
  next_run timestamptz not null,
  enabled boolean not null default true,
  checked_at timestamptz,
  last_run timestamptz,
  foreign key (user_id,project_id) references user_projects(user_id,id) on delete cascade
);
create index if not exists project_schedules_due on project_schedules(checked_at nulls first,next_run) where enabled;
create index if not exists project_schedules_owner on project_schedules(user_id,project_id);
-- Retain the origin after deletion so an orphaned job never becomes a manual job.
alter table user_jobs add column if not exists schedule_id text;
alter table user_jobs add column if not exists job_claimed_at timestamptz;
create index if not exists user_jobs_schedule on user_jobs(schedule_id) where schedule_id is not null;

create or replace function schedule_allowed(owner_id text,pid text,sid text)
returns boolean language sql stable as $$
  select exists (
    select 1 from project_schedules s
    left join project_autonomy_policies pp on pp.user_id=s.user_id and pp.project_id=s.project_id
    left join user_autonomy_policies up on up.user_id=s.user_id
    left join project_execution_policies ep on ep.user_id=s.user_id and ep.project_id=s.project_id
    where s.id=sid and s.user_id=owner_id and s.project_id=pid and s.enabled
      and coalesce(pp.mode,up.mode,'supervised')='autonomous'
      and coalesce(ep.allow_background_jobs,true)
  )
$$;
