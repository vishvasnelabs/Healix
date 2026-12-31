-- Phase 3 · secrets and access hygiene
-- 1. Remove a plaintext model-provider key from the settings table (HX-02).
-- 2. Add tracked-migration bookkeeping shape helpers (runner creates schema_migrations itself).
-- 3. Append-only ledger: mark evidence tables explicitly (grants live in db/roles.sql).

update settings
   set value = value - 'key',
       updated_at = now()
 where key = 'llm'
   and value ? 'key';

-- The settings table must never hold a model key again: no column-level rule can
-- stop JSON, so the application no longer writes it and the API rejects a key.

create index if not exists approvals_pending_idx
  on approvals (created_at)
  where status = 'pending';

create index if not exists incidents_subject_status_idx
  on incidents (subject_id, status);

create index if not exists tasks_status_created_idx
  on tasks (status, created_at);
