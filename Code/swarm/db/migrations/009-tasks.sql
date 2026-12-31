-- work a person hands to an agent on purpose
create table if not exists tasks (
  id bigserial primary key,
  org_id uuid,
  agent text not null,
  title text not null,
  detail text,
  status text not null default 'open' check (status in ('open','doing','done','dropped')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists tasks_status on tasks (status, created_at desc);

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'orilee_app') then
    alter table tasks owner to orilee_app;
    grant all on sequence tasks_id_seq to orilee_app;
  end if;
end $$;
