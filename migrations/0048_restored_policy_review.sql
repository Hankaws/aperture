-- Autonomy, permissions and budgets come back from a snapshot as they were, so
-- one an owner tightened since then is loose again. After a recovery (0047) each
-- project that existed before it is held until its owner has looked at them.
-- The saved settings are not changed. No cutoff means nothing is held.
alter table user_projects add column policies_confirmed_at timestamptz;

create function aperture_policy_cutoff(operator_floor timestamptz)
returns timestamptz language sql stable as $$
  select greatest(operator_floor, (select not_before from credential_recovery where singleton));
$$;

-- A project that cannot be found counts as held.
create function aperture_project_held(owner_id text, pid text, operator_floor timestamptz)
returns boolean language sql stable as $$
  select aperture_policy_cutoff(operator_floor) is not null and not exists (
    select 1 from user_projects p where p.user_id = owner_id and p.id = pid
      and greatest(p.created_at, p.policies_confirmed_at) >= aperture_policy_cutoff(operator_floor)
  );
$$;

-- The account default is separate: projects made after a recovery inherit it.
-- Saving it again confirms it. A person who signed up later has nothing to confirm.
create function aperture_account_policy_held(owner_id text, operator_floor timestamptz)
returns boolean language sql stable as $$
  select aperture_policy_cutoff(operator_floor) is not null
    and not exists (select 1 from user_autonomy_policies u where u.user_id = owner_id
      and u.updated_at >= aperture_policy_cutoff(operator_floor))
    and not exists (select 1 from "user" u where u."id" = owner_id
      and u."createdAt" >= aperture_policy_cutoff(operator_floor));
$$;

-- The mode that applies now, as opposed to the one saved. A null project is work
-- that belongs to no project.
create function aperture_autonomy_mode(owner_id text, pid text, operator_floor timestamptz)
returns text language sql stable as $$
  select case
    when pid is not null and aperture_project_held(owner_id, pid, operator_floor) then 'manual'
    else coalesce(
      (select mode from project_autonomy_policies where user_id = owner_id and project_id = pid),
      case when aperture_account_policy_held(owner_id, operator_floor) then 'manual' end,
      (select mode from user_autonomy_policies where user_id = owner_id),
      'supervised')
  end;
$$;

create function schedule_allowed(owner_id text, pid text, sid text, operator_floor timestamptz)
returns boolean language sql stable as $$
  select exists (
    select 1 from project_schedules s
    left join project_execution_policies ep on ep.user_id = s.user_id and ep.project_id = s.project_id
    where s.id = sid and s.user_id = owner_id and s.project_id = pid and s.enabled
      and aperture_autonomy_mode(owner_id, pid, operator_floor) = 'autonomous'
      and coalesce(ep.allow_background_jobs, true)
  );
$$;

-- Still called by the previous version while a deployment rolls over.
create or replace function schedule_allowed(owner_id text, pid text, sid text)
returns boolean language sql stable as $$
  select schedule_allowed(owner_id, pid, sid, null::timestamptz);
$$;
