-- Idempotent delivery receipts for commercial billing webhooks (Polar).
-- Records only the provider delivery identifier, event metadata, and outcome;
-- no PII or user_id is stored, so receipts remain intact even after account
-- deletion to prevent replayed webhooks from re-running side effects.
--
-- The released version runs on this schema for a while. It neither reads nor writes it.
create table if not exists billing_webhook_deliveries (
  provider text not null,
  delivery_id text not null,
  event_type text not null,
  subscription_id text,
  customer_id text,
  outcome text not null,
  received_at timestamptz not null default now(),
  primary key (provider, delivery_id)
);

create index if not exists billing_webhook_deliveries_received_at_idx
  on billing_webhook_deliveries (received_at desc);
