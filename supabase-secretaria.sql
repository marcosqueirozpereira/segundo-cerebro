-- Segundo Cérebro — secretária: preferências e resumos agendados
-- Horários em UTC (Brasília = UTC-3):
--   manhã  08:00 → 11:00 UTC todo dia
--   noite  21:30 → 00:30 UTC (seg a sáb no horário de Brasília)
--   semana dom 21:30 → seg 00:30 UTC

create table if not exists public.prefs (
  user_id    uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  manha      boolean not null default true,
  noite      boolean not null default true,
  semana     boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.prefs enable row level security;
drop policy if exists "dono gerencia" on public.prefs;
create policy "dono gerencia" on public.prefs for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.prefs to authenticated;
grant all on public.prefs to service_role;

-- segredo que só o banco e a função conhecem (ninguém digita nem vê)
insert into public.app_config (key, value)
values ('cron_secret', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (key) do nothing;

select cron.unschedule(jobname) from cron.job where jobname in ('secretaria-manha', 'secretaria-noite', 'secretaria-semana');

select cron.schedule('secretaria-manha', '0 11 * * *', $job$
  select net.http_post(
    url := 'https://emzwefaivqjelmglajei.supabase.co/functions/v1/lembretes',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron', (select value from public.app_config where key = 'cron_secret')),
    body := '{"modo":"manha"}'::jsonb)
$job$);

select cron.schedule('secretaria-noite', '30 0 * * 0,2-6', $job$
  select net.http_post(
    url := 'https://emzwefaivqjelmglajei.supabase.co/functions/v1/lembretes',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron', (select value from public.app_config where key = 'cron_secret')),
    body := '{"modo":"noite"}'::jsonb)
$job$);

select cron.schedule('secretaria-semana', '30 0 * * 1', $job$
  select net.http_post(
    url := 'https://emzwefaivqjelmglajei.supabase.co/functions/v1/lembretes',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron', (select value from public.app_config where key = 'cron_secret')),
    body := '{"modo":"semana"}'::jsonb)
$job$);

select jobname, schedule from cron.job order by jobname;
