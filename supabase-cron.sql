-- Agendador: a cada minuto, se houver lembrete vencido, chama a função que envia o push
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule('lembretes-push') where exists (select 1 from cron.job where jobname = 'lembretes-push');
select cron.schedule('lembretes-push', '* * * * *', $job$
  select net.http_post(
    url := 'https://emzwefaivqjelmglajei.supabase.co/functions/v1/lembretes',
    headers := '{"Content-Type":"application/json"}'::jsonb,
    body := '{}'::jsonb
  )
  where exists (
    select 1 from public.items
    where status = 'pendente' and not notified and not deleted and due <= now()
  );
$job$);
