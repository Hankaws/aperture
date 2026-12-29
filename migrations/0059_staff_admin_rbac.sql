-- Internal staff roles and the append-only admin audit log for the company
-- administration console (/admin, /api/admin/*).
--
-- staff_roles: one internal role per person on the team that runs Aperture.
-- This is separate from billing_org_members, which are customer team seats.
-- Owners can also be bootstrapped by the server secret
-- APERTURE_ADMIN_OWNER_EMAILS; those owners need no row here.
--
-- admin_audit_log: every role change, written in the same transaction as the
-- change. Append-only: a trigger refuses UPDATE, DELETE and TRUNCATE.
-- actor_user_id is deliberately NOT a foreign key, so deleting an account
-- neither touches nor is blocked by the audit trail (an ON DELETE SET NULL
-- would be an UPDATE, which the append-only trigger refuses). actor_email
-- keeps the trail readable after the account is gone.
--
-- Additive and upgrade-safe: the released version runs on this schema for a
-- while and neither reads nor writes the new tables. Account deletion removes
-- a deleted person's staff role through the foreign key on "user" (cascade),
-- and the account write fence refuses a late insert for a deleted account.
create table if not exists staff_roles (
  user_id text primary key references "user"("id") on delete cascade,
  role text not null check (role in ('owner', 'admin', 'support', 'billing', 'analyst')),
  granted_by text references "user"("id") on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

do $$
begin
  if not exists (
    select 1 from pg_trigger
     where tgname = 'account_owner_write_fence'
       and tgrelid = 'staff_roles'::regclass
  ) then
    create trigger account_owner_write_fence
      before insert or update on staff_roles
      for each row execute function aperture_guard_owner_write();
  end if;
end;
$$;

create table if not exists admin_audit_log (
  id bigserial primary key,
  actor_user_id text,
  actor_email text not null,
  actor_role text not null,
  action text not null,
  target_type text not null,
  target_id text,
  before_json jsonb,
  after_json jsonb,
  ip_hash text,
  created_at timestamptz not null default now()
);

create index if not exists admin_audit_log_created_at_idx
  on admin_audit_log (created_at desc, id desc);

create or replace function aperture_admin_audit_append_only()
returns trigger language plpgsql as $$
begin
  raise exception 'admin_audit_log is append-only.' using errcode = 'P0001';
end;
$$;

do $$
begin
  if not exists (
    select 1 from pg_trigger
     where tgname = 'admin_audit_log_append_only'
       and tgrelid = 'admin_audit_log'::regclass
  ) then
    create trigger admin_audit_log_append_only
      before update or delete on admin_audit_log
      for each row execute function aperture_admin_audit_append_only();
  end if;
  if not exists (
    select 1 from pg_trigger
     where tgname = 'admin_audit_log_no_truncate'
       and tgrelid = 'admin_audit_log'::regclass
  ) then
    create trigger admin_audit_log_no_truncate
      before truncate on admin_audit_log
      for each statement execute function aperture_admin_audit_append_only();
  end if;
end;
$$;
