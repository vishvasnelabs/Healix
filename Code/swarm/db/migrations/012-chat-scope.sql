-- a conversation belongs to a project
alter table chats add column if not exists project text;
create index if not exists chats_scope on chats (agent, project, at);

do $$ begin
  if exists (select 1 from pg_roles where rolname='orilee_app') then
    alter table chats owner to orilee_app;
  end if;
end $$;
