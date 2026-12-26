/* Segundo Cérebro — Pessoas + aniversários
   Cada pessoa é um registro type='pessoa'. Os dados estruturados ficam em it.meta:
     { nome, chamar: nome usado na mensagem, tipo: 'casal' (aniversário de casamento), rel, niver: 'MM-DD' ou 'AAAA-MM-DD', tel, notas, area, avisar,
       parabens: ano da última mensagem enviada, grupo: para onde vai a mensagem (GRUPOS), resp: com quem falar (crianças), semIA: fica fora da busca com IA }
   O texto (it.text) é gerado a partir do meta para a busca e a IA. O telefone NÃO entra no texto (não vai para a IA). */

const NIVER_CORES = { hoje: 'var(--brand)', breve: 'var(--neutro)' };

/* ---------- datas de aniversário ---------- */
function niverParts(niver) {
  const m = String(niver || '').match(/^(?:(\d{4})-)?(\d{2})-(\d{2})$/);
  return m ? { ano: m[1] ? +m[1] : null, mes: +m[2], dia: +m[3] } : null;
}
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
// próxima ocorrência (0h local), contando hoje
function nextNiver(niver, from = Date.now()) {
  const p = niverParts(niver); if (!p) return null;
  const t0 = sod(from), y = new Date(from).getFullYear();
  const at = (yy) => { const d = p.mes === 2 && p.dia === 29 && !isLeap(yy) ? 28 : p.dia; return new Date(yy, p.mes - 1, d).getTime(); };
  let t = at(y); if (t < t0) t = at(y + 1);
  return t;
}
const diasAte = (niver) => { const t = nextNiver(niver); return t == null ? null : Math.round((t - sod()) / DAY); };
// idade que a pessoa faz no próximo aniversário
function idadeFaz(niver) {
  const p = niverParts(niver); if (!p || !p.ano) return null;
  return new Date(nextNiver(niver)).getFullYear() - p.ano;
}
const fmtNiver = (niver) => { const p = niverParts(niver); return p ? `${String(p.dia).padStart(2, '0')}/${String(p.mes).padStart(2, '0')}${p.ano ? '/' + p.ano : ''}` : ''; };
const quandoNiver = (n) => (n === 0 ? 'hoje' : n === 1 ? 'amanhã' : `em ${n} dias`);
// entende 12/03, 12/03/1980, 1980-03-12, 12-03
function parseNiverInput(s) {
  s = String(s || '').trim(); if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return mkNiver(+m[3], +m[2], +m[1]);
  m = s.match(/^(\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{2,4}))?$/);
  if (m) { let y = m[3] ? +m[3] : null; if (y && y < 100) y += y > (new Date().getFullYear() % 100) ? 1900 : 2000; return mkNiver(+m[1], +m[2], y); }
  return undefined; // inválido
}
function mkNiver(d, mo, y) {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return undefined;
  if (d > new Date(2000, mo, 0).getDate()) return undefined;
  if (y && (y < 1900 || y > new Date().getFullYear())) return undefined;
  const mmdd = `${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return y ? `${y}-${mmdd}` : mmdd;
}

/* ---------- telefone → WhatsApp ---------- */
function waNumero(tel) {
  let d = String(tel || '').replace(/\D/g, '');
  if (!d) return '';
  d = d.replace(/^0+/, '');
  if (d.length === 10 || d.length === 11) d = '55' + d; // número do Brasil sem o 55
  return d.length >= 12 ? d : '';
}
const waLink = (tel, texto) => (waNumero(tel) ? `https://wa.me/${waNumero(tel)}` : 'https://wa.me/') + (texto ? '?text=' + encodeURIComponent(texto) : '');

/* ---------- para onde vai a mensagem ----------
   'auto' decide pela idade que a pessoa faz: até 12 fala com os pais, 13 a 17 no grupo de jovens, o resto no grupo da igreja.
   Quem não tem grupo (cadastro antigo) recebe direto, como sempre foi. A função "lembretes" usa a mesma regra. */
const GRUPOS = { direto: 'Direto para a pessoa', auto: 'Automático, pela idade', igreja: 'Grupo da igreja', jovens: 'Grupo de jovens', pais: 'Falar com os pais' };
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const isCasal = (m) => m.tipo === 'casal';
function destinoDe(m) {
  if (m.grupo !== 'auto') return GRUPOS[m.grupo] ? m.grupo : 'direto';
  const i = isCasal(m) || !m.niver ? null : idadeFaz(m.niver);
  return i == null || i >= 18 ? 'igreja' : i >= 13 ? 'jovens' : 'pais';
}
const chamarDe = (m) => (m.chamar || '').trim() || (isCasal(m) ? m.nome : primeiroNome(m.nome));
const juntarNomes = (l, fim = ' e ') => (l.length > 1 ? l.slice(0, -1).join(', ') + fim + l[l.length - 1] : l[0] || '');
const festaDe = (m) => (isCasal(m) ? 'Casamento' : 'Aniversário');
const icFesta = (m) => `<i class="ic i-${isCasal(m) ? 'heart' : 'cake'}"></i>`;
const fazAnos = (m) => { const i = m.niver ? idadeFaz(m.niver) : null; return !i ? '' : isCasal(m) ? `${i} ano${i === 1 ? '' : 's'} de casados` : `faz ${i}`; };
const foiEnviada = (m) => m.parabens === new Date().getFullYear();
// quem entra na mesma mensagem: mesmo dia, mesmo tipo e mesmo grupo (no grupo, uma mensagem só para todos)
function mesmaMensagem(it) {
  const m = metaP(it), g = destinoDe(m);
  if (!m.niver || (g !== 'igreja' && g !== 'jovens')) return [it];
  const n = diasAte(m.niver);
  return [it, ...pessoasTodas().filter((o) => { const x = metaP(o); return o.id !== it.id && x.niver && x.avisar !== false && diasAte(x.niver) === n && isCasal(x) === isCasal(m) && destinoDe(x) === g && foiEnviada(x) === foiEnviada(m); })];
}

/* ---------- registro ---------- */
const pessoasTodas = () => items.filter((i) => i.type === 'pessoa');
const pessoas = () => vis().filter((i) => i.type === 'pessoa');
const metaP = (it) => it.meta || {};
const nomeP = (it) => metaP(it).nome || rawTitle(it);
function textoPessoa(m) {
  const linhas = [`${m.nome} #pessoa #${m.area || 'pessoal'}`];
  if (m.rel) linhas.push('Quem é: ' + m.rel);
  if (m.niver) linhas.push((isCasal(m) ? '💍 Casamento: ' : '🎂 Aniversário: ') + fmtNiver(m.niver));
  if (m.notas) linhas.push('', m.notas);
  return linhas.join('\n');
}
async function salvarPessoa(it, m) {
  const now = Date.now();
  const novo = it ? { ...it } : { id: uid(), type: 'pessoa', createdAt: now, due: null, status: null, notified: false, snoozes: 0 };
  novo.meta = { ...(it ? it.meta || {} : {}), ...m };
  novo.text = textoPessoa(novo.meta);
  novo.tags = tagsOf(novo.text);
  novo.updatedAt = now;
  await dbPut(novo);
  return novo;
}
// registros que citam a pessoa pelo nome
function citacoesDe(it) {
  const n = norm(nomeP(it)).trim(); if (n.length < 3) return [];
  const primeiro = n.split(/\s+/)[0];
  const doisNomes = n.split(/\s+/).slice(0, 2).join(' ');
  return vis().filter((i) => i.id !== it.id && i.type !== 'pessoa' && !(isConf(i) && !confOpen()))
    .filter((i) => { const t = norm(i.text); return t.includes(n) || (doisNomes !== primeiro && t.includes(doisNomes)); })
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 8);
}

/* ---------- linhas e seções ---------- */
function personRowHTML(it) {
  const m = metaP(it), n = m.niver ? diasAte(m.niver) : null;
  const faz = fazAnos(m), g = destinoDe(m);
  const hoje = n === 0;
  const meta = m.niver
    ? `<span class="time" style="${hoje ? 'color:var(--brand-ink)' : ''}">${icFesta(m)} ${fmtNiver(m.niver).slice(0, 5)} · ${quandoNiver(n)}${faz ? ` · ${faz}` : ''}</span>`
    : '<span>sem aniversário</span>';
  return `<div class="row a-${m.area || 'pessoal'}">
    <span class="ico">${isCasal(m) || hoje ? icFesta(m) : TYPES.pessoa.icon}</span>
    <div class="main" data-act="pessoa" data-id="${it.id}">
      <div class="title">${esc(nomeP(it))}</div>
      <div class="meta">${meta}${g === 'direto' ? '' : `<span>${g === 'pais' && m.resp ? 'Falar com ' + esc(m.resp) : GRUPOS[g]}</span>`}${m.rel ? `<span>${esc(m.rel)}</span>` : ''}</div>
    </div>
    ${hoje ? `<button class="mini-btn" data-act="niver" data-id="${it.id}">${foiEnviada(m) ? '<i class="ic i-circle-check"></i> enviada' : '<i class="ic i-message-circle"></i> Mensagem'}</button>` : ''}
  </div>`;
}

// junta as pessoas em mensagens: cada item da lista é uma mensagem a mandar
function mensagensDe(ps) {
  const out = [], vistos = new Set(), ids = new Set(ps.map((p) => p.id));
  for (const p of ps) { if (vistos.has(p.id)) continue; const l = mesmaMensagem(p).filter((x) => ids.has(x.id) && !vistos.has(x.id)); l.forEach((x) => vistos.add(x.id)); out.push(l); }
  return out;
}
/* evento de aniversário da agenda que já está em Pessoas: some da agenda do app (no Google nada muda).
   Só esconde evento de dia inteiro, na mesma data e quando todos os nomes do título são conhecidos; na dúvida, mostra. */
const NIVER_RE = /\b(aniversarios?|aniversariantes?|niver|bodas|birthday|casamento)\b/;
const NIVER_SOLTAS = new Set('aniversario aniversarios aniversariante aniversariantes niver bodas birthday happy casamento casal feliz parabens dia de da do das dos e a o pr pra pastor irmao irma dona seu anos'.split(' '));
function niverRepetido(e, t0) {
  const t = norm(e.titulo || ''); if (!e.diaTodo || !NIVER_RE.test(t)) return false;
  const doDia = pessoasTodas().map(metaP).filter((m) => m.niver && nextNiver(m.niver, t0) === t0 && isCasal(m) === /\bcasamento\b|\bbodas\b/.test(t));
  const nomes = doDia.flatMap((m) => norm(`${m.nome} ${m.chamar || ''}`).split(/[^a-z]+/)).filter(Boolean);
  const alvo = t.split(/[^a-z]+/).filter((w) => w && !NIVER_SOLTAS.has(w));
  return alvo.length > 0 && alvo.every((w) => nomes.some((n) => n === w || (w.length > 3 && n.endsWith(w))));
}
// tela Hoje: aniversários de hoje (destaque) e dos próximos 7 dias
const proximosNivers = () => pessoas().filter((p) => metaP(p).niver).map((p) => ({ p, n: diasAte(metaP(p).niver) })).filter((x) => x.n <= 7).sort((a, b) => a.n - b.n);
function niverSection() {
  const ps = proximosNivers();
  if (!ps.length) return '';
  const hoje = ps.filter((x) => x.n === 0), breve = ps.filter((x) => x.n > 0);
  const cards = mensagensDe(hoje.map((x) => x.p)).map((l) => {
    const m = metaP(l[0]), g = destinoDe(m), ok = foiEnviada(m), faz = l.length === 1 ? fazAnos(m) : '';
    const onde = g === 'pais' ? `Falar com ${esc(m.resp || 'os pais')}` : g === 'direto' ? 'Toque para revisar a mensagem e mandar no WhatsApp' : `Uma mensagem no ${GRUPOS[g].toLowerCase()}`;
    return `<button class="meetcard" data-act="${ok ? 'pessoa' : 'niver'}" data-id="${l[0].id}">
      <span class="ico">${icFesta(m)}</span>
      <div><b>${isCasal(m) ? 'Casamento hoje' : 'Hoje'}: ${esc(juntarNomes(l.map(nomeP), isCasal(m) ? ' · ' : ' e '))}${faz ? ` · ${faz}` : ''}</b>
      <span>${ok ? '<i class="ic i-circle-check"></i> Mensagem enviada' : '<i class="ic i-message-circle"></i> ' + onde}</span></div></button>`;
  }).join('');
  const lista = breve.length ? `<div class="list">${breve.map(({ p }) => personRowHTML(p)).join('')}</div>` : '';
  return `<section id="sec-niver"><h2>Aniversários</h2>${cards}${lista}</section>`;
}

// lista grande: separa por mês, começando pelo mais próximo
function porMes(ps) {
  if (ps.length < 13) return `<div class="list">${ps.map(personRowHTML).join('')}</div>`;
  let mes = '', html = '';
  for (const p of ps) {
    const d = new Date(nextNiver(metaP(p).niver)), k = d.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    if (k !== mes) { html += `${mes ? '</div>' : ''}<p class="hint mesniver">${k[0].toUpperCase() + k.slice(1)}</p><div class="list">`; mes = k; }
    html += personRowHTML(p);
  }
  return html + '</div>';
}
// aba Tudo → filtro Pessoas
let pessoaBusca = '';
function renderPessoas(chipsHTML) {
  const todas = pessoas(), casais = todas.filter((p) => isCasal(metaP(p))).length;
  const q = norm(pessoaBusca).trim();
  const filt = q ? todas.filter((p) => norm(p.text).includes(q)) : todas;
  const com = filt.filter((p) => metaP(p).niver).sort((a, b) => diasAte(metaP(a).niver) - diasAte(metaP(b).niver));
  const sem = filt.filter((p) => !metaP(p).niver).sort((a, b) => nomeP(a).localeCompare(nomeP(b), 'pt-BR'));
  return `
  <header class="top"><h1>Pessoas<small>${plural(todas.length - casais, 'pessoa', 'pessoas')}${casais ? ` · ${plural(casais, 'casal', 'casais')}` : ''} · ${todas.filter((p) => metaP(p).niver).length} com data</small></h1>${engrenagem()}</header>
  ${areaBar()}
  <div class="chips">${chipsHTML}</div>
  <div class="row2" style="margin:var(--e3) 0"><button class="big" data-act="novapessoa"><i class="ic i-plus"></i> Pessoa</button><button class="big ghost" data-act="vcf"><i class="ic i-contact"></i> Importar lista</button></div>
  ${todas.length > 6 ? `<div class="searchbox"><span class="mag"><i class="ic i-search"></i></span><input id="pq" type="search" autocomplete="off" placeholder="Buscar pessoa…" value="${esc(pessoaBusca)}"></div>` : ''}
  ${com.length ? `<section><h2><span class="dot" style="background:${NIVER_CORES.breve}"></span>Próximos aniversários</h2>${porMes(com)}</section>` : ''}
  ${sem.length ? `<section><h2>Sem data de aniversário</h2><div class="list">${sem.map(personRowHTML).join('')}</div></section>` : ''}
  ${!todas.length ? '<div class="empty" style="margin-top:var(--e4)">Ninguém cadastrado ainda.<br>Toque em <b><i class="ic i-plus"></i> Pessoa</b> ou importe seus contatos (.vcf) ou uma lista (.csv) para trazer os aniversários.</div>' : ''}
  <input type="file" id="vcfFile" accept=".vcf,.csv,text/vcard,text/x-vcard,text/csv,text/comma-separated-values,application/vnd.ms-excel" class="hidden">`;
}
function mountPessoas() {
  const pq = $('#pq');
  if (pq) pq.addEventListener('input', () => { pessoaBusca = pq.value; clearTimeout(mountPessoas.t); mountPessoas.t = setTimeout(() => { render(); const n = $('#pq'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 200); });
  const f = $('#vcfFile');
  if (f) f.onchange = async () => { const file = f.files[0]; f.value = ''; if (file) openVcfImport(await file.text()); };
}

/* ---------- ficha da pessoa ---------- */
function openPerson(id, prefill = {}) {
  const it = id ? items.find((i) => i.id === id) : null;
  const m = it ? { ...metaP(it) } : { nome: prefill.nome || '', area: defaultArea(), avisar: true };
  if (it && !m.nome) m.nome = rawTitle(it);
  const cit = it ? citacoesDe(it) : [];
  const n = m.niver ? diasAte(m.niver) : null, faz = fazAnos(m);
  openSheet(`
    <h3>${isCasal(m) ? icFesta(m) : TYPES.pessoa.icon} ${it ? esc(m.nome) : 'Nova pessoa'}</h3>
    ${m.niver ? `<p class="hint" style="margin-top:-4px">${icFesta(m)} ${fmtNiver(m.niver)} · ${quandoNiver(n)}${faz ? ` · ${faz}` : ''}</p>` : ''}
    <div class="pform">
      <div class="chips" id="pTipo">${[['', 'user-round', 'Pessoa'], ['casal', 'heart', 'Casal']].map(([k, i, l]) => `<button class="chip ${k === (m.tipo || '') ? 'on' : ''}" data-k="${k}"><i class="ic i-${i}"></i> ${l}</button>`).join('')}</div>
      <label>Nome<input id="pNome" type="text" value="${esc(m.nome)}" placeholder="Nome e sobrenome" autocomplete="off"></label>
      <label>Como chamar na mensagem<input id="pChamar" type="text" value="${esc(m.chamar || '')}" autocomplete="off"></label>
      <label>Quem é<input id="pRel" type="text" value="${esc(m.rel || '')}" placeholder="ex.: irmã da igreja, colega da Frame, sogra"></label>
      <div class="row2">
        <label><span id="pNvRot"></span><input id="pNiver" type="text" inputmode="numeric" value="${esc(fmtNiver(m.niver))}" placeholder="dd/mm ou dd/mm/aaaa"></label>
        <label><i class="ic i-smartphone"></i> WhatsApp<input id="pTel" type="tel" value="${esc(m.tel || '')}" placeholder="(81) 9…"></label>
      </div>
      <div class="chips" id="pArea">${Object.entries(AREAS).map(([k, a]) => `<button class="chip ${k === (m.area || 'pessoal') ? 'on' : ''}" data-k="${k}">${a.icon} ${a.label}</button>`).join('')}</div>
      <label>Mandar a mensagem para<select id="pGrupo">${Object.entries(GRUPOS).map(([k, l]) => `<option value="${k}" ${k === (m.grupo || 'direto') ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label id="pRespL">Falar com<input id="pResp" type="text" value="${esc(m.resp || '')}" placeholder="ex.: nome dos pais ou da avó" autocomplete="off"></label>
      <label>Convívio e detalhes<textarea class="cap" id="pNotas" style="min-height:120px" placeholder="Família, filhos, gostos, como se conheceram, pedidos de oração, última conversa…">${esc(m.notas || '')}</textarea></label>
      <label class="toggle"><input type="checkbox" id="pAvisar" ${m.avisar !== false ? 'checked' : ''}><span><i class="ic i-bell"></i> Avisar no aniversário<small>às 8h, com a mensagem pronta para revisar</small></span></label>
      <label class="toggle"><input type="checkbox" id="pIA" ${m.semIA ? '' : 'checked'}><span><i class="ic i-sparkles"></i> Usar na busca com IA<small>desligado: nome, data e detalhes ficam fora da IA</small></span></label>
    </div>
    <button class="big" id="pSave">Salvar</button>
    ${it ? `<div class="row2" style="margin-top:var(--e2)">
      <button class="big ghost" id="pMsg"><i class="ic i-cake"></i> Parabéns</button>
      <a class="big ghost" id="pWa" href="${waLink(m.tel)}" target="_blank" rel="noopener" style="text-align:center;text-decoration:none"><i class="ic i-message-circle"></i> WhatsApp</a></div>` : ''}
    ${cit.length ? `<p class="hint" style="margin:var(--e4) 2px var(--e2)">Registros que citam ${esc(m.nome.split(' ')[0])}:</p>${listHTML(cit)}` : ''}
    ${it ? '<button class="big danger" id="pDel">Excluir pessoa</button>' : ''}`, (s) => {
    let area = m.area || 'pessoal', tipo = m.tipo || '';
    const pintar = () => {
      const c = tipo === 'casal', g = $('#pGrupo', s).value;
      $('#pNvRot', s).innerHTML = c ? '<i class="ic i-heart"></i> Casamento' : '<i class="ic i-cake"></i> Aniversário';
      $('#pNome', s).placeholder = c ? 'ex.: Rogério e Amanda' : 'Nome e sobrenome';
      $('#pChamar', s).placeholder = chamarDe({ nome: $('#pNome', s).value.trim(), tipo }) || (c ? 'os dois nomes' : 'primeiro nome');
      $('#pRespL', s).classList.toggle('hidden', !(g === 'pais' || (g === 'auto' && !c)));
    };
    $('#pTipo', s).onclick = (e) => { const b = e.target.closest('.chip'); if (!b) return; tipo = b.dataset.k; s.querySelectorAll('#pTipo .chip').forEach((c) => c.classList.toggle('on', c === b)); pintar(); };
    $('#pGrupo', s).onchange = pintar; $('#pNome', s).addEventListener('input', pintar); pintar();
    $('#pArea', s).onclick = (e) => { const b = e.target.closest('.chip'); if (!b) return; area = b.dataset.k; s.querySelectorAll('#pArea .chip').forEach((c) => c.classList.toggle('on', c === b)); };
    const coletar = () => {
      const nome = $('#pNome', s).value.trim();
      if (!nome) { $('#pNome', s).focus(); toast('Escreva o nome'); return null; }
      const nv = parseNiverInput($('#pNiver', s).value);
      if (nv === undefined) { $('#pNiver', s).focus(); toast('Data inválida — use dd/mm ou dd/mm/aaaa'); return null; }
      return { nome, rel: $('#pRel', s).value.trim(), niver: nv || null, tel: $('#pTel', s).value.trim(), notas: $('#pNotas', s).value.trim(), area, avisar: $('#pAvisar', s).checked,
        tipo, chamar: $('#pChamar', s).value.trim(), grupo: $('#pGrupo', s).value, resp: $('#pResp', s).value.trim(), semIA: !$('#pIA', s).checked };
    };
    $('#pSave', s).onclick = async () => {
      const v = coletar(); if (!v) return;
      const dup = !it && pessoas().find((p) => norm(nomeP(p)) === norm(v.nome) && isCasal(metaP(p)) === isCasal(v));
      if (dup && !confirm(`Já existe “${nomeP(dup)}”. Criar outra pessoa com o mesmo nome?`)) return;
      await salvarPessoa(it, v); closeSheet(); await refresh(); toast(it ? 'Atualizado' : 'Pessoa salva');
    };
    const msg = $('#pMsg', s); if (msg) msg.onclick = async () => { const v = coletar(); if (!v) return; const novo = await salvarPessoa(it, v); await refresh(); openBdayMsg(novo.id); };
    const wa = $('#pWa', s); if (wa) wa.onclick = () => { const t = $('#pTel', s).value.trim(); wa.href = waLink(t); };
    const del = $('#pDel', s); if (del) del.onclick = async () => {
      const copy = { ...it };
      await dbDel(it.id); closeSheet(); await refresh();
      toast('Pessoa excluída', 'Desfazer', async () => { await dbPut({ ...copy, deleted: false }); refresh(); });
    };
    if (!it) setTimeout(() => $('#pNome', s).focus(), 250);
  });
}

/* ---------- modelos de mensagem ----------
   Um para cada situação. Editado por você, fica num registro type='modelo' com meta.uso (sincroniza como as mensagens prontas).
   Variáveis: {pessoa} como chamar (ou os nomes, se houver mais de um), {responsavel} com quem falar, {saudacao} e {nome} (o seu, de Meus dados). */
const MODELOS_NIVER = {
  niver: { nome: 'Direto para a pessoa', titulo: 'Parabéns de aniversário', ex: ['Ana'], texto: `{saudacao}, {pessoa}! 🎂

Feliz aniversário! Louvo a Deus pela sua vida e por mais este ano que ele lhe concedeu.

“Este é o dia que o SENHOR fez; exultemos e alegremo-nos nele.” (Salmo 118.24, NAA)

Minha oração é que o Senhor renove as suas forças, guarde a sua família e faça você crescer na graça e no conhecimento de Jesus Cristo.

Um abraço!` },
  'niver-grupo': { nome: 'Aniversário no grupo', titulo: 'Aniversário no grupo', ex: ['Ana', 'Pedro'], texto: `{saudacao}! 🎂

Hoje celebramos a vida de {pessoa}!

Louvamos a Deus por mais um ano que ele concedeu. Que o Senhor renove as forças, guarde a família e abençoe cada dia deste novo ano.

“Este é o dia que o SENHOR fez; exultemos e alegremo-nos nele.” (Salmo 118.24, NAA)

Feliz aniversário! 🎉` },
  'niver-casal': { nome: 'Casamento', titulo: 'Aniversário de casamento', ex: ['Ana e Pedro'], texto: `{saudacao}! 💍

Hoje celebramos o casamento de {pessoa}!

Louvamos a Deus pela família que ele tem edificado. Que o Senhor renove o amor, a alegria e a parceria a cada dia.

Feliz aniversário de casamento!` },
  'niver-pais': { nome: 'Criança (para os pais)', titulo: 'Aniversário de criança', ex: ['Ana'], texto: `{saudacao}, {responsavel=família}! 🎂

Hoje é dia de festa: parabéns pelo aniversário de {pessoa}!

Louvo a Deus por essa vida. Que ele guarde e abençoe cada passo, e dê sabedoria à família nesta caminhada.

Um abraço!` },
};
const usoNiver = (m) => { const g = destinoDe(m); return isCasal(m) ? 'niver-casal' : g === 'pais' ? 'niver-pais' : g === 'direto' ? 'niver' : 'niver-grupo'; };
const modeloNiverItem = (uso = 'niver') => cfgItems.filter((i) => i.type === 'modelo' && i.meta?.uso === uso).sort((a, b) => b.updatedAt - a.updatedAt)[0];
const modeloNiver = (uso = 'niver') => modeloNiverItem(uso)?.meta?.texto || MODELOS_NIVER[uso].texto;
// "Pr. João Silva" → "Pr. João"; "Ana Paula Souza" → "Ana"
function primeiroNome(nome) {
  const p = String(nome || '').trim().split(/\s+/);
  return p.length > 1 && /^(pr|pra|pastor|pastora|dr|dra|dona|seu|sr|sra|irm[ãa]o?|ir|tio|tia|prof|profa)\.?$/i.test(p[0]) ? p[0] + ' ' + p[1] : p[0] || '';
}
// ms: a pessoa, ou todas as que entram na mesma mensagem
function textoNiver(modelo, ms) {
  ms = [].concat(ms);
  const auto = { ...autoVars(), pessoa: juntarNomes(ms.map(chamarDe), ms.length > 1 && isCasal(ms[0]) ? ' e de ' : ' e '), responsavel: (ms[0].resp || '').replace(/\s*\([^)]*\)/g, '').trim() }; // "Marta (avó)" → "Marta"
  let t = String(modelo);
  if (!auto.nome) t = t.replace(/,?\s*\{nome\}\s*$/i, '!'); // sem "Meus dados": termina em "Um abraço!"
  return t.replace(VAR_RE, (_, k, padrao) => { return auto[semAcento(k)] || padrao || ''; }).trim();
}
function openModeloNiver(depois, uso = 'niver') {
  const cur = modeloNiverItem(uso), M = MODELOS_NIVER[uso], ex = M.ex.map((nome) => ({ nome, chamar: nome, resp: 'Marta e João', tipo: uso === 'niver-casal' ? 'casal' : '' }));
  openSheet(`<h3><i class="ic i-${uso === 'niver-casal' ? 'heart' : 'cake'}"></i> Modelos de aniversário</h3>
    <div class="chips" id="nvUso">${Object.entries(MODELOS_NIVER).map(([k, v]) => `<button class="chip ${k === uso ? 'on' : ''}" data-k="${k}">${v.nome}</button>`).join('')}</div>
    <p class="hint">O nome entra sozinho no lugar de <b>{pessoa}</b>.${uso === 'niver-pais' ? ' Os pais, no lugar de <b>{responsavel}</b>.' : ''}</p>
    <textarea class="cap" id="nvTx" style="min-height:220px">${esc(modeloNiver(uso))}</textarea>
    <div class="chips" id="nvVars">${[['pessoa', uso === 'niver-casal' ? 'Nome do casal' : 'Nome da pessoa'], ...(uso === 'niver-pais' ? [['responsavel', 'Pais']] : []), ['saudacao', 'Bom dia / Boa tarde'], ['nome', 'Meu nome']].map(([k, l]) => `<button class="chip" data-v="${k}"><i class="ic i-plus"></i> ${l}</button>`).join('')}</div>
    <p class="hint" style="margin-top:var(--e3)">Como fica:</p>
    <div class="quote" id="nvPrev" style="white-space:pre-wrap;font-style:normal"></div>
    <button class="big" id="nvSalvar">Salvar modelo</button>
    <button class="big ghost" id="nvOrig">Voltar ao texto original</button>`, (s) => {
    const tx = $('#nvTx', s);
    const pintar = () => { $('#nvPrev', s).textContent = textoNiver(tx.value, ex); };
    tx.addEventListener('input', pintar); pintar();
    $('#nvUso', s).onclick = (e) => {
      const b = e.target.closest('.chip'); if (!b || b.dataset.k === uso) return;
      if (tx.value.trim() !== modeloNiver(uso).trim() && !confirm('Você mudou este modelo e ainda não salvou. Trocar mesmo assim?')) return;
      openModeloNiver(depois, b.dataset.k);
    };
    $('#nvVars', s).onclick = (e) => { const b = e.target.closest('[data-v]'); if (!b) return; tx.setRangeText(`{${b.dataset.v}}`, tx.selectionStart, tx.selectionEnd, 'end'); tx.focus(); pintar(); };
    $('#nvOrig', s).onclick = () => { tx.value = M.texto; pintar(); toast('Texto original de volta. Toque em Salvar.'); };
    $('#nvSalvar', s).onclick = async () => {
      const texto = tx.value.trim(); if (!texto) { toast('Escreva a mensagem'); return; }
      const meta = { emoji: '🎂', titulo: M.titulo, uso, texto, tel: '' };
      await dbPut(cur ? { ...cur, meta, updatedAt: Date.now() } : novoRegistro('modelo', '🎂 Mensagem pronta: ' + M.titulo, meta));
      closeSheet(); await refresh(); toast('Modelo salvo'); if (depois) setTimeout(depois, 450);
    };
  });
}
// Mensagens prontas → Parabéns: escolhe para quem
function openEscolherAniversariante() {
  const ps = items.filter((i) => i.type === 'pessoa' && metaP(i).niver).sort((a, b) => diasAte(metaP(a).niver) - diasAte(metaP(b).niver)).slice(0, 10);
  openSheet(`<h3><i class="ic i-cake"></i> Parabéns para quem?</h3>
    ${ps.length ? `<div class="list">${ps.map((p) => `<button class="row" style="width:100%;text-align:left;--c:${diasAte(metaP(p).niver) === 0 ? NIVER_CORES.hoje : NIVER_CORES.breve}" data-act="niver" data-id="${p.id}"><span class="ico">${icFesta(metaP(p))}</span>
      <span class="main"><b class="title" style="display:block">${esc(nomeP(p))}</b><span class="meta">${fmtNiver(metaP(p).niver).slice(0, 5)} · ${quandoNiver(diasAte(metaP(p).niver))}</span></span></button>`).join('')}</div>`
    : '<div class="empty">Ninguém com aniversário cadastrado ainda.</div>'}
    <button class="big ghost" data-act="novapessoa" style="margin-top:var(--e3)"><i class="ic i-plus"></i> Cadastrar pessoa</button>`);
}

/* ---------- mensagem de aniversário: sai do modelo padrão; a IA só escreve se você pedir ---------- */
const TONS = [['carinhosa', '<i class="ic i-heart"></i> IA carinhosa'], ['pastoral', '<i class="ic i-hand-heart"></i> IA pastoral'], ['curta', '<i class="ic i-zap"></i> IA curta'], ['formal', '<i class="ic i-briefcase"></i> IA formal']];
function openBdayMsg(id) {
  const it = items.find((i) => i.id === id); if (!it) return;
  const m = metaP(it), todos = mesmaMensagem(it), g = destinoDe(m), uso = usoNiver(m), noGrupo = g === 'igreja' || g === 'jovens';
  let tom = 'modelo', gerando = false;
  const faz = todos.length === 1 ? fazAnos(m) : '', n = m.niver ? diasAte(m.niver) : null, tel = noGrupo ? '' : m.tel;
  const titulo = isCasal(m) ? 'Casamento de ' + juntarNomes(todos.map(nomeP), ' e de ') : g === 'pais' ? 'Aniversário de ' + m.nome : 'Mensagem para ' + juntarNomes(todos.map(nomeP));
  const rodape = noGrupo ? `O WhatsApp abre para você escolher o grupo. <b>Para marcar:</b> apague o nome, digite @ e escolha ${todos.length > 1 || isCasal(m) ? 'cada pessoa' : esc(m.nome)} na lista.`
    : waNumero(tel) ? `Abre a conversa${g === 'pais' && m.resp ? ' com ' + esc(m.resp) : ''} com a mensagem pronta. Você confere e toca em enviar lá.`
    : `Sem número cadastrado: o WhatsApp vai pedir para escolher ${g === 'pais' && m.resp ? 'o contato de ' + esc(m.resp) : 'o contato'}.`;
  openSheet(`
    <h3>${icFesta(m)} ${esc(titulo)}</h3>
    <p class="hint" style="margin-top:-4px">${m.niver ? `${fmtNiver(m.niver).slice(0, 5)} · ${quandoNiver(n)}${faz ? ` · ${faz}` : ''}` : 'sem data de aniversário'}${g === 'direto' ? '' : ' · ' + (g === 'pais' && m.resp ? 'Falar com ' + esc(m.resp) : GRUPOS[g])}${m.rel ? ' · ' + esc(m.rel) : ''}</p>
    <div class="chips ${uso === 'niver' ? '' : 'hidden'}" id="mTom">${[['modelo', '<i class="ic i-file-text"></i> Meu modelo'], ...TONS].map(([k, l]) => `<button class="chip ${k === tom ? 'on' : ''}" data-k="${k}">${l}</button>`).join('')}</div>
    <input type="text" id="mExtra" placeholder="Algo a incluir? (opcional) ex.: lembrar da viagem dele" style="width:100%;padding:var(--e3);border-radius:var(--r2);border:2px solid var(--line);background:var(--card);margin-top:var(--e2)">
    <textarea class="cap" id="mTxt" style="min-height:300px" placeholder="A mensagem aparece aqui. Você pode editar à vontade."></textarea>
    <p class="hint" id="mInfo"></p>
    <div class="row2"><button class="big ghost" id="mEdit"><i class="ic i-pencil"></i> Editar modelo</button><button class="big ghost" id="mGen"><i class="ic i-sparkles"></i> Escrever com IA</button><button class="big ghost" id="mCopy"><i class="ic i-copy"></i> Copiar</button></div>
    <a class="big" id="mSend" href="#" target="_blank" rel="noopener" style="display:block;text-align:center;text-decoration:none;margin-top:var(--e2)"><i class="ic i-message-circle"></i> Abrir no WhatsApp para enviar</a>
    <p class="hint" style="text-align:center;margin-top:var(--e2)">${rodape}</p>`, (s) => {
    const txt = $('#mTxt', s), info = $('#mInfo', s), gen = $('#mGen', s), send = $('#mSend', s);
    const upd = () => { send.href = waLink(tel, txt.value.trim()); };
    txt.addEventListener('input', upd);
    // mostra só o que serve para a opção escolhida
    const modo = () => { const ia = tom !== 'modelo'; $('#mExtra', s).classList.toggle('hidden', !ia); gen.classList.toggle('hidden', !ia); $('#mEdit', s).classList.toggle('hidden', ia); };
    const usarModelo = () => { txt.value = textoNiver(modeloNiver(uso), todos.map(metaP)); upd(); info.textContent = 'Saiu do seu modelo. Dá para mudar só esta antes de enviar.'; };
    const escrever = async () => {
      if (gerando) return;
      const pedido = tom;
      if (!session || !navigator.onLine) { info.textContent = 'Sem internet/IA agora — escreva você mesmo e envie.'; return; }
      gerando = true; gen.disabled = true; gen.innerHTML = '<i class="ic i-sparkles"></i> Escrevendo…'; info.textContent = '';
      try {
        await new Promise((r) => { if (it._dirty) { sync().finally(r); } else r(); });
        const r = await callIA('mensagem', { pessoa_id: it.id, tom, extra: $('#mExtra', s).value.trim() });
        if (tom !== pedido) return; // você trocou de opção enquanto a IA escrevia
        txt.value = r.mensagem || ''; upd();
        info.textContent = r.usou ? `Usei: ${r.usou}. Revise antes de enviar.` : 'Revise antes de enviar.';
      } catch (e) {
        if (tom === pedido) info.textContent = e.message === 'sem_chave' ? 'IA não ligada — veja Ajustes → Busca inteligente.' : e.message === 'limite_dia' ? 'Limite de mensagens com IA de hoje. Use o seu modelo ou tente amanhã.' : e.message === 'cota' ? 'Limite do Gemini agora — tente em 1 min.' : 'Não consegui escrever agora (' + e.message + ').';
      } finally { gerando = false; gen.disabled = false; gen.innerHTML = '<i class="ic i-sparkles"></i> Escrever outra'; if (tom !== pedido && tom !== 'modelo') escrever(); }
    };
    $('#mTom', s).onclick = (e) => { const b = e.target.closest('.chip'); if (!b) return; tom = b.dataset.k; s.querySelectorAll('#mTom .chip').forEach((c) => c.classList.toggle('on', c === b)); modo(); if (tom === 'modelo') usarModelo(); else escrever(); };
    $('#mEdit', s).onclick = () => openModeloNiver(() => openBdayMsg(id), uso);
    gen.onclick = escrever;
    $('#mCopy', s).onclick = async () => { try { await navigator.clipboard.writeText(txt.value); toast('Copiado'); } catch (e) { txt.select(); } };
    send.onclick = async (e) => {
      if (!txt.value.trim()) { e.preventDefault(); toast('Escreva ou gere a mensagem primeiro'); return; }
      upd();
      const ano = new Date().getFullYear(), antes = todos.map((t) => [t.id, metaP(t).parabens || null]);
      if (n === 0 || (n !== null && n >= 360)) { // é hoje (ou foi há poucos dias): marca como enviada
        for (const t of todos) await salvarPessoa(t, { parabens: ano });
        setTimeout(() => { closeSheet(); refresh(); toast('Marquei como enviada', 'Desfazer', async () => { for (const [k, v] of antes) await salvarPessoa(items.find((i) => i.id === k), { parabens: v }); refresh(); }); }, 600);
      }
    };
    upd();
    modo(); usarModelo();
  });
}

/* ---------- importar contatos (.vcf do iPhone, Android ou Google Contatos) ---------- */
function parseVcf(raw) {
  const lines = String(raw).replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  const out = []; let c = null;
  const val = (l) => l.slice(l.indexOf(':') + 1).replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1').trim();
  for (const l of lines) {
    const up = l.toUpperCase();
    if (up.startsWith('BEGIN:VCARD')) c = { tels: [] };
    else if (up.startsWith('END:VCARD')) { if (c) { if (!c.nome && c.n) c.nome = c.n; if (c.nome) out.push(c); } c = null; }
    else if (!c) continue;
    else if (/^(ITEM\d+\.)?FN[;:]/i.test(l)) c.nome = val(l);
    else if (/^(ITEM\d+\.)?N[;:]/i.test(l)) { const p = val(l).split(';'); c.n = [p[1], p[2], p[0]].filter(Boolean).join(' ').trim(); }
    else if (/^(ITEM\d+\.)?TEL[;:]/i.test(l)) c.tels.push({ v: val(l), cel: /CELL|IPHONE|MOBILE/i.test(l.slice(0, l.indexOf(':'))) });
    else if (/^(ITEM\d+\.)?BDAY[;:]/i.test(l)) {
      const v = val(l), semAno = /X-APPLE-OMIT-YEAR/i.test(l);
      let m = v.match(/^(\d{4})-?(\d{2})-?(\d{2})/), r = null;
      if (m) r = mkNiver(+m[3], +m[2], semAno || +m[1] <= 1604 ? null : +m[1]);
      else if ((m = v.match(/^--(\d{2})-?(\d{2})/))) r = mkNiver(+m[2], +m[1], null);
      if (r) c.niver = r;
    }
    else if (/^(ITEM\d+\.)?NOTE[;:]/i.test(l)) c.nota = val(l);
    else if (/^(ITEM\d+\.)?ORG[;:]/i.test(l)) c.org = val(l).replace(/;+$/, '').replace(/;/g, ' · ');
  }
  return out.map((c) => ({ nome: c.nome.replace(/\s+/g, ' '), niver: c.niver || null, tel: ((c.tels.find((t) => t.cel) || c.tels[0]) || {}).v || '', rel: c.org || '', notas: c.nota || '' }));
}
/* lista em .csv (Excel, Google Planilhas). A primeira linha diz as colunas; só "nome" é obrigatória:
   nome, chamar, tipo (casal), aniversario, whatsapp, grupo, responsavel, quem, area, ia (nao) */
const COL_CSV = { nome: 'nome', chamar: 'chamar', tipo: 'tipo', aniversario: 'niver', nascimento: 'niver', data: 'niver', whatsapp: 'tel', celular: 'tel', telefone: 'tel', grupo: 'grupo', responsavel: 'resp', quem: 'rel', 'quem e': 'rel', area: 'area', ia: 'ia' };
function lerCsv(raw) {
  raw = String(raw).replace(/^\uFEFF/, '');
  const l1 = raw.split(/\r?\n/)[0], sep = [';', '\t', ','].sort((a, b) => l1.split(b).length - l1.split(a).length)[0];
  const linhas = []; let campo = '', linha = [], asp = false;
  const fim = () => { linha.push(campo.trim()); campo = ''; };
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (asp) { if (c === '"') { if (raw[i + 1] === '"') { campo += '"'; i++; } else asp = false; } else campo += c; }
    else if (c === '"' && !campo) asp = true;
    else if (c === sep) fim();
    else if (c === '\n') { fim(); linhas.push(linha); linha = []; }
    else if (c !== '\r') campo += c;
  }
  if (campo || linha.length) { fim(); linhas.push(linha); }
  return linhas;
}
function parseLista(raw) {
  const [cab = [], ...ls] = lerCsv(raw), cols = cab.map((c) => COL_CSV[norm(c).trim()]);
  if (!cols.includes('nome')) return [];
  return ls.map((l) => {
    const o = {}; cols.forEach((c, i) => { if (c && l[i] && !o[c]) o[c] = l[i]; });
    const nv = parseNiverInput(o.niver), g = norm(o.grupo || '').trim();
    return { nome: (o.nome || '').replace(/\s+/g, ' '), chamar: o.chamar || '', tipo: norm(o.tipo || '').trim() === 'casal' ? 'casal' : '', niver: nv || null, ruim: nv === undefined ? o.niver : '', tel: o.tel || '',
      grupo: GRUPOS[g] ? g : 'direto', resp: o.resp || '', rel: o.rel || '', notas: '', area: AREAS[norm(o.area || '').trim()] ? norm(o.area).trim() : '', semIA: /^n/.test(norm(o.ia || '')) };
  }).filter((o) => o.nome);
}
function openVcfImport(raw) {
  const vcf = /BEGIN:VCARD/i.test(raw), lista = vcf ? parseVcf(raw) : parseLista(raw);
  if (!lista.length) { toast(vcf ? 'Não achei contatos nesse arquivo' : 'Não achei a coluna “nome” na primeira linha'); return; }
  const chave = (m) => (isCasal(m) ? 'casal:' : '') + norm(m.nome);
  const existentes = new Map(pessoasTodas().map((p) => [chave({ ...metaP(p), nome: nomeP(p) }), p]));
  const rows = lista.map((c, k) => ({ ...c, k, ja: existentes.get(chave(c)) }));
  const comNiver = rows.filter((r) => r.niver).length;
  const ruins = rows.filter((r) => r.ruim), daLista = rows.find((r) => r.area);
  let area = daLista ? daLista.area : defaultArea(), mudouArea = false; // sem mexer nos botões, vale a área de cada linha da lista
  openSheet(`
    <h3><i class="ic i-contact"></i> Importar ${vcf ? 'contatos' : 'lista'}</h3>
    <p class="hint">${lista.length} no arquivo · ${comNiver} com data. Marquei os que têm data; quem já existe só ganha os dados que faltam.${ruins.length ? ` <b>Data que não entendi:</b> ${ruins.map((r) => esc(r.nome)).join(', ')}.` : ''}</p>
    <div class="chips" style="margin:var(--e2) 0"><button class="chip" id="vTodos">Marcar todos</button><button class="chip" id="vNiver">Só com aniversário</button><button class="chip" id="vNada">Desmarcar</button></div>
    <div class="chips" id="vArea">${Object.entries(AREAS).map(([k, a]) => `<button class="chip ${k === area ? 'on' : ''}" data-k="${k}">${a.icon} ${a.label}</button>`).join('')}</div>
    <div class="vlist">${rows.map((r) => `<label class="toggle" style="margin-bottom:var(--e2)"><input type="checkbox" data-k="${r.k}" ${r.niver ? 'checked' : ''}><span>${esc(r.nome)}${r.ja ? ' <small style="display:inline">· já cadastrado</small>' : ''}<small>${r.niver ? icFesta(r) + ' ' + fmtNiver(r.niver) : 'sem data'}${r.tel ? ' · <i class="ic i-smartphone"></i>' : ''}${r.grupo && r.grupo !== 'direto' ? ' · ' + (destinoDe(r) === 'pais' && r.resp ? 'Falar com ' + esc(r.resp) : GRUPOS[destinoDe(r)]) : ''}${r.rel ? ' · ' + esc(r.rel) : ''}</small></span></label>`).join('')}</div>
    <button class="big" id="vGo">Importar selecionados</button>`, (s) => {
    const cbs = [...s.querySelectorAll('.vlist input')];
    const cont = () => { $('#vGo', s).textContent = `Importar ${cbs.filter((c) => c.checked).length} selecionado(s)`; };
    s.querySelector('.vlist').onchange = cont; cont();
    $('#vTodos', s).onclick = () => { cbs.forEach((c) => (c.checked = true)); cont(); };
    $('#vNada', s).onclick = () => { cbs.forEach((c) => (c.checked = false)); cont(); };
    $('#vNiver', s).onclick = () => { cbs.forEach((c) => (c.checked = !!rows[+c.dataset.k].niver)); cont(); };
    $('#vArea', s).onclick = (e) => { const b = e.target.closest('.chip'); if (!b) return; area = b.dataset.k; mudouArea = true; s.querySelectorAll('#vArea .chip').forEach((c) => c.classList.toggle('on', c === b)); };
    $('#vGo', s).onclick = async () => {
      const sel = cbs.filter((c) => c.checked).map((c) => rows[+c.dataset.k]);
      if (!sel.length) { toast('Nenhum selecionado'); return; }
      let atual = 0; const criados = [];
      $('#vGo', s).disabled = true;
      for (const r of sel) {
        if (r.ja) {
          const m = metaP(r.ja), add = {};
          if (!m.niver && r.niver) add.niver = r.niver;
          if (!m.tel && r.tel) add.tel = r.tel;
          if (!m.rel && r.rel) add.rel = r.rel;
          if (!m.chamar && r.chamar) add.chamar = r.chamar;
          if (!m.resp && r.resp) add.resp = r.resp;
          if (!m.grupo && r.grupo && r.grupo !== 'direto') add.grupo = r.grupo;
          if (r.semIA && !m.semIA) add.semIA = true;
          if (Object.keys(add).length) { await salvarPessoa(r.ja, add); atual++; }
        } else { const extra = vcf ? {} : { tipo: r.tipo, chamar: r.chamar, grupo: r.grupo, resp: r.resp, semIA: r.semIA };
          criados.push((await salvarPessoa(null, { nome: r.nome, niver: r.niver, tel: r.tel, rel: r.rel, notas: r.notas, area: (!mudouArea && r.area) || area, avisar: true, ...extra })).id); }
      }
      closeSheet(); tudoFilter = 'pessoa'; tab = 'tudo'; await refresh();
      const novos = criados.length, txt = `${novos} cadastro${novos === 1 ? '' : 's'} novo${novos === 1 ? '' : 's'}${atual ? ` · ${atual} atualizado${atual === 1 ? '' : 's'}` : ''}`;
      if (novos) toast(txt, 'Desfazer', async () => { for (const k of criados) await dbDel(k); await refresh(); toast('Importação desfeita'); }); else toast(txt);
    };
  });
}
