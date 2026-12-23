-- Reconcile the independent job-events proposal without replacing 0030.
-- Keep bigint identity ordering and the event/read-receipt contract.
alter table user_job_events
  add column from_status text check (
    from_status in ('queued','running','paused','done','failed','stopped')
  ),
  add column to_status text;

-- The destination follows directly from the existing event type. Do not guess
-- the previous status for historical events that did not record it.
update user_job_events set to_status = case event
  when 'queued' then 'queued'
  when 'started' then 'running'
  when 'paused' then 'paused'
  when 'resumed' then 'queued'
  when 'retried' then 'queued'
  when 'completed' then 'done'
  when 'failed' then 'failed'
  when 'stopped' then 'stopped'
end;
alter table user_job_events
  alter column to_status set not null,
  add constraint user_job_events_to_status_check check (
    to_status in ('queued','running','paused','done','failed','stopped')
  );

-- Prior candidates could retain audit metadata after an explicit project
-- deletion. Remove only non-null scopes that no longer have their owner/project;
-- read receipts cascade. Ordinary finished-job pruning still retains events.
delete from user_job_events e
where e.project_id is not null and not exists (
  select 1 from user_projects p where p.id=e.project_id and p.user_id=e.user_id
);
alter table user_job_events
  add constraint user_job_events_project_owner_fk
  foreign key (user_id,project_id) references user_projects(user_id,id) on delete cascade;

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
    -- Retain the canonical runtime transition mapping. A legacy unknown
    -- status is not invented or allowed to break a legitimate failure/stop.
    prior_status := case when old.status in
      ('queued','running','paused','done','failed','stopped') then old.status end;
    event_name := case
      when old.status = 'queued' and new.status = 'running' then 'started'
      when old.status = 'queued' and new.status = 'paused' then 'paused'
      when old.status = 'paused' and new.status = 'queued' then 'resumed'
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
