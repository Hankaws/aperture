-- Email/password accounts confirm their address before they can sign in.
--
-- A confirmation link carries a random token; only its SHA-256 is stored, so a
-- leaked table cannot be turned into working links. A token works once
-- (used_at) and until expires_at. Rows also pace resends per account.
create table if not exists email_confirmation_tokens (
  token_hash text primary key,
  user_id text not null references "user" ("id") on delete cascade,
  email text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists email_confirmation_tokens_user_idx
  on email_confirmation_tokens (user_id, created_at);

-- Email/password accounts made before confirmation existed keep signing in
-- without one. They are listed here instead of being marked emailVerified,
-- because emailVerified also lets a Google or X sign-in with the same address
-- join the account, and nobody ever proved these addresses.
create table if not exists email_confirmation_exempt (
  user_id text primary key references "user" ("id") on delete cascade,
  reason text not null,
  created_at timestamptz not null default now()
);

insert into email_confirmation_exempt (user_id, reason)
select u."id", 'signed up before email confirmation'
from "user" u
where u."emailVerified" = false
  and exists (
    select 1 from "account" a where a."userId" = u."id" and a."providerId" = 'credential'
  )
on conflict (user_id) do nothing;
