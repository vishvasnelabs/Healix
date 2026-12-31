-- Phase 4 · the rehearsal machine

alter table subjects add column if not exists deploy jsonb;
alter table deployments add column if not exists branch text;
alter table deployments add column if not exists health_ms int;
alter table deployments add column if not exists canary jsonb;
alter table deployments add column if not exists error text;
alter table deployments add column if not exists rolled_back boolean default false;
alter table deployments add column if not exists incident_id uuid references incidents(id) on delete set null;
