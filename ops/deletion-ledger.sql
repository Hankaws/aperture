-- Install ONCE, only in a separately provisioned PostgreSQL database managed
-- outside the primary application's backup/failure domain. Never apply to the
-- primary or auto-provision during a deletion. The installer role owns schema.
begin;
create schema aperture_deletion_journal;
revoke all on schema aperture_deletion_journal from public;

create table aperture_deletion_journal.state (
  singleton boolean primary key default true check (singleton),
  ledger_id uuid not null default gen_random_uuid(),
  last_sequence bigint not null default 0 check (last_sequence >= 0)
);
insert into aperture_deletion_journal.state(singleton) values (true);
create table aperture_deletion_journal.authorizations (
  owner_hash bytea primary key check (octet_length(owner_hash)=32),
  sequence bigint not null unique check (sequence>0)
);
revoke all on all tables in schema aperture_deletion_journal from public;

-- The app receives EXECUTE only (grant to a separately created writer role).
-- No raw account ID, email, billing information, content or token is retained.
-- The monotonically numbered journal allows a bounded reader to detect gaps.
create function aperture_deletion_journal.probe(expected_id uuid)
returns text language plpgsql security definer set search_path=pg_catalog as $$
declare head bigint;
begin
  select s.last_sequence into head from aperture_deletion_journal.state s
    where s.singleton and s.ledger_id=expected_id;
  if not found then raise exception 'Deletion journal identity mismatch.'; end if;
  return head::text;
end;
$$;

create function aperture_deletion_journal.append_authorization(expected_id uuid, owner_digest bytea)
returns table(sequence text, head text)
language plpgsql security definer set search_path=pg_catalog as $$
declare last_seq bigint; entry_seq bigint;
begin
  if owner_digest is null or octet_length(owner_digest)<>32 then
    raise exception 'Invalid deletion digest.';
  end if;
  -- Serializes concurrent app instances, without sequence gaps on abort.
  select s.last_sequence into last_seq from aperture_deletion_journal.state s
    where s.singleton and s.ledger_id=expected_id for update;
  if not found then raise exception 'Deletion journal identity mismatch.'; end if;
  select a.sequence into entry_seq from aperture_deletion_journal.authorizations a
    where a.owner_hash=owner_digest;
  if not found then
    last_seq:=last_seq+1;
    insert into aperture_deletion_journal.authorizations(owner_hash,sequence)
      values (owner_digest,last_seq);
    update aperture_deletion_journal.state s set last_sequence=last_seq where s.singleton;
    entry_seq:=last_seq;
  end if;
  return query select entry_seq::text,last_seq::text;
end;
$$;
revoke all on function aperture_deletion_journal.probe(uuid) from public;
revoke all on function aperture_deletion_journal.append_authorization(uuid,bytea) from public;
commit;
