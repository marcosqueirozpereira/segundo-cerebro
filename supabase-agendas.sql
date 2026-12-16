-- Segundo Cérebro — compromissos e agendas conectadas

-- fim do compromisso (início = due)
alter table public.items add column if not exists fim timestamptz;

-- agendas conectadas por link iCal secreto (Google Agenda, Outlook/Teams)
create table if not exists public.calendars (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  nome       text not null,
  url        text not null,
  cor        text not null default '#0ea5e9',
  area       text not null default 'pessoal' check (area in ('igreja','trabalho','pessoal')),
  created_at timestamptz not null default now()
);
alter table public.calendars enable row level security;
drop policy if exists "dono gerencia" on public.calendars;
create policy "dono gerencia" on public.calendars for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.calendars to authenticated;
grant all on public.calendars to service_role;

-- o agendador de lembretes passa a olhar 15 minutos à frente (aviso antes de compromisso)
select cron.unschedule('lembretes-push') where exists (select 1 from cron.job where jobname = 'lembretes-push');
select cron.schedule('lembretes-push', '* * * * *', $job$
  select net.http_post(
    url := 'https://emzwefaivqjelmglajei.supabase.co/functions/v1/lembretes',
    headers := '{"Content-Type":"application/json"}'::jsonb,
    body := '{}'::jsonb
  )
  where exists (
    select 1 from public.items
    where status = 'pendente' and not notified and not deleted
      and due <= now() + case when type = 'compromisso' then interval '15 minutes' else interval '0' end
  );
$job$);

select jobname, schedule from cron.job order by jobname;
