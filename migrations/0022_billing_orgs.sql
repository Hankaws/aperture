-- Team sandbox runs are pooled: 200 per seat, shared by the billing org.
--
-- A Team subscription will own a billing_orgs row, with seats set at checkout,
-- and each member's user_settings.billing_org_id pointing at it. Until checkout
-- and invitations exist, a Team account without an org is one seat (200 runs)
-- counted on its own user_settings row.
create table if not exists billing_orgs (
  id text primary key,
  seats integer not null default 1,
  sandbox_runs_used integer not null default 0,
  sandbox_run_period text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint billing_orgs_seats_positive check (seats >= 1)
);

alter table user_settings
  add column if not exists billing_org_id text references billing_orgs(id);

create index if not exists user_settings_billing_org_id_idx
  on user_settings (billing_org_id)
  where billing_org_id is not null;
