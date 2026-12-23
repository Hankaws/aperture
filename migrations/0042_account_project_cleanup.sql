-- Account deletion must cover the project registry, its cascading children,
-- and the nullable (unassigned) user scopes. One invocation is transactional.
-- The caller is the existing authenticated account-deletion endpoint; this
-- function is SECURITY INVOKER, not a new public or privileged API.
create or replace function aperture_purge_account(owner_id text)
returns table(job_id text)
language plpgsql volatile security invoker as $$
declare
  owner_email text;
begin
  if owner_id is null or owner_id = '' or owner_id = 'dev-user' then
    raise exception 'This account cannot be deleted.';
  end if;
  select u."email" into owner_email from "user" u where u."id"=owner_id;

  -- Return active identifiers for best-effort cancellation on this server
  -- only. Other workers cannot persist results into deleted job rows.
  return query select j.id from user_jobs j
    where j.user_id=owner_id and j.status in ('queued','running','paused');

  -- Project-owned workspace files, policies, budgets, schedules, teams, notes,
  -- approvals, jobs, lifecycle events and notification reads cascade.
  delete from user_projects where user_id=owner_id;

  -- Jobs and events with null project scope, as well as other user-owned
  -- records, are not children of the project registry.
  delete from user_jobs where user_id=owner_id;
  delete from user_job_events where user_id=owner_id;
  delete from sandbox_execution_approvals where user_id=owner_id;
  delete from user_autonomy_policies where user_id=owner_id;
  delete from user_agents where user_id=owner_id;
  delete from agent_tokens where user_id=owner_id;
  delete from user_bot_chats where user_id=owner_id;
  delete from user_bot_memory where user_id=owner_id;
  delete from user_my_bot where user_id=owner_id;
  delete from user_bots where user_id=owner_id;
  delete from user_workspaces where user_id=owner_id;
  delete from user_settings where user_id=owner_id;

  -- Keep shared billing organizations, anonymous spending/abuse controls and
  -- aggregate site statistics. Exact per-owner counters are not shared.
  delete from rate_limit_counts
    where strpos(key, ':') > 0 and substr(key, strpos(key, ':') + 1)=owner_id;

  if owner_email is not null and owner_email <> '' then
    delete from "verification" where "identifier"=owner_email;
  end if;
  -- Better Auth's sessions/accounts already cascade from its identity row.
  delete from "user" where "id"=owner_id;
end;
$$;
