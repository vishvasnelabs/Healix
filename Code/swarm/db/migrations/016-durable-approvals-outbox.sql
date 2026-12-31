-- Phase 4 · durable approvals, SLA clock and transactional outbox (stages 4.4 / 4.5)

alter table approvals add column if not exists sla_due_at timestamptz;
alter table approvals add column if not exists expires_at timestamptz;
alter table approvals add column if not exists escalated_at timestamptz;
alter table approvals add column if not exists workflow_id text;

alter table webhook_deliveries add column if not exists outbox_id bigint;
alter table notifications add column if not exists outbox_id bigint;

create index if not exists webhook_deliveries_outbox_idx on webhook_deliveries (outbox_id);
create index if not exists notifications_outbox_idx on notifications (outbox_id);

create table if not exists outbox (
  id             bigserial primary key,
  org_id         uuid,
  kind           text not null default 'webhook',   -- webhook | notification
  event          text not null,
  payload        jsonb not null default '{}'::jsonb,
  dedupe_key     text unique,
  status         text not null default 'pending',   -- pending | delivered | failed
  attempts       int not null default 0,
  last_error     text,
  available_at   timestamptz not null default now(),
  delivered_at   timestamptz,
  created_at     timestamptz not null default now()
);

create index if not exists outbox_pending_idx on outbox (status, available_at);
