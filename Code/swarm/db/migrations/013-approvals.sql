-- bugs carry a level; heavy ones wait for a person
alter table incidents add column if not exists level int generated always as (
  case when severity = 'high' and kind = 'health' then 1
       when severity = 'high' then 2
       when severity = 'medium' then 3
       else 4 end
) stored;

create table if not exists approvals (
  id uuid primary key default gen_random_uuid(),
  org_id uuid,
  subject_id uuid,
  incident_id uuid,
  kind text not null default 'promote',
  title text not null,
  detail text,
  impact text,
  level int not null default 3,
  status text not null default 'pending',
  requested_by text not null default 'Swarm',
  decided_by text,
  decided_at timestamptz,
  note text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists approvals_status on approvals (status, created_at desc);
create index if not exists approvals_incident on approvals (incident_id);
