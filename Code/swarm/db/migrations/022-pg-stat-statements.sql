-- Optional query observability. Requires shared_preload_libraries to include
-- pg_stat_statements (set in the host postgresql.conf). When the library is
-- not preloaded (e.g. minimal CI), this migration is a safe no-op.
do $$
begin
  if current_setting('shared_preload_libraries') like '%pg_stat_statements%' then
    create extension if not exists pg_stat_statements;
  end if;
end
$$;
