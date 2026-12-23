create table if not exists project_agent_teams (
  id text primary key,
  user_id text not null,
  project_id text not null,
  definition text not null,
  revision integer not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  foreign key (user_id,project_id) references user_projects(user_id,id) on delete cascade
);
create index if not exists project_agent_teams_owner
  on project_agent_teams(user_id,project_id,updated_at desc);
