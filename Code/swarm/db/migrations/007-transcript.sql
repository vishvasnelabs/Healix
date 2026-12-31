-- Phase 8 · the transcript
-- What every agent actually said, so the room can show the work rather than
-- the conclusion. Prompts and responses are kept verbatim.

create table if not exists llm_calls (
  id               bigserial primary key,
  incident_id      uuid references incidents(id) on delete cascade,
  agent            text not null default 'Surgeon',
  provider         text,
  model            text,
  prompt           text,
  response         text,
  tokens_in        int not null default 0,
  tokens_out       int not null default 0,
  reasoning_tokens int not null default 0,
  ms               int,
  ok               boolean not null default true,
  error            text,
  at               timestamptz not null default now()
);
create index if not exists llm_calls_incident_idx on llm_calls(incident_id, at);

alter table runs add column if not exists model text;
alter table runs add column if not exists reasoning_tokens int default 0;
