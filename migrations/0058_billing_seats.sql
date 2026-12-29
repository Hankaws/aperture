-- How many seats a Team subscription pays for, as Polar says it. The seat count of the team this
-- account owns (billing_orgs.seats) follows it.
--
-- Null without a subscription that has seats: Pro, a plan the deployment's owner set by hand, and
-- a subscription stored before this column.
--
-- The released version runs on this schema for a while. It neither reads nor writes it.
alter table user_settings
  add column if not exists billing_seats integer;
