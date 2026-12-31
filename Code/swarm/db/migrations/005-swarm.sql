-- Phase 5 · orchestration, the factory and skills

alter table agents add column if not exists spec jsonb;
alter table agents add column if not exists spawn_depth int not null default 0;
alter table agents add column if not exists runs_count int not null default 0;
alter table agents add column if not exists correct_count int not null default 0;
alter table agents add column if not exists promoted_at timestamptz;
alter table agents add column if not exists retired_at timestamptz;
alter table agents add column if not exists fault_class text;

alter table incidents add column if not exists plan jsonb;
alter table incidents add column if not exists budget jsonb;
alter table incidents add column if not exists needs_human text;
alter table incidents add column if not exists specialist_id uuid references agents(id) on delete set null;

alter table skills add column if not exists rollback jsonb default '[]'::jsonb;
alter table skills add column if not exists trigger jsonb default '{}'::jsonb;
alter table skills add column if not exists author text default 'system';
alter table skills add column if not exists incident_id uuid references incidents(id) on delete set null;
alter table skills add column if not exists uses int not null default 0;
alter table skills add column if not exists tested_at timestamptz;
alter table skills add column if not exists activated_at timestamptz;

create table if not exists skill_runs (
  id          bigserial primary key,
  skill_id    uuid not null references skills(id) on delete cascade,
  incident_id uuid references incidents(id) on delete set null,
  ok          boolean not null default true,
  detail      text,
  at          timestamptz not null default now()
);
create index if not exists skill_runs_idx on skill_runs(skill_id, at desc);
