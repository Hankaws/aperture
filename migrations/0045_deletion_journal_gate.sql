-- Bind a production primary to an operator-provisioned, independently retained
-- deletion journal. No external service or credential is created by migration.
-- The binding must be initialized only after all historical fences are verified
-- against that journal. The high-water mark rejects a regressed journal.
create table account_deletion_journal_binding (
  singleton boolean primary key default true check (singleton),
  ledger_id uuid not null,
  high_water bigint not null check (high_water >= 0)
);

-- After the exact deletion claim's billing work is settled, fence the owner
-- and stop its active job claims before any request to the independent store.
-- This is an irreversible authorization. If journal/purge fails, the account
-- and its billing claim stay fenced for operator reconciliation. No row has
-- yet been purged, and an unsuccessful deletion is never reported successful.
create function aperture_prepare_claimed_account_deletion(owner_id text, operation_id text)
returns table(job_id text) language plpgsql volatile security invoker as $$
begin
  if owner_id is null or owner_id='' or owner_id='dev-user' or owner_id like 'visitor:%'
     or operation_id is null or operation_id='' then
    raise exception 'Account deletion claim is missing or invalid.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id,92517));
  if not exists (
    select 1 from user_settings s where s.user_id=owner_id
      and s.billing_operation_id=operation_id and s.billing_operation_kind='delete'
  ) then
    raise exception 'Account deletion claim has changed.';
  end if;
  -- Same exact pending authorization may be reconciled idempotently.
  if aperture_account_deleted(owner_id) then return; end if;
  return query update user_jobs j set status='stopped',finished_at=now()
    where j.user_id=owner_id and j.status in ('queued','running','paused') returning j.id;
  update project_schedules s set enabled=false where s.user_id=owner_id and s.enabled;
  insert into account_deletion_fences(owner_hash) values (aperture_owner_hash(owner_id));
end;
$$;

-- No old application instance can silently bypass the new journal gate.
-- aperture_purge_account remains the low-level operator/recovery primitive,
-- not a replacement for the authenticated billing + journal protocol.
create or replace function aperture_purge_claimed_account(owner_id text, operation_id text)
returns table(job_id text) language plpgsql volatile security invoker as $$
begin
  raise exception 'Independent deletion journal authorization is required.';
end;
$$;

-- Application has already received the independent append acknowledgement.
-- Verify the exact pending local claim and monotonic bound journal checkpoint;
-- the receipt is from trusted server code, not user input. Legacy preview uses
-- an explicit sentinel only when no remote journal binding exists.
create function aperture_complete_journaled_account_deletion(
  owner_id text, operation_id text, journal_id text, journal_sequence bigint, journal_head bigint
)
returns table(job_id text) language plpgsql volatile security invoker as $$
begin
  if owner_id is null or operation_id is null or journal_id is null
     or journal_sequence is null or journal_head is null then
    raise exception 'Account deletion authorization or journal receipt is missing.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id,92517));
  if not aperture_account_deleted(owner_id) or not exists (
    select 1 from user_settings s where s.user_id=owner_id
      and s.billing_operation_id=operation_id and s.billing_operation_kind='delete'
  ) then
    raise exception 'Account deletion authorization or claim has changed.';
  end if;
  if journal_id='local-preview' then
    if journal_sequence<>0 or journal_head<>0 or exists(select 1 from account_deletion_journal_binding) then
      raise exception 'Invalid local deletion receipt.';
    end if;
  else
    if journal_sequence<=0 or journal_head<journal_sequence then
      raise exception 'Invalid independent deletion receipt.';
    end if;
    update account_deletion_journal_binding b set high_water=journal_head
      where b.singleton and b.ledger_id=journal_id::uuid and b.high_water<=journal_head;
    if not found then
      raise exception 'Deletion journal binding or checkpoint has changed.';
    end if;
  end if;
  return query select p.job_id from aperture_purge_account(owner_id) p;
end;
$$;
