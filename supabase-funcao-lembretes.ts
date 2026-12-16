// Segundo Cérebro — função "lembretes" (a secretária)
// GET                       → chave pública VAPID (cria o par na 1ª vez e guarda em app_config)
// POST {}                   → pg_cron a cada minuto: push dos lembretes vencidos
// POST {modo}  + x-cron     → resumos agendados: "manha" (8h), "noite" (21h30), "semana" (domingo 21h30)
// POST {modo, teste:true}   → o próprio usuário (com login) pede um resumo de teste
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const DAY = 86400000;
const TZ = 'America/Sao_Paulo';
const OFFSET = -3 * 3600e3; // Brasil sem horário de verão
const dayStart = (t: number) => Math.floor((t + OFFSET) / DAY) * DAY - OFFSET;
const hhmm = (t: number) => new Date(t).toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const titleOf = (text: string) => String(text || '').split('\n')[0].replace(/#[\p{L}\p{N}_-]+/gu, '').trim().slice(0, 80) || 'Lembrete';
const plural = (n: number, s: string, p = s + 's') => `${n} ${n === 1 ? s : p}`;

type Item = { id: string; type: string; text: string; tags: string[]; due: string | null; status: string | null; created_at: string };
const areaIcon = (it: Item) => {
  const t = it.tags || [];
  if (t.includes('igreja')) return '⛪';
  if (t.includes('trabalho') || t.includes('carreira')) return '💼';
  return '🏠';
};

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

async function sendTo(userId: string, payload: unknown) {
  const { data: subs } = await sb.from('push_subs').select('endpoint,sub').eq('user_id', userId);
  let sent = 0;
  for (const s of subs ?? []) {
    try {
      await webpush.sendNotification(s.sub, JSON.stringify(payload), { TTL: 3600, urgency: 'normal' });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await sb.from('push_subs').delete().eq('endpoint', s.endpoint);
    }
  }
  return sent;
}

/* ---------- resumos da secretária ---------- */
function buildDigest(modo: string, its: Item[], now: number) {
  const d0 = dayStart(now), d1 = d0 + DAY;
  const pend = its.filter((i) => i.status === 'pendente' && i.due).map((i) => ({ ...i, t: Date.parse(i.due!) })).sort((a, b) => a.t - b.t);

  if (modo === 'manha') {
    const hoje = pend.filter((i) => i.t >= d0 && i.t < d1);
    const atras = pend.filter((i) => i.t < d0);
    const porArea: Record<string, number> = {};
    hoje.forEach((i) => (porArea[areaIcon(i)] = (porArea[areaIcon(i)] || 0) + 1));
    const areas = Object.entries(porArea).map(([k, v]) => `${v} ${k}`).join(' ');
    let body = hoje.length ? `${plural(hoje.length, 'coisa')} para hoje (${areas})` : 'Nada agendado para hoje 🎉';
    if (atras.length) body += ` · ${plural(atras.length, 'atrasada')}`;
    if (hoje.length) body += `\nPrimeiro: ${hhmm(hoje[0].t)} — ${titleOf(hoje[0].text)}`;
    return { kind: 'digest', modo, title: '☀️ Bom dia! Seu dia', body, url: './' };
  }

  if (modo === 'noite') {
    const ficaram = pend.filter((i) => i.t < now);
    const amanha = pend.filter((i) => i.t >= d1 && i.t < d1 + DAY);
    if (!ficaram.length) {
      return { kind: 'digest', modo, title: '🌙 Dia fechado ✅', body: `Nada ficou pendente.${amanha.length ? ` Amanhã: ${plural(amanha.length, 'coisa')}.` : ''} Bom descanso!`, url: './' };
    }
    const lista = ficaram.slice(0, 3).map((i) => '• ' + titleOf(i.text)).join('\n') + (ficaram.length > 3 ? `\n+${ficaram.length - 3}` : '');
    return {
      kind: 'digest', modo, title: `🌙 Ficaram ${plural(ficaram.length, 'pendência', 'pendências')}`, body: lista + '\nPassar para amanhã?',
      url: './', ids: ficaram.map((i) => i.id),
      actions: [{ action: 'amanha', title: '➡️ Passar p/ amanhã' }, { action: 'ver', title: 'Ver' }],
    };
  }

  // semana
  const naofiz = its.filter((i) => i.status === 'naofiz');
  const cobrar = pend.filter((i) => /^cobrar\b/i.test(i.text));
  const prox = pend.filter((i) => i.t >= now && i.t < d0 + 8 * DAY);
  const atras = pend.filter((i) => i.t < now);
  const reunioes = its.filter((i) => i.type === 'reuniao' && Date.parse(i.created_at) >= d0 - 7 * DAY);
  const partes = [
    `📌 ${plural(prox.length, 'compromisso')} na semana`,
    atras.length ? `⚠️ ${plural(atras.length, 'atrasada')}` : '',
    naofiz.length ? `✖ ${naofiz.length} em "não fiz"` : '',
    cobrar.length ? `📣 ${plural(cobrar.length, 'cobrança')}` : '',
    reunioes.length ? `👥 ${plural(reunioes.length, 'reunião', 'reuniões')} nesta semana` : '',
  ].filter(Boolean);
  return { kind: 'digest', modo, title: '📅 Revisão da semana', body: partes.join('\n') + '\nToque para revisar (5 min)', url: './?revisao=1' };
}

async function digest(modo: string, onlyUser?: string) {
  const now = Date.now();
  let users: string[];
  if (onlyUser) users = [onlyUser];
  else {
    const { data: subs } = await sb.from('push_subs').select('user_id');
    users = [...new Set((subs ?? []).map((s) => s.user_id as string))];
  }
  const { data: prefs } = await sb.from('prefs').select('*').in('user_id', users);
  let sent = 0;
  for (const u of users) {
    const p = (prefs ?? []).find((x) => x.user_id === u) || {};
    if (!onlyUser && p[modo] === false) continue;
    const since = new Date(now - 8 * DAY).toISOString();
    const { data: its } = await sb.from('items').select('id,type,text,tags,due,status,created_at')
      .eq('user_id', u).eq('deleted', false)
      .or(`status.eq.pendente,status.eq.naofiz,and(type.eq.reuniao,created_at.gte.${since})`)
      .limit(1000);
    sent += await sendTo(u, buildDigest(modo, (its ?? []) as Item[], now));
  }
  return { modo, users: users.length, sent };
}

/* ---------- lembretes vencidos (a cada minuto) ---------- */
async function dueReminders() {
  const { data: due, error } = await sb.from('items')
    .select('id,user_id,text,due')
    .eq('status', 'pendente').eq('notified', false).eq('deleted', false)
    .lte('due', new Date().toISOString())
    .limit(100);
  if (error) throw error;
  let sent = 0;
  for (const it of due ?? []) {
    sent += await sendTo(it.user_id, { id: it.id, title: titleOf(it.text), due: it.due });
    // marca avisado sem mudar updated_at (assim não "ganha" de uma edição feita no aparelho)
    await sb.from('items').update({ notified: true }).eq('id', it.id);
  }
  return { due: due?.length ?? 0, sent };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const { pub, priv } = await vapid();
    if (req.method === 'GET') return json({ publicKey: pub });
    webpush.setVapidDetails('https://github.com/marcosqueirozpereira/segundo-cerebro', pub, priv);

    const body = await req.json().catch(() => ({}));
    const modo = ['manha', 'noite', 'semana'].includes(body.modo) ? body.modo : null;
    if (!modo) return json(await dueReminders());

    if (body.teste) {
      // só o próprio usuário logado, só para ele
      const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
      const { data, error } = await sb.auth.getUser(token);
      if (error || !data.user) return json({ error: 'login necessário' }, 401);
      return json(await digest(modo, data.user.id));
    }
    // agendado: precisa do segredo que só o banco conhece
    const { data: cfg } = await sb.from('app_config').select('value').eq('key', 'cron_secret').maybeSingle();
    if (!cfg?.value || req.headers.get('x-cron') !== cfg.value) return json({ error: 'não autorizado' }, 401);
    return json(await digest(modo));
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
