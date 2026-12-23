-- Serialize charge-affecting requests for one authenticated owner across
-- server instances. Never expire a claim automatically: a timeout or process
-- crash may mean the payment provider accepted the request.
alter table user_settings
  add column billing_operation_id text,
  add column billing_operation_kind text,
  add column billing_operation_started_at timestamptz,
  add constraint billing_operation_complete check (
    (billing_operation_id is null and billing_operation_kind is null and billing_operation_started_at is null)
    or
    (billing_operation_id is not null and billing_operation_kind is not null
     and billing_operation_kind in ('checkout','change','delete')
     and billing_operation_started_at is not null)
  );

create function aperture_claim_billing_operation(owner_id text, operation_id text, operation_kind text)
returns boolean language plpgsql volatile as $$
declare claimed text;
begin
  if owner_id is null or owner_id='' or owner_id='dev-user' or owner_id like 'visitor:%'
     or operation_id is null or operation_id='' or operation_kind is null or operation_kind not in ('checkout','change','delete') then
    return false;
  end if;
  insert into user_settings(user_id,billing_operation_id,billing_operation_kind,billing_operation_started_at)
  select owner_id,operation_id,operation_kind,now()
  where exists (select 1 from "user" u where u."id"=owner_id)
  on conflict (user_id) do update set
    billing_operation_id=excluded.billing_operation_id,
    billing_operation_kind=excluded.billing_operation_kind,
    billing_operation_started_at=excluded.billing_operation_started_at
  where user_settings.billing_operation_id is null
  returning billing_operation_id into claimed;
  return claimed is not null;
end;
$$;

-- The HTTP deletion path must still hold the exact deletion claim when it
-- commits. Take the same exclusive owner lock as 0043 BEFORE touching rows.
create function aperture_purge_claimed_account(owner_id text, operation_id text)
returns table(job_id text) language plpgsql volatile security invoker as $$
begin
  if owner_id is null or operation_id is null then
    raise exception 'Account deletion claim is missing.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id,92517));
  if not exists (
    select 1 from user_settings s where s.user_id=owner_id
      and s.billing_operation_id=operation_id and s.billing_operation_kind='delete'
  ) then
    raise exception 'Account deletion claim has changed.';
  end if;
  return query select p.job_id from aperture_purge_account(owner_id) p;
end;
$$;
