-- One revision per owner and project. Keep the revision even after the last
-- note is removed so a stale browser cannot silently restore deleted notes.
create table if not exists project_agent_memory (
  user_id text not null,
  project_id text not null,
  sealed_notes text not null,
  revision integer not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, project_id),
  foreign key (user_id, project_id) references user_projects(user_id,id) on delete cascade
);
