-- Phase 3 · the patch pipeline

alter table subjects add column if not exists test_cmds jsonb default '[]'::jsonb;
alter table subjects add column if not exists require_tests boolean default true;
alter table subjects add column if not exists forbidden_paths jsonb;
alter table subjects add column if not exists max_diff_lines int default 40;
alter table subjects add column if not exists max_files int default 3;

alter table incidents add column if not exists patch jsonb;
alter table incidents add column if not exists pr_url text;
alter table incidents add column if not exists pr_number int;
alter table incidents add column if not exists branch text;
