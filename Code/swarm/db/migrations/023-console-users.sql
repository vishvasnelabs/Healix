-- Per-operator workspace mapping. The owner email(s) keep the original development
-- workspace; any other allowed operator gets a fresh, isolated organisation.
create table if not exists console_users (
  email          text primary key,
  org_id         uuid not null references orgs(id) on delete cascade,
  role           text not null default 'operator',
  display_name   text,
  created_at     timestamptz not null default now(),
  last_login_at  timestamptz
);

do $$
declare r record;
begin
  for r in select rolname from pg_roles where rolname in ('healix_app','healix_readonly','healix_backup','healix_migrator') loop
    if r.rolname = 'healix_app' then
      execute 'grant select, insert, update, delete on console_users to healix_app';
    elsif r.rolname in ('healix_readonly','healix_backup') then
      execute 'grant select on console_users to ' || r.rolname;
    else
      execute 'grant all on console_users to healix_migrator';
    end if;
  end loop;
end $$;
