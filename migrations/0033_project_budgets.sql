create table if not exists project_budgets (
  user_id text not null,
  project_id text not null,
  daily_tokens integer check (daily_tokens > 0),
  daily_cents integer check (daily_cents > 0),
  seconds integer check (seconds between 21 and 240),
  parallel_jobs integer check (parallel_jobs > 0),
  usage_day date not null default (now() at time zone 'UTC')::date,
  used_tokens bigint not null default 0 check (used_tokens >= 0),
  used_cents bigint not null default 0 check (used_cents >= 0),
  primary key (user_id, project_id),
  foreign key (user_id, project_id) references user_projects(user_id, id) on delete cascade
);

-- Called inside the queued -> running UPDATE. Serialize claims until commit.
-- A volatile function gets a fresh snapshot for the count after waiting.
create or replace function project_job_slot(owner_id text, pid text)
returns boolean language plpgsql volatile as $$
declare limits project_budgets%rowtype;
begin
  if pid is null then return true; end if;
  select * into limits from project_budgets
    where user_id = owner_id and project_id = pid for update;
  if limits.usage_day = (statement_timestamp() at time zone 'UTC')::date
    and (limits.used_tokens >= limits.daily_tokens or limits.used_cents >= limits.daily_cents)
    then return false; end if;
  if limits.parallel_jobs is null then return true; end if;
  return (select count(*) from user_jobs
    where user_id = owner_id and project_id = pid and status = 'running') < limits.parallel_jobs;
end;
$$;

-- Reserve before dispatch. A crashed request keeps its reservation until UTC midnight.
create or replace function reserve_project_call(owner_id text, pid text, tokens bigint, cents integer)
returns date language plpgsql volatile as $$
declare
  b project_budgets%rowtype;
  today date := (statement_timestamp() at time zone 'UTC')::date;
begin
  if tokens <= 0 or cents < 0 then raise exception 'Invalid reservation'; end if;
  insert into project_budgets(user_id, project_id)
    select user_id, id from user_projects where user_id = owner_id and id = pid
    on conflict do nothing;
  select * into strict b from project_budgets where user_id = owner_id and project_id = pid for update;
  if b.usage_day <> today then
    b.used_tokens := 0;
    b.used_cents := 0;
  end if;
  if cents is null and b.daily_cents is not null then
    raise exception 'Custom models have no price estimate. Select a priced model for this budget.';
  end if;
  cents := coalesce(cents, 0);
  if b.used_tokens + tokens > b.daily_tokens or b.used_cents + cents > b.daily_cents then
    return null;
  end if;
  update project_budgets set usage_day = today, used_tokens = b.used_tokens + tokens,
    used_cents = b.used_cents + cents where user_id = owner_id and project_id = pid;
  return today;
end;
$$;
