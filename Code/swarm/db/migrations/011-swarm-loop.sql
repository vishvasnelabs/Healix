-- long work, and agents that talk to each other
alter table tasks add column if not exists claimed_at timestamptz;
alter table tasks add column if not exists last_beat timestamptz;
alter table tasks add column if not exists worker text;
alter table tasks add column if not exists attempts int not null default 0;
alter table tasks add column if not exists progress int not null default 0;
alter table tasks add column if not exists result text;
alter table tasks add column if not exists parent_id bigint;

create table if not exists task_steps (
  id bigserial primary key,
  task_id bigint not null references tasks(id) on delete cascade,
  n int not null,
  agent text not null,
  thought text,
  did text,
  ok boolean,
  at timestamptz not null default now()
);

create table if not exists agent_messages (
  id bigserial primary key,
  org_id uuid,
  to_agent text,
  from_agent text not null,
  task_id bigint,
  kind text not null default 'note',
  content text not null,
  read_at timestamptz,
  at timestamptz not null default now()
);
create index if not exists messages_to on agent_messages (to_agent, read_at);

do $$ begin
  if exists (select 1 from pg_roles where rolname='orilee_app') then
    alter table task_steps owner to orilee_app;
    alter table agent_messages owner to orilee_app;
    grant all on sequence task_steps_id_seq to orilee_app;
    grant all on sequence agent_messages_id_seq to orilee_app;
  end if;
end $$;
