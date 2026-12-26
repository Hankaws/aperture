-- Phase 7.5: Team billing org seat management.
--
-- A billing org (0022) gets an optional display name, and each seat a person
-- holds is one billing_org_members row: the owner who created the org, admins,
-- and members. A person holds at most one seat (unique user_id). Membership is
-- kept in step with user_settings.billing_org_id, which the pooled Team sandbox
-- quota already reads.
--
-- Additive and upgrade-safe: the released version runs on this schema for a
-- while and neither reads nor writes the new table or column. Account deletion
-- removes a deleted person's seat through the foreign key on "user" (cascade),
-- and the account write fence refuses a late insert for a deleted account.
-- Shared billing_orgs rows stay, as before.
alter table billing_orgs
  add column if not exists name text;

create table if not exists billing_org_members (
  org_id text not null references billing_orgs(id) on delete cascade,
  user_id text not null references "user"("id") on delete cascade,
  role text not null,
  created_at timestamptz not null default now(),
  primary key (org_id, user_id),
  constraint billing_org_members_role check (role in ('owner', 'admin', 'member')),
  constraint billing_org_members_one_org unique (user_id)
);

create index if not exists billing_org_members_org_id_idx
  on billing_org_members (org_id);

do $$
begin
  if not exists (
    select 1 from pg_trigger
     where tgname = 'account_owner_write_fence'
       and tgrelid = 'billing_org_members'::regclass
  ) then
    create trigger account_owner_write_fence
      before insert or update on billing_org_members
      for each row execute function aperture_guard_owner_write();
  end if;
end;
$$;
