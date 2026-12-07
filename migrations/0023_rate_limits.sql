-- Rate-limit counts every server copy shares: calls per key (a limit's name
-- and who it counts) in each fixed window, so a loop spread across copies is
-- held to the same limit as one that lands on a single copy. Rows older than
-- a few windows are deleted as calls come in.
create table if not exists rate_limit_counts (
  key text not null,
  window_start bigint not null,
  hits integer not null,
  primary key (key, window_start)
);

create index if not exists rate_limit_counts_window_start on rate_limit_counts (window_start);
