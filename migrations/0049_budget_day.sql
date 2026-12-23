-- A call that waited for the budget lock across midnight UTC kept the day it
-- started on. It then cleared the new day's usage and moved the date back, so
-- the next call cleared it again and a spent budget could be spent once more.
-- Read the clock after the lock, and never move the day backwards.
create or replace function reserve_project_call(owner_id text, pid text, tokens bigint, cents integer)
returns date language plpgsql volatile as $$
declare
  b project_budgets%rowtype;
  today date;
begin
  if tokens <= 0 or cents < 0 then raise exception 'Invalid reservation'; end if;
  insert into project_budgets(user_id, project_id)
    select user_id, id from user_projects where user_id = owner_id and id = pid
    on conflict do nothing;
  select * into strict b from project_budgets where user_id = owner_id and project_id = pid for update;
  today := greatest((clock_timestamp() at time zone 'UTC')::date, b.usage_day);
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

-- The same wait let a queued job start against the new day's spent budget.
create or replace function project_job_slot(owner_id text, pid text)
returns boolean language plpgsql volatile as $$
declare limits project_budgets%rowtype;
begin
  if pid is null then return true; end if;
  select * into limits from project_budgets
    where user_id = owner_id and project_id = pid for update;
  if limits.usage_day >= (clock_timestamp() at time zone 'UTC')::date
    and (limits.used_tokens >= limits.daily_tokens or limits.used_cents >= limits.daily_cents)
    then return false; end if;
  if limits.parallel_jobs is null then return true; end if;
  return (select count(*) from user_jobs
    where user_id = owner_id and project_id = pid and status = 'running') < limits.parallel_jobs;
end;
$$;
