-- Optional sparse checkout paths for the Verifier's fresh clone.
-- Empty array (default) means full clone, preserving existing behaviour.
alter table subjects add column if not exists verify_paths jsonb not null default '[]'::jsonb;
