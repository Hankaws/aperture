-- Short-lived approvals for one exact sandbox command and workspace snapshot.
-- An approval cannot authorize a modified script, a different workspace, or new hosts.
create table if not exists sandbox_execution_approvals (
  id text primary key,
  user_id text not null,
  script text not null,
  script_sha256 text not null,
  workspace_sha256 text not null,
  hosts text[] not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);

create index if not exists sandbox_execution_approvals_owner_expiry
  on sandbox_execution_approvals (user_id, expires_at);
