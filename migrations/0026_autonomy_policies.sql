-- The current product stores one active workspace per account (0006_workspace_sync).
-- Keep its autonomy policy server-side; invalid values are normalized to supervised.
create table if not exists user_autonomy_policies (
  user_id text primary key,
  mode text not null default 'supervised'
    check (mode in ('manual', 'supervised', 'autonomous')),
  updated_at timestamptz not null default now()
);
