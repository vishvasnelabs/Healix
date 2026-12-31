-- Phase 7 · schedule run heartbeats for observability (stage 7.2 / 7.4)

create table if not exists schedule_runs (
  schedule_id      text primary key,
  kind             text,
  last_status      text,
  last_error       text,
  last_started_at  timestamptz,
  last_finished_at timestamptz,
  last_success_at  timestamptz
);
create index if not exists schedule_runs_last_success_idx on schedule_runs (schedule_id, last_success_at);
