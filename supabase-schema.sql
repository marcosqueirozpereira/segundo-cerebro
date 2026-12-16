-- Segundo Cérebro — esquema do banco (Supabase)
-- Rode uma vez no SQL Editor do projeto.

-- Busca em português, sem acentos ("orçamento" = "orcamento", "reuniões" ≈ "reunião")
create extension if not exists unaccent with schema extensions;
do $$ begin
  if not exists (select 1 from pg_ts_config where cfgname = 'pt' and cfgnamespace = 'public'::regnamespace) then
    create text search configuration public.pt (copy = pg_catalog.portuguese);
    alter text search configuration public.pt
      alter mapping for hword, hword_part, word with extensions.unaccent, portuguese_stem;
  end if;
end $$;

-- Registros (notas, reuniões, ideias, insights, tarefas)
create table if not exists public.items (
  id          text primary key,
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  type        text not null default 'nota',
  text        text not null,
  tags        text[] not null default '{}',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),   -- relógio do aparelho (o mais novo ganha)
  server_at   timestamptz not null default now(),   -- relógio do servidor (cursor da sincronização)
  due         timestamptz,
  status      text check (status in ('pendente','feito','naofiz')),
  notified    boolean not null default false,
  snoozes     int not null default 0,
  done_at     timestamptz,
  deleted     boolean not null default false,
  fts         tsvector generated always as (to_tsvector('public.pt'::regconfig, coalesce(text, ''))) stored
);
create index if not exists items_user_server_at on public.items (user_id, server_at);
create index if not exists items_fts on public.items using gin (fts);
create index if not exists items_due_pend on public.items (due) where status = 'pendente' and not notified and not deleted;

-- Carimba a hora do servidor e não deixa uma versão mais velha sobrescrever uma mais nova
create or replace function public.items_before_write() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.updated_at < old.updated_at then
    return null;
  end if;
  new.server_at := now();
  return new;
end $$;
drop trigger if exists items_before_write on public.items;
create trigger items_before_write before insert or update on public.items
  for each row execute function public.items_before_write();

alter table public.items enable row level security;
drop policy if exists "dono le" on public.items;
drop policy if exists "dono cria" on public.items;
drop policy if exists "dono altera" on public.items;
drop policy if exists "dono apaga" on public.items;
create policy "dono le"     on public.items for select to authenticated using (user_id = (select auth.uid()));
create policy "dono cria"   on public.items for insert to authenticated with check (user_id = (select auth.uid()));
create policy "dono altera" on public.items for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "dono apaga"  on public.items for delete to authenticated using (user_id = (select auth.uid()));

-- Aparelhos que recebem notificação (Web Push)
create table if not exists public.push_subs (
  endpoint    text primary key,
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  sub         jsonb not null,
  created_at  timestamptz not null default now()
);
alter table public.push_subs enable row level security;
drop policy if exists "dono gerencia" on public.push_subs;
create policy "dono gerencia" on public.push_subs for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Configuração interna (chaves VAPID geradas pela função). Sem políticas: só o servidor acessa.
create table if not exists public.app_config (key text primary key, value text not null);
alter table public.app_config enable row level security;

-- Busca: recebe as palavras já limpas e devolve os registros mais relevantes do usuário
create or replace function public.search_items(terms text[])
returns table (id text, rank real)
language sql stable security invoker set search_path = '' as $$
  with q as (
    select to_tsquery('public.pt'::regconfig,
             string_agg(quote_literal(t) || ':*', ' | ')) as q
    from unnest(terms) as t
    where length(t) > 1
  )
  select i.id, ts_rank(i.fts, q.q)
  from public.items i, q
  where q.q is not null and not i.deleted and i.fts @@ q.q
  order by 2 desc
  limit 30
$$;
grant execute on function public.search_items(text[]) to authenticated;

-- Acesso pela API (o projeto foi criado sem "grant automático")
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.items to authenticated;
grant select, insert, update, delete on public.push_subs to authenticated;
revoke all on public.app_config from anon, authenticated;
grant all on public.items, public.push_subs, public.app_config to service_role;
