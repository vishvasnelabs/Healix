-- Phase 1 · signal depth
-- Multi-check subjects, log cursor, log signatures, notification ledger.

alter table subjects add column if not exists checks jsonb;
alter table subjects add column if not exists log_source text;   -- journalctl unit, e.g. orilee
alter table subjects add column if not exists log_threshold int default 5;

-- backfill: existing subjects get a single check derived from the old columns
update subjects set checks = jsonb_build_array(jsonb_build_object(
    'label','health','url',health_url,'expect_status',expect_status,
    'marker',expect_marker,'latency_ms',latency_ms))
 where checks is null;

create table if not exists logs_cursor (
  source     text primary key,
  cursor     text not null,
  updated_at timestamptz not null default now()
);

create table if not exists log_signatures (
  id          bigserial primary key,
  subject_id  uuid not null references subjects(id) on delete cascade,
  signature   text not null,
  level       text,
  sample      text,
  normalised  text,
  count       int not null default 1,
  first_seen  timestamptz not null default now(),
  last_seen   timestamptz not null default now(),
  unique (subject_id, signature)
);
create index if not exists log_sig_recent_idx on log_signatures(subject_id, last_seen desc);

create table if not exists notifications (
  id          bigserial primary key,
  incident_id uuid references incidents(id) on delete cascade,
  fingerprint text not null,
  channel     text not null,
  target      text,
  ok          boolean default true,
  error       text,
  at          timestamptz not null default now()
);
create index if not exists notif_fp_idx on notifications(fingerprint, at desc);

alter table slo_samples add column if not exists label text;
create index if not exists slo_label_idx on slo_samples(subject_id, metric, label, at desc);
