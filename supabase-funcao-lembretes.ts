// Segundo Cérebro — função "lembretes" (a secretária)
// GET                       → chave pública VAPID (cria o par na 1ª vez e guarda em app_config)
// POST {}                   → pg_cron a cada minuto: push dos lembretes vencidos
// POST {modo}  + x-cron     → resumos agendados: "manha" (8h), "noite" (21h30), "semana" (domingo 21h30)
// POST {modo, teste:true}   → o próprio usuário (com login) pede um resumo de teste
// Aniversários (pessoas com meta.niver): push às 8h no dia, "amanhã" no fechamento das 21h30 e a lista na revisão da semana
// POST {acao:'agenda', de, ate} (com login) → eventos das agendas conectadas (iCal do Google/Outlook)
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';
import ICAL from 'npm:ical.js@2.2.1';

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
// atendimento confidencial: o aviso nunca mostra o conteúdo
const tituloDe = (it: { type?: string; text: string }) => (it.type === 'atendimento' ? '🔒 Atendimento confidencial' : titleOf(it.text));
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

/* ---------- agendas conectadas (link iCal secreto do Google / Outlook) ---------- */
const SP_OFFSET = 3 * 3600e3; // horário "flutuante" (sem fuso) = Brasília

// deno-lint-ignore no-explicit-any
function eventsFromIcs(text: string, from: number, to: number, cal: any) {
  // deno-lint-ignore no-explicit-any
  const out: any[] = [];
  // deno-lint-ignore no-explicit-any
  let comp: any;
  try { comp = new ICAL.Component(ICAL.parse(text)); } catch (e) { return { events: out, error: 'arquivo de agenda inválido' }; }
  for (const tz of comp.getAllSubcomponents('vtimezone')) {
    try { ICAL.TimezoneService.register(tz); } catch (e) { /* ignora */ }
  }
  // deno-lint-ignore no-explicit-any
  const toMs = (t: any) => {
    if (!t) return null;
    if (t.isDate) return Date.UTC(t.year, t.month - 1, t.day) + SP_OFFSET;
    const z = t.zone;
    if (!z || z === ICAL.Timezone.localTimezone || z.tzid === 'floating') return Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second) + SP_OFFSET;
    return t.toUnixTime() * 1000;
  };
  const vevents = comp.getAllSubcomponents('vevent');
  // deno-lint-ignore no-explicit-any
  const masters = new Map<string, any>(), exceptions: any[] = [];
  for (const ve of vevents) {
    const ev = new ICAL.Event(ve);
    if (ev.isRecurrenceException()) exceptions.push(ev); else masters.set(ev.uid, ev);
  }
  for (const ex of exceptions) { const m = masters.get(ex.uid); if (m) { try { m.relateException(ex); } catch (e) {} } }

  // deno-lint-ignore no-explicit-any
  const push = (ev: any, s: number, e: number, allDay: boolean, key: string) => {
    if (e <= from || s >= to) return;
    const status = (ev.component.getFirstPropertyValue('status') || '').toUpperCase();
    if (status === 'CANCELLED') return;
    out.push({
      id: `${cal.id}:${ev.uid}:${key}`,
      titulo: (ev.summary || '(sem título)').trim(),
      inicio: s, fim: e, diaTodo: allDay,
      local: (ev.location || '').trim(),
      cal: cal.id, calNome: cal.nome, cor: cal.cor, area: cal.area,
    });
  };

  for (const ev of masters.values()) {
    try {
      if (ev.isRecurring()) {
        const it = ev.iterator();
        let next, n = 0;
        while ((next = it.next()) && n++ < 1500) {
          const det = ev.getOccurrenceDetails(next);
          const s = toMs(det.startDate), e = toMs(det.endDate) || s + 3600e3;
          if (s >= to) break;
          if (det.item.component.getFirstPropertyValue('status') && String(det.item.component.getFirstPropertyValue('status')).toUpperCase() === 'CANCELLED') continue;
          push(det.item, s, e, det.startDate.isDate, String(s));
        }
      } else {
        const s = toMs(ev.startDate); if (s == null) continue;
        const e = toMs(ev.endDate) || (ev.startDate.isDate ? s + 86400e3 : s + 3600e3);
        push(ev, s, e, ev.startDate.isDate, String(s));
      }
    } catch (e) { /* evento malformado: pula */ }
  }
  out.sort((a, b) => a.inicio - b.inicio);
  return { events: out };
}

async function loadAgenda(userId: string, from: number, to: number) {
  const { data: cals } = await sb.from('calendars').select('id,nome,url,cor,area').eq('user_id', userId);
  // deno-lint-ignore no-explicit-any
  const events: any[] = [], erros: { cal: string; erro: string }[] = [];
  await Promise.all((cals ?? []).map(async (c) => {
    try {
      const url = String(c.url).trim().replace(/^webcal:\/\//i, 'https://');
      const r = await fetch(url, { headers: { 'User-Agent': 'SegundoCerebro/1.0' }, signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error('a agenda respondeu ' + r.status);
      const { events: ev, error } = eventsFromIcs(await r.text(), from, to, c);
      if (error) throw new Error(error);
      events.push(...ev);
    } catch (e) { erros.push({ cal: c.nome, erro: String((e as Error).message || e) }); }
  }));
  events.sort((a, b) => a.inicio - b.inicio);
  return { events, erros };
}

/* ---------- resumos da secretária ---------- */
// deno-lint-ignore no-explicit-any
function buildDigest(modo: string, its: Item[], now: number, agenda: any[] = []) {
  const d0 = dayStart(now), d1 = d0 + DAY;
  const pend = its.filter((i) => i.status === 'pendente' && i.due && i.type !== 'compromisso').map((i) => ({ ...i, t: Date.parse(i.due!) })).sort((a, b) => a.t - b.t);

  if (modo === 'manha') {
    const hoje = pend.filter((i) => i.t >= d0 && i.t < d1);
    const atras = pend.filter((i) => i.t < d0);
    const porArea: Record<string, number> = {};
    hoje.forEach((i) => (porArea[areaIcon(i)] = (porArea[areaIcon(i)] || 0) + 1));
    const areas = Object.entries(porArea).map(([k, v]) => `${v} ${k}`).join(' ');
    let body = hoje.length ? `${plural(hoje.length, 'coisa')} para hoje (${areas})` : 'Nada agendado para hoje 🎉';
    if (atras.length) body += ` · ${plural(atras.length, 'atrasada')}`;
    if (hoje.length) body += `\nPrimeiro: ${hhmm(hoje[0].t)} — ${tituloDe(hoje[0])}`;
    // agenda: compromissos do app + agendas conectadas
    const comp = its.filter((i) => i.type === 'compromisso' && i.status === 'pendente' && i.due && Date.parse(i.due) >= d0 && Date.parse(i.due) < d1)
      .map((i) => ({ inicio: Date.parse(i.due!), titulo: tituloDe(i), diaTodo: false }));
    const ag = [...agenda, ...comp].filter((e) => e.inicio < d1 && (e.fim ?? e.inicio + 1) > d0).sort((a, b) => a.inicio - b.inicio);
    if (ag.length) {
      const prim = ag.find((e) => !e.diaTodo);
      body = `📅 ${plural(ag.length, 'compromisso')}${prim ? ` · ${hhmm(prim.inicio)} ${prim.titulo}` : ''}\n` + body;
    }
    return { kind: 'digest', modo, title: '☀️ Bom dia! Seu dia', body, url: './' };
  }

  if (modo === 'noite') {
    const ficaram = pend.filter((i) => i.t < now);
    const amanha = pend.filter((i) => i.t >= d1 && i.t < d1 + DAY);
    if (!ficaram.length) {
      return { kind: 'digest', modo, title: '🌙 Dia fechado ✅', body: `Nada ficou pendente.${amanha.length ? ` Amanhã: ${plural(amanha.length, 'coisa')}.` : ''} Bom descanso!`, url: './' };
    }
    const lista = ficaram.slice(0, 3).map((i) => '• ' + tituloDe(i)).join('\n') + (ficaram.length > 3 ? `\n+${ficaram.length - 3}` : '');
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
    // aniversários: avisos próprios, independentes do resumo
    const ps = p.niver !== false ? await pessoasDe(u) : [];
    const d0 = dayStart(now) + 12 * 3600e3; // meio-dia de hoje em Brasília (evita borda de fuso)
    if (modo === 'manha') {
      for (const l of mensagensDoDia(ps.filter((x) => fazNoDia(x.meta!.niver!, d0)), d0)) sent += await sendTo(u, avisoNiver(l, d0));
    }
    const amanha = modo === 'noite' ? ps.filter((x) => fazNoDia(x.meta!.niver!, d0 + DAY)) : [];
    const semana = modo === 'semana' ? ps.filter((x) => [1, 2, 3, 4, 5, 6, 7].some((k) => fazNoDia(x.meta!.niver!, d0 + k * DAY))) : [];
    if (!onlyUser && p[modo] === false) continue;
    const since = new Date(now - 8 * DAY).toISOString();
    const { data: its } = await sb.from('items').select('id,type,text,tags,due,status,created_at')
      .eq('user_id', u).eq('deleted', false).neq('type', 'dose') // remédio tem aviso próprio e não é tarefa
      .or(`status.eq.pendente,status.eq.naofiz,and(type.eq.reuniao,created_at.gte.${since})`)
      .limit(1000);
    let agenda: unknown[] = [];
    if (modo === 'manha') { try { agenda = (await loadAgenda(u, dayStart(now), dayStart(now) + DAY)).events; } catch (_e) { /* segue sem agenda */ } }
    // deno-lint-ignore no-explicit-any
    const dg = buildDigest(modo, (its ?? []) as Item[], now, agenda as any[]);
    if (amanha.length) dg.body += `\n🎂 Amanhã: ${listaNomes(amanha)}`;
    if (semana.length) dg.body = `🎂 Aniversários na semana: ${listaNomes(semana)}\n` + dg.body;
    sent += await sendTo(u, dg);
  }
  return { modo, users: users.length, sent };
}

/* ---------- aniversários (pessoas) ---------- */
type Pessoa = { id: string; meta: { nome?: string; niver?: string | null; avisar?: boolean; parabens?: number; tipo?: string; grupo?: string; resp?: string } | null };
const spDate = (t: number) => new Date(t + OFFSET); // campos UTC = data em Brasília
const mmdd = (t: number) => { const d = spDate(t); return `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`; };
const leap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
// a pessoa faz aniversário no dia t? (29/02 vira 28/02 em ano não bissexto)
function fazNoDia(niver: string, t: number) {
  const m = niver.match(/(\d{2})-(\d{2})$/); if (!m) return false;
  const d = spDate(t), y = d.getUTCFullYear();
  let alvo = `${m[1]}-${m[2]}`;
  if (alvo === '02-29' && !leap(y)) alvo = '02-28';
  return alvo === mmdd(t);
}
const idadeEm = (niver: string, t: number) => { const m = niver.match(/^(\d{4})-/); return m ? spDate(t).getUTCFullYear() - Number(m[1]) : null; };
async function pessoasDe(u: string) {
  const { data } = await sb.from('items').select('id,meta').eq('user_id', u).eq('type', 'pessoa').eq('deleted', false).limit(5000);
  return ((data ?? []) as Pessoa[]).filter((p) => p.meta?.niver && p.meta?.avisar !== false);
}
const nomeDe = (p: Pessoa) => String(p.meta?.nome || 'alguém').slice(0, 60);
const ehCasal = (p: Pessoa) => p.meta?.tipo === 'casal';
// para onde vai a mensagem: mesma regra do app (destinoDe, em pessoas.js)
function destinoDe(p: Pessoa, t: number) {
  const g = p.meta?.grupo;
  if (g !== 'auto') return g && ['igreja', 'jovens', 'pais'].includes(g) ? g : 'direto';
  const i = ehCasal(p) ? null : idadeEm(p.meta!.niver!, t);
  return i == null || i >= 18 ? 'igreja' : i >= 13 ? 'jovens' : 'pais';
}
// quem vai para o mesmo grupo sai num aviso só
function mensagensDoDia(ps: Pessoa[], t: number) {
  const m = new Map<string, Pessoa[]>();
  for (const p of ps) { const g = destinoDe(p, t), k = g === 'igreja' || g === 'jovens' ? `${ehCasal(p)}-${g}` : p.id; m.set(k, [...(m.get(k) ?? []), p]); }
  return [...m.values()];
}
function avisoNiver(l: Pessoa[], t: number) {
  const p = l[0], g = destinoDe(p, t), anos = l.length === 1 ? idadeEm(p.meta!.niver!, t) : null, nomes = l.map(nomeDe);
  const quem = ehCasal(p) ? nomes.join(' · ') : nomes.length > 1 ? nomes.slice(0, -1).join(', ') + ' e ' + nomes[nomes.length - 1] : nomes[0];
  return { kind: 'digest', modo: 'niver', ids: [p.id], url: `./?pessoa=${p.id}&msg=1`,
    title: `${ehCasal(p) ? '💍 Hoje: casamento de' : '🎂 Hoje: aniversário de'} ${quem}${anos ? ` (${anos}${ehCasal(p) ? ' anos' : ''})` : ''}`,
    body: g === 'pais' ? `Falar com ${p.meta?.resp || 'os pais'}. Toque para revisar a mensagem`
      : g === 'direto' ? 'Toque para revisar a mensagem e mandar no WhatsApp' : `Uma mensagem no grupo ${g === 'jovens' ? 'de jovens' : 'da igreja'}. Toque para revisar` };
}
const listaNomes = (ps: Pessoa[]) => ps.slice(0, 4).map((p) => nomeDe(p) + (ehCasal(p) ? ' (casamento)' : '')).join(', ') + (ps.length > 4 ? ` +${ps.length - 4}` : '');

/* ---------- lembretes vencidos (a cada minuto) ---------- */
async function dueReminders() {
  const now = Date.now();
  const { data: rows, error } = await sb.from('items')
    .select('id,user_id,text,due,type')
    .eq('status', 'pendente').eq('notified', false).eq('deleted', false)
    .lte('due', new Date(now + 15 * 60e3).toISOString())
    .limit(100);
  if (error) throw error;
  // tarefa: na hora; compromisso: 15 minutos antes
  const due = (rows ?? []).filter((it) => it.type === 'compromisso' || Date.parse(it.due) <= now);
  let sent = 0;
  for (const it of due) {
    const payload = it.type === 'compromisso'
      ? { id: it.id, kind: 'evento', title: tituloDe(it), due: it.due, body: `📅 Às ${hhmm(Date.parse(it.due))}` + (Date.parse(it.due) > now ? ` (em ${Math.max(1, Math.round((Date.parse(it.due) - now) / 60000))} min)` : '') }
      : { id: it.id, title: tituloDe(it), due: it.due };
    sent += await sendTo(it.user_id, payload);
    // marca avisado sem mudar updated_at (assim não "ganha" de uma edição feita no aparelho)
    await sb.from('items').update({ notified: true }).eq('id', it.id);
  }
  return { due: due.length, sent };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const { pub, priv } = await vapid();
    if (req.method === 'GET') return json({ publicKey: pub });
    webpush.setVapidDetails('https://github.com/marcosqueirozpereira/segundo-cerebro', pub, priv);

    const body = await req.json().catch(() => ({}));
    if (body.acao === 'agenda') {
      const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
      const { data, error } = await sb.auth.getUser(token);
      if (error || !data.user) return json({ error: 'login necessário' }, 401);
      const de = Number(body.de) || dayStart(Date.now()), ate = Math.min(Number(body.ate) || de + 15 * DAY, de + 62 * DAY);
      return json(await loadAgenda(data.user.id, de, ate));
    }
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
