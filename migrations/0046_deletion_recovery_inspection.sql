-- Restricted, digest-only operator inspection. These functions are for the
-- primary's public application schema. They never return raw identities,
-- claim IDs, content, tokens or payment data. No PUBLIC execute privilege.
create function aperture_deletion_recovery_binding()
returns table(ledger_id text, head text)
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  return query select b.ledger_id::text,b.high_water::text
    from public.account_deletion_journal_binding b where b.singleton;
end;
$$;

create function aperture_deletion_recovery_inventory()
returns table(
  hash text, fenced boolean, has_owned_data boolean, delete_claim boolean,
  claim_age_seconds text, active_work boolean
)
language plpgsql stable security definer set search_path=pg_catalog as $$
declare
  scope_sql text := 'select "id" as owner from public."user" union all select substr(key,strpos(key,'':'')+1) as owner from public.rate_limit_counts where strpos(key,'':'')>0';
  tab record;
begin
  -- Include every current ownership-bearing base table, even orphaned
  -- application rows whose identity or settings row is absent. Restrict to
  -- the public schema and quote identifiers; never interpolate owner input.
  for tab in
    select c.table_name from information_schema.columns c
    join information_schema.tables t
      on t.table_schema=c.table_schema and t.table_name=c.table_name
    where c.table_schema='public' and c.column_name='user_id' and t.table_type='BASE TABLE'
    order by c.table_name
  loop
    scope_sql := scope_sql || format(' union all select user_id::text as owner from public.%I',tab.table_name);
  end loop;
  return query execute format($query$
    with claims as (
      select public.aperture_owner_hash(s.user_id) as digest,
        greatest(0,floor(extract(epoch from (statement_timestamp()-s.billing_operation_started_at))))::bigint::text as age
      from public.user_settings s where s.billing_operation_kind='delete'
    ), candidates as (
      select f.owner_hash as digest from public.account_deletion_fences f
      union select c.digest from claims c
    ), owners as (
      select distinct public.aperture_owner_hash(o.owner) as digest
      from (%s) o where o.owner is not null
    ), work as (
      select public.aperture_owner_hash(j.user_id) as digest from public.user_jobs j
        where j.status in ('queued','running','paused')
      union select public.aperture_owner_hash(s.user_id) from public.project_schedules s
        where s.enabled
    )
    select encode(c.digest,'hex'),f.owner_hash is not null,o.digest is not null,
      cl.digest is not null,cl.age,w.digest is not null
    from candidates c
    left join public.account_deletion_fences f on f.owner_hash=c.digest
    left join owners o on o.digest=c.digest
    left join claims cl on cl.digest=c.digest
    left join work w on w.digest=c.digest
    order by c.digest
  $query$, scope_sql);
end;
$$;

-- Exact claim inspection is a separate capability. Only a holder of the
-- operator role and known claim/owner can confirm the pending authorization.
-- The completion procedure rechecks the fence and exact claim under the lock.
create function aperture_deletion_recovery_claim(owner_id text, operation_id text)
returns table(hash text, fenced boolean, exact_claim boolean, has_identity boolean, active_work boolean)
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  if owner_id is null or owner_id='' or owner_id='dev-user' or owner_id like 'visitor:%'
    or operation_id is null or operation_id='' then
    raise exception 'Invalid deletion recovery target.';
  end if;
  return query select encode(public.aperture_owner_hash(owner_id),'hex'),
    exists(select 1 from public.account_deletion_fences f where f.owner_hash=public.aperture_owner_hash(owner_id)),
    exists(select 1 from public.user_settings s where s.user_id=owner_id
      and s.billing_operation_id=operation_id and s.billing_operation_kind='delete'),
    exists(select 1 from public."user" u where u."id"=owner_id),
    exists(select 1 from public.user_jobs j where j.user_id=owner_id and j.status in ('queued','running','paused'))
      or exists(select 1 from public.project_schedules s where s.user_id=owner_id and s.enabled);
end;
$$;

revoke all on function aperture_deletion_recovery_binding() from public;
revoke all on function aperture_deletion_recovery_inventory() from public;
revoke all on function aperture_deletion_recovery_claim(text,text) from public;
