-- Segundo Cérebro — busca semântica (pgvector) para a IA
-- Rode uma vez no SQL Editor. Usado só pela função "cerebro-ia" (chave de serviço);
-- o app não acessa estas tabelas direto.

create extension if not exists vector with schema extensions;

-- Trechos de cada registro com o "vetor de sentido" (Gemini, 768 dimensões)
create table if not exists public.chunks (
  id              bigserial primary key,
  user_id         uuid not null references auth.users(id) on delete cascade,
  item_id         text not null references public.items(id) on delete cascade,
  idx             int  not null,
  content         text not null,
  item_updated_at timestamptz not null,
  embedding       extensions.vector(768) not null,
  unique (item_id, idx)
);
create index if not exists chunks_user on public.chunks (user_id);
create index if not exists chunks_emb on public.chunks using hnsw (embedding extensions.vector_cosine_ops);
alter table public.chunks enable row level security;
drop policy if exists "dono le" on public.chunks;
create policy "dono le" on public.chunks for select to authenticated using (user_id = (select auth.uid()));

-- Registros que precisam (re)indexar ou sair do índice
create or replace function public.items_para_indexar(p_user uuid, lim int default 40, incl_conf boolean default false)
returns table (id text, type text, text text, tags text[], created_at timestamptz, updated_at timestamptz, sair boolean)
language sql stable set search_path = '' as $$
  select i.id, i.type, i.text, i.tags, i.created_at, i.updated_at,
         (i.deleted or (i.type = 'atendimento' and not incl_conf)) as sair
  from public.items i
  where i.user_id = p_user and (
    (not i.deleted and (incl_conf or i.type <> 'atendimento')
      and not exists (select 1 from public.chunks c where c.item_id = i.id and c.item_updated_at >= i.updated_at))
    or ((i.deleted or (i.type = 'atendimento' and not incl_conf))
      and exists (select 1 from public.chunks c where c.item_id = i.id))
  )
  order by i.updated_at desc
  limit lim
$$;

-- Trechos mais parecidos com a pergunta
create or replace function public.match_chunks(p_user uuid, q extensions.vector(768), k int default 16)
returns table (item_id text, idx int, content text, similarity float, type text, created_at timestamptz, tags text[])
language sql stable set search_path = '' as $$
  select c.item_id, c.idx, c.content, 1 - (c.embedding operator(extensions.<=>) q), i.type, i.created_at, i.tags
  from public.chunks c join public.items i on i.id = c.item_id and not i.deleted
  where c.user_id = p_user
  order by c.embedding operator(extensions.<=>) q
  limit k
$$;

-- Quantos registros já estão no índice
create or replace function public.status_indice(p_user uuid, incl_conf boolean default false)
returns table (total bigint, indexados bigint)
language sql stable set search_path = '' as $$
  select count(*) filter (where not i.deleted and (incl_conf or i.type <> 'atendimento')),
         count(*) filter (where not i.deleted and (incl_conf or i.type <> 'atendimento')
           and exists (select 1 from public.chunks c where c.item_id = i.id and c.item_updated_at >= i.updated_at))
  from public.items i where i.user_id = p_user
$$;

revoke all on function public.items_para_indexar(uuid, int, boolean) from public, anon, authenticated;
revoke all on function public.match_chunks(uuid, extensions.vector, int) from public, anon, authenticated;
revoke all on function public.status_indice(uuid, boolean) from public, anon, authenticated;
grant execute on function public.items_para_indexar(uuid, int, boolean) to service_role;
grant execute on function public.match_chunks(uuid, extensions.vector, int) to service_role;
grant execute on function public.status_indice(uuid, boolean) to service_role;

-- Ajuste: atendimentos confidenciais entram na IA? (padrão: não)
alter table public.prefs add column if not exists ia_conf boolean not null default false;

-- Acesso da função "cerebro-ia" (chave de serviço) à tabela de trechos
grant select, insert, update, delete on public.chunks to service_role;
grant usage, select on sequence public.chunks_id_seq to service_role;
grant select on public.chunks to authenticated;
