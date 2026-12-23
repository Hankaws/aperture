-- Permanently reserve only a one-way digest of a deleted account ID. No email,
-- raw ID, content, timestamp, or credential is retained in this ledger.
-- Legacy IDs and anonymous preview owners remain usable until explicitly purged.
create table account_deletion_fences (
  owner_hash bytea primary key check (octet_length(owner_hash) = 32)
);

create function aperture_owner_hash(owner_id text)
returns bytea language sql immutable strict as $$
  select sha256(convert_to(owner_id, 'UTF8'));
$$;

-- A shared transaction lock protects every writer until commit. Deletion takes
-- the matching exclusive lock before touching owned rows. Use try-lock here:
-- UPDATE already holds a row lock, so waiting for a deleting transaction could
-- deadlock its DELETE. PostgreSQL aborts the write instead; callers may retry.
-- All app DB calls use READ COMMITTED, needed for a fresh fence read after lock.
create function aperture_assert_owner_writable(owner_id text)
returns void language plpgsql volatile as $$
begin
  if owner_id is null then return; end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Owner writes require read committed isolation.' using errcode='25000';
  end if;
  if not pg_try_advisory_xact_lock_shared(hashtextextended(owner_id, 92517)) then
    raise exception 'Account deletion in progress.' using errcode='PFD02';
  end if;
  if exists (select 1 from account_deletion_fences
             where owner_hash=aperture_owner_hash(owner_id)) then
    raise exception 'Account has been deleted.' using errcode='PFD01';
  end if;
end;
$$;

create function aperture_guard_owner_write()
returns trigger language plpgsql as $$
begin
  if tg_op='UPDATE' and old.user_id is distinct from new.user_id then
    perform aperture_assert_owner_writable(old.user_id);
  end if;
  perform aperture_assert_owner_writable(new.user_id);
  return new;
end;
$$;

-- Explicit list reviewed against the application schema. A regression test
-- detects a new user_id table without this trigger.
do $$
declare table_name text;
begin
  foreach table_name in array array[
    'user_settings','user_agents','user_jobs','user_workspaces','agent_tokens',
    'user_bots','user_bot_chats','user_bot_memory','user_my_bot',
    'sandbox_execution_approvals','user_autonomy_policies','user_projects',
    'project_workspaces','project_autonomy_policies','user_job_events',
    'project_execution_policies','project_execution_policy_events',
    'project_budgets','project_schedules','project_agent_teams','project_agent_memory'
  ] loop
    execute format('create trigger account_owner_write_fence before insert or update on %I for each row execute function aperture_guard_owner_write()',table_name);
  end loop;
end;
$$;

-- Receipt writes are already constrained by the event FK. Better Auth session
-- and linked-account writes are constrained by the identity FK. Prevent a
-- deleted identity ID from being reissued as well; fresh signups use a new ID.
create function aperture_guard_identity_write()
returns trigger language plpgsql as $$
begin
  if tg_op='UPDATE' and old."id" is distinct from new."id" then
    perform aperture_assert_owner_writable(old."id");
  end if;
  perform aperture_assert_owner_writable(new."id");
  return new;
end;
$$;
create trigger account_identity_write_fence before insert or update on "user"
  for each row execute function aperture_guard_identity_write();

-- Rate-limit keys use namespace:owner (including the visitor: prefix).
-- Global/other-owner keys are never removed just because one account is deleted.
create function aperture_guard_rate_write()
returns trigger language plpgsql as $$
begin
  if tg_op='UPDATE' and old.key is distinct from new.key and strpos(old.key, ':')>0 then
    perform aperture_assert_owner_writable(substr(old.key,strpos(old.key, ':')+1));
  end if;
  if strpos(new.key, ':')>0 then
    perform aperture_assert_owner_writable(substr(new.key,strpos(new.key, ':')+1));
  end if;
  return new;
end;
$$;
create trigger account_rate_write_fence before insert or update on rate_limit_counts
  for each row execute function aperture_guard_rate_write();

-- Replace the entry point; keep the original row purge and return contract.
-- Any failure rolls back the fence and deletion together.
create or replace function aperture_purge_account(owner_id text)
returns table(job_id text)
language plpgsql volatile security invoker as $$
declare
  owner_email text;
begin
  if owner_id is null or owner_id = '' or owner_id = 'dev-user' or owner_id like 'visitor:%' then
    raise exception 'This account cannot be deleted.';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Account deletion requires read committed isolation.' using errcode='25000';
  end if;
  -- Wait for writes which got the shared lock before deletion, then delete
  -- everything they committed. New writes fail fast rather than deadlocking.
  perform pg_advisory_xact_lock(hashtextextended(owner_id, 92517));
  insert into account_deletion_fences(owner_hash)
    values (aperture_owner_hash(owner_id)) on conflict do nothing;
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

-- Used by the authenticated-session resolver to reject cached sessions even
-- when Better Auth's own cookie cache still contains a now-deleted identity.
create function aperture_account_deleted(owner_id text)
returns boolean language sql stable strict as $$
  select exists(select 1 from account_deletion_fences
                where owner_hash=aperture_owner_hash(owner_id));
$$;
