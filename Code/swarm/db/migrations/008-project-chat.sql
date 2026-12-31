-- a project view and a conversation surface
create table if not exists chats (
  id bigserial primary key,
  org_id uuid,
  agent text not null,
  role text not null check (role in ('operator','agent')),
  content text not null,
  model text,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  ms int,
  at timestamptz not null default now()
);
create index if not exists chats_agent_at on chats (agent, at);

alter table agents add column if not exists skills_md text;
alter table agents add column if not exists created_for text;

-- the app role must own what the migration created, or every read fails with
-- "permission denied" while the table clearly exists
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'orilee_app') then
    alter table chats owner to orilee_app;
    grant all on sequence chats_id_seq to orilee_app;
  end if;
end $$;
