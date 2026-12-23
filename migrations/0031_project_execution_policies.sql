-- Capability limits are separate from autonomy: autonomy controls how independently
-- the agent works; these flags define what the project permits it to do.
create table if not exists project_execution_policies (
  user_id text not null,
  project_id text not null,
  allow_scripts boolean not null default true,
  allow_external_network boolean not null default true,
  allow_mcp boolean not null default true,
  allow_background_jobs boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (user_id, project_id),
  foreign key (user_id, project_id)
    references user_projects (user_id, id) on delete cascade
);
