-- Phase 6 · organisations, keys, webhooks

create table if not exists orgs (
  id         uuid primary key default gen_random_uuid(),
  slug       text unique not null,
  name       text not null,
  created_at timestamptz not null default now()
);

insert into orgs(slug,name)
select 'nelabs','Nelabs' where not exists (select 1 from orgs);

alter table subjects add column if not exists org_id uuid references orgs(id) on delete cascade;
update subjects set org_id = (select id from orgs where slug='nelabs') where org_id is null;
alter table subjects alter column org_id set not null;

create table if not exists api_keys (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references orgs(id) on delete cascade,
  name         text not null,
  prefix       text not null,
  key_hash     text not null unique,
  scopes       jsonb not null default '["read"]'::jsonb,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at   timestamptz
);
create index if not exists api_keys_hash_idx on api_keys(key_hash);

create table if not exists webhooks (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references orgs(id) on delete cascade,
  url        text not null,
  secret     text not null,
  events     jsonb not null default '[]'::jsonb,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists webhook_deliveries (
  id          bigserial primary key,
  webhook_id  uuid not null references webhooks(id) on delete cascade,
  event       text not null,
  payload     jsonb,
  status      int,
  attempts    int not null default 1,
  error       text,
  at          timestamptz not null default now()
);
create index if not exists wh_deliv_idx on webhook_deliveries(webhook_id, at desc);

create table if not exists settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);
