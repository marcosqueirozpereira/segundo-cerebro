-- Segundo Cérebro — IA: o que fica de fora e limite por pessoa
-- Rode uma vez no SQL Editor, ANTES de publicar a sc-v20 e ANTES da nova função cerebro-ia.
-- Não altera nem apaga anotações. Pode ser rodado de novo sem problema.
begin;

-- 1) Compras, estoque, remédios, doses, mensagens prontas e "Meus dados" não vão para o Gemini.
--    Se algum já tinha ido para o índice, sai na próxima indexação (sair = true).
create or replace function public.items_para_indexar(p_user uuid, lim int default 40, incl_conf boolean default false)
returns table (id text, type text, text text, tags text[], created_at timestamptz, updated_at timestamptz, sair boolean)
language sql stable set search_path = '' as $$
  with i as (
    select x.*, (x.deleted
        or x.type in ('compra', 'estoque', 'remedio', 'dose', 'modelo', 'perfil')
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
    and (incl_conf or i.type <> 'atendimento')
$$;

-- 3) Uso da IA por pessoa e por dia. Só o servidor lê e escreve.
create table if not exists public.ia_uso (
  user_id uuid not null references auth.users(id) on delete cascade,
  dia     date not null,
  acao    text not null,
  n       int  not null default 0,
  primary key (user_id, dia, acao)
);
alter table public.ia_uso enable row level security;
revoke all on public.ia_uso from public, anon, authenticated;
grant select, insert, update, delete on public.ia_uso to service_role;

-- Soma p_n ao uso de hoje (horário de Brasília) se couber no limite. p_n negativo devolve.
create or replace function public.ia_consumir(p_user uuid, p_acao text, p_n int, p_lim int)
returns boolean language plpgsql set search_path = '' as $$
declare
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  -- contas sem limite (o dono da chave)
  if exists (select 1 from public.app_config where key = 'ia_sem_limite' and value = p_user::text) then return true; end if;
  if p_n > p_lim then return false; end if;
  insert into public.ia_uso as u (user_id, dia, acao, n) values (p_user, hoje, p_acao, greatest(p_n, 0))
  on conflict (user_id, dia, acao) do update set n = greatest(u.n + p_n, 0) where p_n < 0 or u.n + p_n <= p_lim;
  return found;
end $$;
revoke all on function public.ia_consumir(uuid, text, int, int) from public, anon, authenticated;
grant execute on function public.ia_consumir(uuid, text, int, int) to service_role;

-- 4) Você, dono da chave, fica sem limite: a conta mais antiga do projeto
insert into public.app_config (key, value)
select 'ia_sem_limite', id::text from auth.users order by created_at limit 1
on conflict (key) do nothing;

commit;

-- Confira: tem de aparecer o SEU e-mail
select u.email as conta_sem_limite from auth.users u join public.app_config a on a.key = 'ia_sem_limite' and a.value = u.id::text;
