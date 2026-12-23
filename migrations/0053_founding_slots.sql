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

-- A purge keeps the position consumed but removes every account and payment reference.
create function aperture_founding_owner_guard() returns trigger language plpgsql as $$
begin
  if new.user_id is not null then
    if aperture_account_deleted(new.user_id) then
      raise exception 'Account has been deleted';
    end if;
  elsif tg_op = 'UPDATE' and old.user_id is not null and new.operation_id is not null then
    new.operation_id := 'retired:' || new.plan || ':' || new.slot;
    new.checkout_id := null;
  end if;
  return new;
end;
$$;
create trigger account_owner_write_fence before insert or update on founding_slots
  for each row execute function aperture_founding_owner_guard();
