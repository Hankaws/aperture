-- How often a few things happen on the site, one row per day and event: a
-- number and nothing else. No address, account, cookie or anything else that
-- says who; the events are listed in src/lib/event-counts.ts, and
-- /api/counts shows the last 30 days.
create table if not exists event_counts (
  day date not null,
  event text not null,
  n integer not null default 0,
  primary key (day, event)
);
