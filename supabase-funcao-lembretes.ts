// Segundo Cérebro — função "lembretes"
// GET  → devolve a chave pública VAPID (cria o par na 1ª vez e guarda em app_config)
// POST → chamada pelo pg_cron a cada minuto: envia push dos lembretes vencidos e marca como avisados
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

let cached: { pub: string; priv: string } | null = null;
async function vapid() {
  if (cached) return cached;
  const { data } = await sb.from('app_config').select('key,value').in('key', ['vapid_public', 'vapid_private']);
  const m = Object.fromEntries((data ?? []).map((r) => [r.key, r.value]));
  if (!m.vapid_public || !m.vapid_private) {
    const k = webpush.generateVAPIDKeys();
    await sb.from('app_config').upsert([
      { key: 'vapid_public', value: k.publicKey },
      { key: 'vapid_private', value: k.privateKey },
    ], { onConflict: 'key', ignoreDuplicates: true });
    const again = await sb.from('app_config').select('key,value').in('key', ['vapid_public', 'vapid_private']);
    Object.assign(m, Object.fromEntries((again.data ?? []).map((r) => [r.key, r.value])));
  }
  cached = { pub: m.vapid_public, priv: m.vapid_private };
  return cached;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const { pub, priv } = await vapid();
    if (req.method === 'GET') return json({ publicKey: pub });

    webpush.setVapidDetails('https://github.com/marcosqueirozpereira/segundo-cerebro', pub, priv);
    const { data: due, error } = await sb.from('items')
      .select('id,user_id,text,due')
      .eq('status', 'pendente').eq('notified', false).eq('deleted', false)
      .lte('due', new Date().toISOString())
      .limit(100);
    if (error) throw error;

    let sent = 0;
    for (const it of due ?? []) {
      const { data: subs } = await sb.from('push_subs').select('endpoint,sub').eq('user_id', it.user_id);
      const title = String(it.text || '').split('\n')[0].replace(/#[\p{L}\p{N}_-]+/gu, '').trim().slice(0, 80) || 'Lembrete';
      const payload = JSON.stringify({ id: it.id, title, due: it.due });
      for (const s of subs ?? []) {
        try {
          await webpush.sendNotification(s.sub, payload, { TTL: 3600, urgency: 'high' });
          sent++;
        } catch (e) {
          const code = (e as { statusCode?: number }).statusCode;
          if (code === 404 || code === 410) await sb.from('push_subs').delete().eq('endpoint', s.endpoint);
        }
      }
      // marca avisado sem mudar updated_at (assim não "ganha" de uma edição feita no aparelho)
      await sb.from('items').update({ notified: true }).eq('id', it.id);
    }
    return json({ due: due?.length ?? 0, sent });
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
