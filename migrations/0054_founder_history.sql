-- Only the last observed segment stays with an account. Deletion removes it.
alter table user_settings add column founder_segment text
  check (founder_segment in ('free','paid'));
create table founder_daily (
  day date primary key,
  free_accounts integer not null,
  pro integer not null,
  team integer not null,
  seats integer not null,
  low_usd bigint not null,
  high_usd bigint not null,
  converted integer not null,
  retained integer not null
);
