-- Exactly 50 positions per plan. Removing an account must not reopen a paid place.
create table founding_slots (
  plan text not null check (plan in ('pro','team')),
  slot integer not null check (slot between 1 and 50),
  user_id text references user_settings(user_id) on delete set null,
  operation_id text unique,
  checkout_id text unique,
  primary key (plan, slot),
  unique (plan, user_id),
  check (operation_id is not null or (user_id is null and checkout_id is null))
);
insert into founding_slots(plan,slot)
select p, n from unnest(array['pro','team']) p cross join generate_series(1,50) n;
