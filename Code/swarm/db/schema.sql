
-- Swarm: incident ledger + swarm registry
create extension if not exists pgcrypto;

create table if not exists subjects (
  id            uuid primary key default gen_random_uuid(),
  slug          text unique not null,
  name          text not null,
  repo          text,
  health_url    text not null,
  expect_marker text,
  expect_status int default 200,
  latency_ms    int default 3000,
  log_hint      text,
  deploy_target text,
  tier          text not null default 'T0',
  enabled       boolean not null default true,
  created_at    timestamptz not null default now()
);

create table if not exists incidents (
  id           uuid primary key default gen_random_uuid(),
  subject_id   uuid not null references subjects(id) on delete cascade,
  kind         text not null,              -- health | latency | security | build | drift
  severity     text not null default 'medium',
  title        text not null,
  detail       text,
  fingerprint  text not null,
  status       text not null default 'open', -- open|diagnosing|patching|verifying|staged|resolved|wontfix
  tier         text not null default 'T0',
  occurrences  int not null default 1,
  first_seen   timestamptz not null default now(),
  last_seen    timestamptz not null default now(),
  resolved_at  timestamptz,
  unique (subject_id, fingerprint)
);
create index if not exists incidents_status_idx on incidents(status, last_seen desc);

create table if not exists incident_steps (
  id          bigserial primary key,
  incident_id uuid not null references incidents(id) on delete cascade,
  agent       text not null,
  action      text not null,
  summary     text,
  payload     jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists steps_incident_idx on incident_steps(incident_id, created_at);

create table if not exists agents (
  id          uuid primary key default gen_random_uuid(),
  name        text unique not null,
  persona     text not null,
  purpose     text not null,
  tools       jsonb not null default '[]'::jsonb,
  tier        text not null default 'T0',
  probation   int not null default 10,
  accuracy    numeric(5,2),
  status      text not null default 'active',
  created_by  text not null default 'seed',
  created_at  timestamptz not null default now()
);

create table if not exists skills (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  version      int not null default 1,
  steps        jsonb not null,
  tests        jsonb not null default '[]'::jsonb,
  status       text not null default 'draft',  -- draft|tested|active|retired
  created_by   text not null,
  success_rate numeric(5,2),
  unique (name, version)
);

create table if not exists deployments (
  id          uuid primary key default gen_random_uuid(),
  subject_id  uuid not null references subjects(id) on delete cascade,
  sha         text,
  env         text not null,           -- staging | production
  status      text not null,           -- queued|building|deployed|failed|rolled_back
  canary_pct  int default 0,
  started_at  timestamptz not null default now(),
  finished_at timestamptz
);

create table if not exists slo_samples (
  id         bigserial primary key,
  subject_id uuid not null references subjects(id) on delete cascade,
  metric     text not null,
  value      numeric,
  at         timestamptz not null default now()
);
create index if not exists slo_idx on slo_samples(subject_id, metric, at desc);

create table if not exists runs (
  id         bigserial primary key,
  agent      text not null,
  incident_id uuid references incidents(id) on delete set null,
  action     text not null,
  tokens_in  int default 0,
  tokens_out int default 0,
  ms         int,
  cost_usd   numeric(10,6) default 0,
  ok         boolean default true,
  at         timestamptz not null default now()
);
