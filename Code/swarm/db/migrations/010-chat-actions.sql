-- a conversation contains what was said and what was run
alter table chats add column if not exists kind text not null default 'message';
alter table chats add column if not exists action text;
alter table chats add column if not exists ok boolean;
