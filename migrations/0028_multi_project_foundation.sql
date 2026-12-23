-- Multi-project registry and isolated workspace snapshots.
-- Existing single-workspace accounts are migrated into one stable "legacy" project.
create table if not exists user_projects (
  id text primary key,
  user_id text not null,
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id)
);

create index if not exists user_projects_user_updated_idx
  on user_projects (user_id, updated_at desc);

create table if not exists project_workspaces (
  project_id text primary key,
  user_id text not null,
  files jsonb not null default '{}'::jsonb,
  revision bigint not null default 1,
  updated_at timestamptz not null default now(),
  foreign key (user_id, project_id)
    references user_projects (user_id, id) on delete cascade
);

create table if not exists project_autonomy_policies (
  user_id text not null,
  project_id text not null,
  mode text not null default 'supervised'
    check (mode in ('manual', 'supervised', 'autonomous')),
  updated_at timestamptz not null default now(),
  primary key (user_id, project_id),
  foreign key (user_id, project_id)
    references user_projects (user_id, id) on delete cascade
);

-- Keep job history isolated with its project. NULL remains valid for legacy jobs.
alter table user_jobs add column if not exists project_id text;
alter table user_jobs
  add constraint user_jobs_project_owner_fk
  foreign key (user_id, project_id)
  references user_projects (user_id, id) on delete cascade;
create index if not exists user_jobs_project_created_idx
  on user_jobs (user_id, project_id, created_at desc);

-- Preserve the existing saved workspace as a project without decrypting/re-encrypting it.
insert into user_projects (id, user_id, name, created_at, updated_at)
select 'prj_legacy_' || md5(user_id), user_id, name, updated_at, updated_at
from user_workspaces
on conflict (id) do nothing;

insert into project_workspaces (project_id, user_id, files, revision, updated_at)
select 'prj_legacy_' || md5(user_id), user_id, files, revision, updated_at
from user_workspaces
on conflict (project_id) do nothing;
