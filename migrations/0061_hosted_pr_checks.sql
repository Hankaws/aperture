-- The hosted check on pull requests: Aperture checks each push to a pull request in a repository
-- somebody on Pro or Team turned it on for, and says on GitHub how it went.
--
-- hosted_check_repos: one row for each repository an account turned it on for, with the webhook
-- GitHub tells us through. hook_secret is sealed like every saved key.
-- hosted_check_pulls: how the newest check of each pull request went. No code and no title.
--
-- Additive and upgrade-safe: the released version runs on this schema for a while and knows
-- neither table. Deleting an account takes both with it, by the foreign keys.
create table if not exists hosted_check_repos (
  id text primary key,
  user_id text not null references "user"("id") on delete cascade,
  repo_id bigint not null,
  repo text not null,
  private boolean not null default true,
  hook_id bigint,
  hook_secret text,
  ruleset_id bigint,
  created_at timestamptz not null default now(),
  constraint hosted_check_repos_once unique (user_id, repo_id)
);

create table if not exists hosted_check_pulls (
  repo_row text not null references hosted_check_repos(id) on delete cascade,
  number integer not null,
  run_id text not null,
  head_sha text,
  state text not null,
  summary text not null default '',
  comment_id bigint,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  primary key (repo_row, number),
  constraint hosted_check_pulls_state check (state in ('running', 'success', 'failure', 'error'))
);

do $$
begin
  if not exists (
    select 1 from pg_trigger
     where tgname = 'account_owner_write_fence'
       and tgrelid = 'hosted_check_repos'::regclass
  ) then
    create trigger account_owner_write_fence
      before insert or update on hosted_check_repos
      for each row execute function aperture_guard_owner_write();
  end if;
end;
$$;
