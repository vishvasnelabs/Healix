-- Phase 4 · workflow idempotency ledger (stage 4.3)
-- One row per external side effect, so a retried activity never opens a second
-- pull request, deploys twice, or repeats a model step.

create table if not exists side_effects (
  idempotency_key text primary key,
  kind            text not null,
  incident_id     uuid,
  task_id         bigint,
  ref             jsonb,
  created_at      timestamptz not null default now()
);

create index if not exists side_effects_incident_idx on side_effects (incident_id);
create index if not exists side_effects_task_idx on side_effects (task_id);
create index if not exists side_effects_kind_idx on side_effects (kind);
