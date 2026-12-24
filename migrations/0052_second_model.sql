-- A second model for a project: it goes on with a run that the first one cannot
-- finish. No row means none, which is the default, because the project's code then
-- goes to another provider. "hosted" is Grok by another name, and the server cannot
-- reach a model on someone's own computer, so neither can be picked.
create table project_second_models (
  user_id text not null,
  project_id text not null,
  source text not null check (source in ('grok','openai','anthropic','gemini','deepseek','custom')),
  updated_at timestamptz not null default now(),
  primary key (user_id, project_id),
  foreign key (user_id, project_id) references user_projects(user_id, id) on delete cascade
);
create trigger account_owner_write_fence before insert or update on project_second_models
  for each row execute function aperture_guard_owner_write();

-- As run_counted in 0051, for the second model: each one a job used is counted on
-- the account once, however many servers it takes to finish.
alter table user_jobs add column second_counted boolean not null default false;
