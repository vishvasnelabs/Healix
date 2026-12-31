-- Roles and grants for HEALIX (HX-06 / HX-17).
-- Run once per cluster as a superuser:  psql "$DATABASE_URL" -f db/roles.sql
-- The roles are cluster-level; the grants below assume the database is
-- "swarm_local" — edit the two \connect-style names if yours differs.
-- Passwords are NOT set here: assign them with ALTER ROLE ... PASSWORD in the
-- deployment secret step (or use peer/ident authentication on the host).

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'healix_migrator') then
    create role healix_migrator login;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'healix_app') then
    create role healix_app login;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'healix_readonly') then
    create role healix_readonly login;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'healix_backup') then
    create role healix_backup login;
  end if;
end $$;

-- The run is made against the current database ($DATABASE_URL):
--   healix_migrator: owns the schema and runs migrations (DDL)
--   healix_app:      DML only; append-only on the ledger tables
--   healix_readonly: SELECT on everything
--   healix_backup:   SELECT + replication attribute (set by superuser)

grant usage on schema public to healix_app, healix_readonly, healix_migrator;

grant select, insert, update, delete on all tables in schema public to healix_app;
grant usage, select, update on all sequences in schema public to healix_app;

-- Late tables (migrations 016–019) are not covered by the blanket grant above.
grant select, insert, update, delete on outbox, schedule_runs, sessions, side_effects to healix_app;
grant select, insert on console_audit to healix_app;

-- The ledger is append-only for the application role (no UPDATE/DELETE).
revoke update, delete on incident_steps from healix_app;
revoke update, delete on console_audit from healix_app;
revoke update, delete on llm_calls from healix_app;
revoke update, delete on schema_migrations from healix_app;
grant select, insert on schema_migrations to healix_app;
-- Retention may null prompt/response only; all other llm_calls columns stay immutable.
grant update (prompt, response) on llm_calls to healix_app;

-- Migration role: owns DDL for future objects.
grant create on schema public to healix_migrator;
grant all on all tables in schema public to healix_migrator;
grant all on all sequences in schema public to healix_migrator;

-- Reporting role is read-only.
grant select on all tables in schema public to healix_readonly;
grant select on all sequences in schema public to healix_readonly;

-- Backup role can read everything and mark itself for physical backups.
grant select on all tables in schema public to healix_backup;
grant select on all sequences in schema public to healix_backup;
alter role healix_backup replication;

-- Tighten the default: no CREATE for the app/reporting/backup roles.
revoke create on schema public from public;
