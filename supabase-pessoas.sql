-- Segundo Cérebro — Pessoas + aniversários
-- Rode uma vez no SQL Editor.
-- Dados estruturados de cada registro (pessoa: nome, aniversário, WhatsApp, convívio…)
alter table public.items add column if not exists meta jsonb;
-- Busca rápida das pessoas pela função de avisos
create index if not exists items_pessoas on public.items (user_id) where type = 'pessoa' and not deleted;
-- Ajuste: avisos de aniversário (padrão: ligado)
alter table public.prefs add column if not exists niver boolean not null default true;
select 'ok' as resultado;
