-- Stage 8.1 · append-only ledger grants and late-table privileges.
-- Safe on clusters where the optional service roles (db/roles.sql) do not exist.
-- Enforcement for the application role:
--   incident_steps, console_audit, llm_calls: SELECT + INSERT only.
--   llm_calls: UPDATE only on prompt/response (retention redaction); DELETE denied.
--   outbox, schedule_runs, sessions, side_effects: normal application DML.

do $$
declare
  r record;
begin
  for r in select rolname from pg_roles where rolname in ('healix_app','healix_readonly','healix_backup','healix_migrator') loop
    if r.rolname = 'healix_app' then
      execute 'grant usage on schema public to healix_app';
      execute 'grant select, insert, update, delete on outbox, schedule_runs, sessions, side_effects to healix_app';
      execute 'grant select, insert on console_audit to healix_app';
      execute 'grant usage, select, update on all sequences in schema public to healix_app';

      -- Append-only ledger: no UPDATE or DELETE for the application role.
      execute 'revoke update, delete on incident_steps from healix_app';
      execute 'revoke update, delete on console_audit from healix_app';
      execute 'revoke update, delete on llm_calls from healix_app';
      execute 'revoke update, delete on schema_migrations from healix_app';
      -- Retention may null prompt/response only; every other llm_calls column stays immutable.
      execute 'grant update (prompt, response) on llm_calls to healix_app';
    elsif r.rolname = 'healix_readonly' then
      execute 'grant select on all tables in schema public to healix_readonly';
      execute 'grant select on all sequences in schema public to healix_readonly';
    elsif r.rolname = 'healix_backup' then
      execute 'grant select on all tables in schema public to healix_backup';
      execute 'grant select on all sequences in schema public to healix_backup';
    elsif r.rolname = 'healix_migrator' then
      execute 'grant all on all tables in schema public to healix_migrator';
      execute 'grant all on all sequences in schema public to healix_migrator';
    end if;
  end loop;
end $$;
