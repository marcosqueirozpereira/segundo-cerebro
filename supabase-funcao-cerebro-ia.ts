// Segundo Cérebro — função "cerebro-ia" (Gemini)
// Sempre com login (Bearer do usuário). Ações (POST JSON):
//   {acao:'mensagem', pessoa_id, tom, extra} → {mensagem, usou}  (aniversário; você revisa e envia)
//   {acao:'status'}              → {chave, total, indexados}
//   {acao:'indexar'}             → indexa o que mudou; {feitos, restantes}
//   {acao:'perguntar', pergunta} → {resposta, achou, citacoes:[{n,item_id,trecho,...}]}
//   {acao:'ata', transcricao, data, titulo}         → rascunho de ata em JSON
// Segredo necessário: GEMINI_API_KEY (Edge Functions → Secrets). Opcionais: GEMINI_MODEL, GEMINI_EMBED_MODEL.
// Publique com "Verify JWT" desligado: a função confere o login ela mesma.
import { createClient } from 'npm:@supabase/supabase-js@2';

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});
const KEY = Deno.env.get('GEMINI_API_KEY') || '';
const MODELS = [Deno.env.get('GEMINI_MODEL') || 'gemini-flash-latest', 'gemini-flash-lite-latest'];
const EMBED = Deno.env.get('GEMINI_EMBED_MODEL') || 'gemini-embedding-001';
const DIM = 768;
const API = 'https://generativelanguage.googleapis.com/v1beta/models/';
const TZ = 'America/Sao_Paulo';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

class Cota extends Error {}
class LimiteDia extends Error {}

/* ---------- limite por pessoa, por dia (a chave do Gemini é uma só) ----------
   A conta do dono da chave não tem limite: ver ia_sem_limite em supabase-etapa2.sql */
const LIMITES: Record<string, number> = { perguntar: 30, mensagem: 15, ata: 5, indexar: 3000 }; // indexar: em trechos de ~1200 letras
async function consumir(user: string, acao: string, n = 1) {
  const { data, error } = await sb.rpc('ia_consumir', { p_user: user, p_acao: acao, p_n: n, p_lim: LIMITES[acao] });
  if (error) throw error;
  return data === true;
}
// conta o uso antes de chamar o Gemini e devolve se der erro
async function comLimite<T>(user: string, acao: string, fn: () => Promise<T>) {
  if (!(await consumir(user, acao))) throw new LimiteDia(acao);
  try { return await fn(); } catch (e) { await consumir(user, acao, -1).catch(() => {}); throw e; }
}

/* ---------- quem é a pessoa: vem de "Meus dados" no app ---------- */
type Dono = { nome: string; sobre: string };
async function donoDe(user: string): Promise<Dono> {
  const { data } = await sb.from('items').select('meta').eq('user_id', user).eq('type', 'perfil').eq('deleted', false)
    .order('updated_at', { ascending: false }).limit(1).maybeSingle();
  const m = (data?.meta || {}) as { nome?: string; sobre?: string };
  const limpo = (s: unknown, max: number) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, max);
  return { nome: limpo(m.nome, 80), sobre: limpo(m.sobre, 300) };
}
const FORA_DA_IA = '(compra,estoque,remedio,dose,modelo,perfil,pessoa)';

/* ---------- Gemini ---------- */
async function gemini(path: string, body: unknown) {
  const r = await fetch(API + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEY },
    body: JSON.stringify(body),
  });
  if (r.status === 429) throw new Cota('limite do Gemini atingido');
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j?.error?.message || 'Gemini ' + r.status), { status: r.status });
  return j;
}

const normalize = (v: number[]) => { const n = Math.hypot(...v) || 1; return v.map((x) => x / n); };

async function embed(texts: string[], task: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY') {
  const out: number[][] = [];
  for (let k = 0; k < texts.length; k += 90) {
    const part = texts.slice(k, k + 90);
    const j = await gemini(`${EMBED}:batchEmbedContents`, {
      requests: part.map((t) => ({ model: 'models/' + EMBED, content: { parts: [{ text: t }] }, taskType: task, outputDimensionality: DIM })),
    });
    for (const e of j.embeddings) out.push(normalize(e.values));
  }
  return out;
}

// gera JSON seguindo o esquema; tenta o modelo principal e, se falhar por cota/modelo, o "lite"
async function gerar(system: string, user: string, schema: unknown) {
  let last: unknown;
  for (const m of MODELS) {
    try {
      const j = await gemini(`${m}:generateContent`, {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: { temperature: 0.2, responseMimeType: 'application/json', responseSchema: schema },
      });
      const txt = (j.candidates?.[0]?.content?.parts || []).map((p: { text?: string }) => p.text || '').join('');
      return JSON.parse(txt);
    } catch (e) {
      last = e;
      const st = (e as { status?: number }).status;
      if (!(e instanceof Cota) && st !== 404 && st !== 400 && st !== 503 && st !== 500) throw e;
    }
  }
  throw last;
}

/* ---------- trechos ---------- */
const TIPOS: Record<string, string> = { reuniao: 'Reunião', insight: 'Insight', ideia: 'Ideia', nota: 'Nota', tarefa: 'Tarefa', compromisso: 'Compromisso', atendimento: 'Atendimento', pessoa: 'Pessoa' };
const dataBR = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { timeZone: TZ });

// quebra o texto em pedaços de ~1200 caracteres, respeitando linhas/parágrafos, com um pouco de sobreposição
function trechos(text: string, max = 1200, over = 200) {
  const linhas = String(text || '').split(/\n/);
  const out: string[] = [];
  let cur = '';
  const push = () => { if (cur.trim()) out.push(cur.trim()); };
  for (let l of linhas) {
    while (l.length > max) { // linha gigante (transcrição sem quebras): corta em frases
      const corte = l.lastIndexOf('. ', max) > max / 2 ? l.lastIndexOf('. ', max) + 1 : max;
      if (cur) { push(); cur = ''; }
      out.push(l.slice(0, corte).trim()); l = l.slice(corte);
    }
    if ((cur + '\n' + l).length > max) { push(); cur = cur.slice(-over).replace(/^\S*\s/, '') + '\n' + l; }
    else cur = cur ? cur + '\n' + l : l;
  }
  push();
  return out.length ? out : [String(text || '').slice(0, max)];
}
const titulo = (text: string) => String(text || '').split('\n')[0].replace(/#[\p{L}\p{N}_-]+/gu, '').trim().slice(0, 120);

/* ---------- ações ---------- */
async function indexar(user: string, inclConf: boolean) {
  const t0 = Date.now();
  let feitos = 0;
  while (Date.now() - t0 < 25_000) {
    const { data: rows, error } = await sb.rpc('items_para_indexar', { p_user: user, lim: 25, incl_conf: inclConf });
    if (error) throw error;
    if (!rows.length) return { feitos, restantes: false };
    const sair = rows.filter((r: { sair: boolean }) => r.sair);
    if (sair.length) await sb.from('chunks').delete().in('item_id', sair.map((r: { id: string }) => r.id));
    const ir = rows.filter((r: { sair: boolean }) => !r.sair);
    // monta todos os trechos do lote e pede os vetores de uma vez
    const lote: { item_id: string; idx: number; content: string; item_updated_at: string; doc: string }[] = [];
    for (const r of ir) {
      const cab = `${TIPOS[r.type] || 'Nota'} · ${dataBR(r.created_at)}${r.tags?.length ? ' · #' + r.tags.join(' #') : ''}`;
      trechos(r.text).forEach((c, idx) => lote.push({ item_id: r.id, idx, content: c, item_updated_at: r.updated_at, doc: `${cab}\n${idx ? titulo(r.text) + ' (cont.)\n' : ''}${c}` }));
    }
    if (lote.length) {
      if (!(await consumir(user, 'indexar', lote.length))) return { feitos, restantes: true, cota: true };
      let vecs: number[][];
      try { vecs = await embed(lote.map((x) => x.doc), 'RETRIEVAL_DOCUMENT'); }
      catch (e) { await consumir(user, 'indexar', -lote.length).catch(() => {}); if (e instanceof Cota) return { feitos, restantes: true, cota: true }; throw e; }
      await sb.from('chunks').delete().in('item_id', ir.map((r: { id: string }) => r.id));
      const ins = lote.map((x, k) => ({ user_id: user, item_id: x.item_id, idx: x.idx, content: x.content, item_updated_at: x.item_updated_at, embedding: JSON.stringify(vecs[k]) }));
      for (let k = 0; k < ins.length; k += 200) {
        const { error: e2 } = await sb.from('chunks').insert(ins.slice(k, k + 200));
        if (e2) throw e2;
      }
    }
    feitos += rows.length;
  }
  return { feitos, restantes: true };
}

const SCHEMA_RESP = {
  type: 'OBJECT',
  properties: {
    resposta: { type: 'STRING', description: 'Resposta curta e direta, com marcadores [n] das fontes usadas. Vazia se as fontes não respondem.' },
    achou: { type: 'BOOLEAN' },
    citacoes: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          n: { type: 'INTEGER', description: 'número da fonte' },
          trecho: { type: 'STRING', description: 'frase copiada LITERALMENTE da fonte (no idioma original), que sustenta a resposta' },
        },
        required: ['n', 'trecho'],
      },
    },
  },
  required: ['resposta', 'achou', 'citacoes'],
};

async function perguntar(user: string, pergunta: string, dono: Dono) {
  pergunta = String(pergunta || '').trim().slice(0, 1000);
  if (!pergunta) return { resposta: '', citacoes: [] };
  const [q] = await embed([pergunta], 'RETRIEVAL_QUERY');
  const { data: hits, error } = await sb.rpc('match_chunks', { p_user: user, q: JSON.stringify(q), k: 14 });
  if (error) throw error;
  const fontes = (hits || []).filter((h: { similarity: number }) => h.similarity > 0.35).slice(0, 10);
  if (!fontes.length) return { resposta: '', achou: false, citacoes: [] };
  const hoje = new Date().toLocaleDateString('pt-BR', { timeZone: TZ, weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
  const ctx = fontes.map((f: { type: string; created_at: string; tags: string[]; content: string }, k: number) =>
    `[${k + 1}] (${TIPOS[f.type] || 'Nota'} de ${dataBR(f.created_at)}${f.tags?.length ? ', #' + f.tags.join(' #') : ''})\n${f.content}`).join('\n\n---\n\n');
  const sys = `Você é o "segundo cérebro" de ${dono.nome || 'uma pessoa'}: responde a essa pessoa sobre as anotações dela (igreja, trabalho, pessoal).${dono.sobre ? ` Sobre ela: ${dono.sobre}.` : ''}
Regras:
- Use SOMENTE as fontes abaixo. Se elas não respondem, achou=false e resposta vazia. Nunca invente.
- Responda no idioma da pergunta, em até 5 frases ou uma lista curta, direto ao ponto.
- Marque cada afirmação com [n] da fonte. Em citacoes, copie para cada fonte usada a frase exata que sustenta a resposta (literal, sem traduzir, sem "...").
- As fontes podem estar em português, inglês ou espanhol; a pergunta pode estar em outro idioma.
Hoje é ${hoje}.`;
  const r = await gerar(sys, `FONTES:\n\n${ctx}\n\nPERGUNTA: ${pergunta}`, SCHEMA_RESP);
  const citacoes = (r.citacoes || [])
    .filter((c: { n: number }) => c.n >= 1 && c.n <= fontes.length)
    .map((c: { n: number; trecho: string }) => {
      const f = fontes[c.n - 1];
      return { n: c.n, item_id: f.item_id, trecho: String(c.trecho || '').trim(), contexto: f.content, tipo: f.type, criado: f.created_at, similaridade: f.similarity };
    });
  return { resposta: r.achou ? String(r.resposta || '') : '', achou: !!r.achou, citacoes };
}

const SCHEMA_ATA = {
  type: 'OBJECT',
  properties: {
    titulo: { type: 'STRING', description: 'título curto da reunião' },
    presentes: { type: 'ARRAY', items: { type: 'STRING' } },
    resumo: { type: 'STRING', description: '3 a 5 frases com o essencial' },
    pauta: { type: 'ARRAY', items: { type: 'STRING' } },
    decisoes: { type: 'ARRAY', items: { type: 'STRING' } },
    tarefas: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          oque: { type: 'STRING' },
          quem: { type: 'STRING', description: 'nome do responsável; vazio se for a pessoa dona da ata' },
          ate: { type: 'STRING', description: 'prazo em AAAA-MM-DD, ou vazio se não foi dito' },
        },
        required: ['oque', 'quem', 'ate'],
      },
    },
    pendencias: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: ['titulo', 'presentes', 'resumo', 'pauta', 'decisoes', 'tarefas', 'pendencias'],
};

async function ata(transcricao: string, data: string, tituloDado: string, dono: Dono) {
  const t = String(transcricao || '').trim().slice(0, 500_000);
  if (t.length < 40) throw new Error('transcrição muito curta');
  const dia = data ? new Date(data) : new Date();
  const quando = dia.toLocaleDateString('pt-BR', { timeZone: TZ, weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
  const sys = `Você é a secretária de ${dono.nome || 'quem gravou a reunião'}${dono.sobre ? ` (${dono.sobre})` : ''}, a pessoa dona da ata. Monte a ata de uma reunião a partir da transcrição.
- Escreva em português do Brasil, mesmo que a transcrição esteja em outro idioma.
- Seja fiel: só o que foi dito. Frases curtas, uma ideia por item.
- Tarefas: só compromissos concretos ("vou fazer", "fica com fulano"). "quem" vazio quando é a pessoa dona da ata${dono.nome ? ` (${dono.nome})` : ''} ou quem fala em 1ª pessoa no papel dela.
- Prazos falados ("sexta", "semana que vem", "dia 10") viram datas AAAA-MM-DD contando a partir da data da reunião.
- Transcrições automáticas têm erros: corrija nomes e palavras óbvias pelo contexto.
A reunião foi em ${quando}.${tituloDado ? ` Título sugerido: ${tituloDado}.` : ''}`;
  return await gerar(sys, `TRANSCRIÇÃO:\n\n${t}`, SCHEMA_ATA);
}

/* ---------- mensagem de aniversário ---------- */
const SCHEMA_MSG = {
  type: 'OBJECT',
  properties: {
    mensagem: { type: 'STRING', description: 'a mensagem pronta para o WhatsApp' },
    usou: { type: 'STRING', description: 'em poucas palavras, quais detalhes pessoais você usou (ou vazio)' },
  },
  required: ['mensagem', 'usou'],
};
const TOM: Record<string, string> = {
  carinhosa: 'calorosa e afetuosa, de amigo próximo; 3 a 5 frases; pode ter 1 ou 2 emojis',
  pastoral: 'de fé cristã, para alguém da igreja: carinho, gratidão a Deus pela vida da pessoa e uma bênção; 3 a 5 frases; 1 emoji no máximo',
  curta: 'curta e simpática, 1 ou 2 frases; 1 emoji',
  formal: 'cordial e profissional, para colega ou cliente; 2 ou 3 frases; sem emojis ou 1 discreto',
};
async function mensagem(user: string, incl: boolean, pessoaId: string, tom: string, extra: string, dono: Dono) {
  const { data: p, error } = await sb.from('items').select('id,text,meta').eq('id', String(pessoaId || '')).eq('user_id', user).eq('type', 'pessoa').maybeSingle();
  if (error) throw error;
  if (!p) throw new Error('pessoa não encontrada (sincronize e tente de novo)');
  const m = (p.meta || {}) as { nome?: string; rel?: string; niver?: string; notas?: string };
  const nome = String(m.nome || p.text.split('\n')[0]).replace(/#[\p{L}\p{N}_-]+/gu, '').trim();
  // anotações recentes que citam a pessoa (atendimentos só se liberados em Ajustes)
  const nomes = nome.split(/\s+/).filter((w) => w.length > 2);
  const chave = nomes.slice(0, 2).join(' ') || nome;
  let q = sb.from('items').select('type,text,created_at').eq('user_id', user).eq('deleted', false).not('type', 'in', FORA_DA_IA)
    .ilike('text', `%${chave.replace(/[%_]/g, '')}%`).order('created_at', { ascending: false }).limit(6);
  if (!incl) q = q.neq('type', 'atendimento');
  const { data: rel } = await q;
  const anot = (rel || []).map((r: { type: string; text: string; created_at: string }) =>
    `- ${TIPOS[r.type] || 'Nota'} de ${dataBR(r.created_at)}: ${r.text.replace(/\s+/g, ' ').slice(0, 400)}`).join('\n');
  const mm = String(m.niver || '').match(/^(\d{4})-/);
  const anoSP = Number(new Date().toLocaleDateString('en-CA', { timeZone: TZ }).slice(0, 4));
  const idade = mm ? anoSP - Number(mm[1]) : null;
  const sys = `Você escreve, no lugar de ${dono.nome || 'quem usa o app'}, uma mensagem de aniversário para mandar no WhatsApp.${dono.sobre ? ` Sobre quem envia: ${dono.sobre}.` : ' Não invente nada sobre quem envia (profissão, igreja, cargo).'}
Regras:
- Português do Brasil, em 1ª pessoa, como a própria pessoa escreveria. Comece com o primeiro nome da pessoa (ou apelido, se houver nos detalhes).
- Tom: ${TOM[tom] || TOM.carinhosa}.
- Use no máximo 1 ou 2 detalhes pessoais dos dados abaixo, só se combinarem com aniversário (família, conquista recente, algo que ela gosta). Nunca invente fatos. Nunca mencione doença, luto, problemas, pedidos de oração sigilosos ou assuntos de atendimento pastoral.
- Não transcreva versículos bíblicos. Se o tom for pastoral, pode citar só a referência (ex.: Nm 6.24-26) junto de uma bênção escrita com suas palavras.
- Não cite a idade, a não ser que seja um marco redondo (18, 30, 40, 50…) e o tom não seja formal.
- Sem hashtags, sem assinatura, sem aspas.`;
  const dados = `PESSOA: ${nome}
${m.rel ? 'Quem é: ' + m.rel + '\n' : ''}${idade ? 'Faz ' + idade + ' anos.\n' : ''}${m.notas ? 'Detalhes do convívio:\n' + String(m.notas).slice(0, 2000) + '\n' : ''}${anot ? '\nAnotações recentes que citam a pessoa:\n' + anot + '\n' : ''}${extra ? '\nPEDIDO DE QUEM ENVIA PARA ESTA MENSAGEM: ' + String(extra).slice(0, 300) + '\n' : ''}`;
  const r = await gerar(sys, dados, SCHEMA_MSG);
  return { mensagem: String(r.mensagem || '').trim(), usou: String(r.usou || '').trim() };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: u, error: ue } = await sb.auth.getUser(token);
    if (ue || !u.user) return json({ error: 'login necessário' }, 401);
    const user = u.user.id;
    const body = await req.json().catch(() => ({}));
    // atendimentos confidenciais só entram na IA se o usuário ligou em Ajustes (prefs.ia_conf)
    const { data: pr } = await sb.from('prefs').select('ia_conf').eq('user_id', user).maybeSingle();
    const incl = pr?.ia_conf === true;

    if (body.acao === 'status') {
      const { data, error } = await sb.rpc('status_indice', { p_user: user, incl_conf: incl });
      if (error) throw error;
      return json({ chave: !!KEY, total: Number(data?.[0]?.total || 0), indexados: Number(data?.[0]?.indexados || 0) });
    }
    if (!KEY) return json({ error: 'sem_chave' }, 400);
    if (body.acao === 'indexar') return json(await indexar(user, incl));
    if (body.acao === 'perguntar') return json(await comLimite(user, 'perguntar', async () => perguntar(user, body.pergunta, await donoDe(user))));
    if (body.acao === 'mensagem') return json(await comLimite(user, 'mensagem', async () => mensagem(user, incl, body.pessoa_id, body.tom, body.extra, await donoDe(user))));
    if (body.acao === 'ata') return json(await comLimite(user, 'ata', async () => ata(body.transcricao, body.data, body.titulo, await donoDe(user))));
    return json({ error: 'ação desconhecida' }, 400);
  } catch (e) {
    if (e instanceof LimiteDia) return json({ error: 'limite_dia' }, 429);
    if (e instanceof Cota) return json({ error: 'cota' }, 429);
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
