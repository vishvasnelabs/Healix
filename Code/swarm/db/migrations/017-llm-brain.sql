-- Phase 5 · LLM Brain audit, budgets and retention (stages 5.2 / 5.3)

alter table llm_calls add column if not exists purpose text;
alter table llm_calls add column if not exists attempt int not null default 1;
alter table llm_calls add column if not exists outcome text;
alter table llm_calls add column if not exists cost_usd numeric(12,6) not null default 0;
alter table llm_calls add column if not exists org_id uuid;
alter table llm_calls add column if not exists task_id bigint;

update llm_calls set outcome = case when ok then 'ok' else 'error' end where outcome is null;

create index if not exists llm_calls_purpose_at_idx on llm_calls (purpose, at);
create index if not exists llm_calls_org_at_idx on llm_calls (org_id, at);
create index if not exists llm_calls_task_idx on llm_calls (task_id);
create index if not exists llm_calls_at_idx on llm_calls (at);
