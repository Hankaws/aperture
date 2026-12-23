-- Set only by the isolated restore replay, once per recovery. Everything issued
-- before `not_before` came out of an older snapshot, or was issued by the
-- database it replaced, and may have been revoked since. No row means this
-- database was never recovered, and nothing changes.
create table credential_recovery (
  singleton boolean primary key default true check (singleton),
  recovery_id uuid not null,
  not_before timestamptz not null
);

-- True when a session, agent token or approval may still be used. The operator's
-- own floor (APERTURE_CREDENTIALS_NOT_BEFORE) can only raise the stored one. An
-- unknown issue time is refused.
create function aperture_credential_current(issued_at timestamptz, operator_floor timestamptz)
returns boolean language sql stable as $$
  select issued_at is not null and issued_at >= greatest(
    coalesce(operator_floor, '-infinity'::timestamptz),
    coalesce((select not_before from credential_recovery where singleton), '-infinity'::timestamptz)
  );
$$;
