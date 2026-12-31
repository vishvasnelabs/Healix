-- Phase 2 · incident intelligence
-- A symbol index of the repository, and a hypothesis on the incident.

alter table subjects add column if not exists repo_path text;      -- local clone the index reads
alter table subjects add column if not exists confidence_floor numeric default 0.55;

alter table incidents add column if not exists hypothesis jsonb;

create table if not exists repo_files (
  id         bigserial primary key,
  subject_id uuid not null references subjects(id) on delete cascade,
  path       text not null,
  sha        text not null,
  lines      int  not null default 0,
  route      text,
  seen_at    timestamptz not null default now(),
  unique (subject_id, path)
);

create table if not exists symbols (
  id         bigserial primary key,
  subject_id uuid not null references subjects(id) on delete cascade,
  file       text not null,
  name       text not null,
  kind       text not null,          -- function | const | class | type | route
  line       int  not null,
  route      text
);
create index if not exists symbols_file_idx on symbols(subject_id, file, line);
create index if not exists symbols_name_idx on symbols(subject_id, name);

create table if not exists index_runs (
  id         bigserial primary key,
  subject_id uuid not null references subjects(id) on delete cascade,
  head_sha   text,
  files      int not null default 0,
  changed    int not null default 0,
  symbols    int not null default 0,
  ms         int,
  at         timestamptz not null default now()
);
