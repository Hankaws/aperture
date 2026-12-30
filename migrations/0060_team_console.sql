-- The console of a company's own team (/team): one more role and a log of every change.
--
-- billing_org_members.role gains 'viewer': sees who is in the team and the log, changes nothing.
-- These are the customer's people, apart from the staff of the site itself.
--
-- billing_org_events: one row for each change to a team, written in the same transaction as the
-- change. Rows are only ever added. Two things may still happen to one:
--   - When a person's account is deleted, their id and email go from every row (the foreign keys
--     set the id to null, and the trigger clears the email with it).
--   - When nobody is left in the team, its log goes with the last person.
--
-- Additive and upgrade-safe: the released version runs on this schema for a while. It writes no
-- log, takes a viewer for somebody without a team, and gives a viewer nothing to change.
alter table billing_org_members drop constraint if exists billing_org_members_role;
alter table billing_org_members add constraint billing_org_members_role
  check (role in ('owner', 'admin', 'viewer', 'member'));

create table if not exists billing_org_events (
  id bigserial primary key,
  org_id text not null references billing_orgs(id) on delete cascade,
  action text not null,
  actor_id text references "user"("id") on delete set null,
  actor_email text,
  subject_id text references "user"("id") on delete set null,
  subject_email text,
  before_value text,
  after_value text,
  created_at timestamptz not null default now(),
  constraint billing_org_events_action check (action in (
    'created', 'renamed', 'added', 'removed', 'left', 'account_deleted', 'role', 'seats', 'seats_paid'
  ))
);

create index if not exists billing_org_events_org_idx on billing_org_events (org_id, id desc);
-- For the two foreign keys, when an account is deleted.
create index if not exists billing_org_events_actor_idx on billing_org_events (actor_id);
create index if not exists billing_org_events_subject_idx on billing_org_events (subject_id);

create or replace function aperture_guard_team_event()
returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if not exists (select 1 from billing_orgs where id = old.org_id)
       or not exists (select 1 from billing_org_members where org_id = old.org_id) then
      return old;
    end if;
    raise exception 'The log of a team is only ever added to.' using errcode = 'P0001';
  end if;
  if (new.id, new.org_id, new.action, new.before_value, new.after_value, new.created_at)
       is distinct from
     (old.id, old.org_id, old.action, old.before_value, old.after_value, old.created_at)
     or new.actor_email is distinct from old.actor_email
     or new.subject_email is distinct from old.subject_email
     or (new.actor_id is distinct from old.actor_id and new.actor_id is not null)
     or (new.subject_id is distinct from old.subject_id and new.subject_id is not null)
     or exists (
       select 1 from "user"
        where (new.actor_id is null and "id" = old.actor_id)
           or (new.subject_id is null and "id" = old.subject_id)
     ) then
    raise exception 'The log of a team is only ever added to.' using errcode = 'P0001';
  end if;
  if new.actor_id is null then new.actor_email := null; end if;
  if new.subject_id is null then new.subject_email := null; end if;
  return new;
end;
$$;

-- A deleted account leaves the team by a foreign key, which no code of the site sees.
create or replace function aperture_note_team_departure()
returns trigger language plpgsql as $$
begin
  if exists (select 1 from "user" where "id" = old.user_id)
     or not exists (select 1 from billing_orgs where id = old.org_id) then
    return null;
  end if;
  if exists (select 1 from billing_org_members where org_id = old.org_id) then
    insert into billing_org_events (org_id, action, before_value)
      values (old.org_id, 'account_deleted', old.role);
  else
    delete from billing_org_events where org_id = old.org_id;
  end if;
  return null;
end;
$$;

do $$
begin
  if not exists (
    select 1 from pg_trigger
     where tgname = 'billing_org_events_only_added'
       and tgrelid = 'billing_org_events'::regclass
  ) then
    create trigger billing_org_events_only_added
      before update or delete on billing_org_events
      for each row execute function aperture_guard_team_event();
  end if;
  if not exists (
    select 1 from pg_trigger
     where tgname = 'billing_org_members_departure'
       and tgrelid = 'billing_org_members'::regclass
  ) then
    create trigger billing_org_members_departure
      after delete on billing_org_members
      for each row execute function aperture_note_team_departure();
  end if;
end;
$$;
