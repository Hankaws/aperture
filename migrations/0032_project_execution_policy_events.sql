-- Keep a compact, append-only snapshot whenever a project's execution permissions change.
create table if not exists project_execution_policy_events (
  id bigint generated always as identity primary key,
  user_id text not null,
  project_id text not null,
  allow_scripts boolean not null,
  allow_external_network boolean not null,
  allow_mcp boolean not null,
  allow_background_jobs boolean not null,
  created_at timestamptz not null default now(),
  foreign key (user_id, project_id)
    references user_projects (user_id, id) on delete cascade
);

create index if not exists project_execution_policy_events_project_order
  on project_execution_policy_events (user_id, project_id, id desc);
