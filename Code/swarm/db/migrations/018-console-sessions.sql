-- Phase 6 · console sessions and operator audit (stage 6.1 / 6.3)

create table if not exists sessions (
  id           uuid primary key default gen_random_uuid(),
  token_hash   text not null unique,
  user_name    text not null,
  csrf_token   text not null,
  org_id       uuid references orgs(id) on delete set null,
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at   timestamptz not null,
  revoked_at   timestamptz,
  ip           text,
  user_agent   text
);
create index if not exists sessions_active_idx on sessions (token_hash) where revoked_at is null;
create index if not exists sessions_expiry_idx on sessions (expires_at);

create table if not exists console_audit (
  id      bigserial primary key,
  org_id  uuid,
  actor   text not null,
  action  text not null,
  detail  jsonb not null default '{}'::jsonb,
  at      timestamptz not null default now()
);
create index if not exists console_audit_at_idx on console_audit (at desc);
create index if not exists console_audit_org_idx on console_audit (org_id, at desc);
