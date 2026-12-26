-- Segundo Cérebro — pessoas fora da IA
-- Pessoa marcada como "fora da IA" não vai para a busca do Gemini (e sai, se já estava).
-- Só troca duas regras de leitura. Não apaga nem altera registros.

-- 1) O que vai para a busca com IA
create or replace function public.items_para_indexar(p_user uuid, lim int default 40, incl_conf boolean default false)
returns table (id text, type text, text text, tags text[], created_at timestamptz, updated_at timestamptz, sair boolean)
language sql stable set search_path = '' as $$
  with i as (
    select x.*, (x.deleted
        or x.type in ('compra', 'estoque', 'remedio', 'dose', 'modelo', 'perfil')
        or (x.type = 'pessoa' and coalesce(x.meta->>'semIA', '') = 'true')
        or (x.type = 'atendimento' and not incl_conf)) as fora
    from public.items x where x.user_id = p_user
  )
  select i.id, i.type, i.text, i.tags, i.created_at, i.updated_at, i.fora
  from i
  where (not i.fora and not exists (select 1 from public.chunks c where c.item_id = i.id and c.item_updated_at >= i.updated_at))
     or (i.fora and exists (select 1 from public.chunks c where c.item_id = i.id))
  order by i.updated_at desc
  limit lim
$$;

-- 2) A contagem "X de Y prontos" usa a mesma regra
create or replace function public.status_indice(p_user uuid, incl_conf boolean default false)
returns table (total bigint, indexados bigint)
language sql stable set search_path = '' as $$
  select count(*), count(*) filter (where exists (select 1 from public.chunks c where c.item_id = i.id and c.item_updated_at >= i.updated_at))
  from public.items i
  where i.user_id = p_user and not i.deleted
    and i.type not in ('compra', 'estoque', 'remedio', 'dose', 'modelo', 'perfil')
    and not (i.type = 'pessoa' and coalesce(i.meta->>'semIA', '') = 'true')
    and (incl_conf or i.type <> 'atendimento')
$$;
