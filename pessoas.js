/* Segundo Cérebro — Pessoas + aniversários
   Cada pessoa é um registro type='pessoa'. Os dados estruturados ficam em it.meta:
     { nome, rel, niver: 'MM-DD' ou 'AAAA-MM-DD', tel, notas, area, avisar, parabens: ano da última mensagem enviada }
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

/* ---------- registro ---------- */
const pessoas = () => vis().filter((i) => i.type === 'pessoa');
const metaP = (it) => it.meta || {};
const nomeP = (it) => metaP(it).nome || rawTitle(it);
function textoPessoa(m) {
  const linhas = [`${m.nome} #pessoa #${m.area || 'pessoal'}`];
  if (m.rel) linhas.push('Quem é: ' + m.rel);
  if (m.niver) linhas.push('🎂 Aniversário: ' + fmtNiver(m.niver));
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
  const idade = m.niver ? idadeFaz(m.niver) : null;
  const hoje = n === 0;
  const meta = m.niver
    ? `<span class="time" style="${hoje ? 'color:var(--brand-ink)' : ''}"><i class="ic i-cake"></i> ${fmtNiver(m.niver).slice(0, 5)} · ${quandoNiver(n)}${idade ? ` · faz ${idade}` : ''}</span>`
    : '<span>sem aniversário</span>';
  return `<div class="row a-${m.area || 'pessoal'}">
    <span class="ico">${hoje ? '<i class="ic i-cake"></i>' : TYPES.pessoa.icon}</span>
    <div class="main" data-act="pessoa" data-id="${it.id}">
      <div class="title">${esc(nomeP(it))}</div>
      <div class="meta">${meta}${m.rel ? `<span>${esc(m.rel)}</span>` : ''}</div>
    </div>
    ${hoje ? `<button class="mini-btn" data-act="niver" data-id="${it.id}">${m.parabens === new Date().getFullYear() ? '<i class="ic i-circle-check"></i> enviada' : '<i class="ic i-message-circle"></i> Mensagem'}</button>` : ''}
  </div>`;
}

// tela Hoje: aniversários de hoje (destaque) e dos próximos 7 dias
const proximosNivers = () => pessoas().filter((p) => metaP(p).niver).map((p) => ({ p, n: diasAte(metaP(p).niver) })).filter((x) => x.n <= 7).sort((a, b) => a.n - b.n);
function niverSection() {
  const ps = proximosNivers();
  if (!ps.length) return '';
  const hoje = ps.filter((x) => x.n === 0), breve = ps.filter((x) => x.n > 0);
  const ano = new Date().getFullYear();
  const cards = hoje.map(({ p }) => {
    const m = metaP(p), idade = idadeFaz(m.niver), ok = m.parabens === ano;
    return `<button class="meetcard" data-act="${ok ? 'pessoa' : 'niver'}" data-id="${p.id}">
      <span class="ico"><i class="ic i-cake"></i></span>
      <div><b>Hoje: ${esc(m.nome)}${idade ? ` faz ${idade}` : ''}</b>
      <span>${ok ? '<i class="ic i-circle-check"></i> Mensagem enviada' : '<i class="ic i-message-circle"></i> Toque para revisar a mensagem e mandar no WhatsApp'}</span></div></button>`;
  }).join('');
  const lista = breve.length ? `<div class="list">${breve.map(({ p }) => personRowHTML(p)).join('')}</div>` : '';
  return `<section id="sec-niver"><h2>Aniversários</h2>${cards}${lista}</section>`;
}

// aba Tudo → filtro Pessoas
let pessoaBusca = '';
function renderPessoas(chipsHTML) {
  const todas = pessoas();
  const q = norm(pessoaBusca).trim();
  const filt = q ? todas.filter((p) => norm(p.text).includes(q)) : todas;
  const com = filt.filter((p) => metaP(p).niver).sort((a, b) => diasAte(metaP(a).niver) - diasAte(metaP(b).niver));
  const sem = filt.filter((p) => !metaP(p).niver).sort((a, b) => nomeP(a).localeCompare(nomeP(b), 'pt-BR'));
  return `
  <header class="top"><h1>Pessoas<small>${todas.length} pessoa${todas.length === 1 ? '' : 's'} · ${todas.filter((p) => metaP(p).niver).length} com aniversário</small></h1>${engrenagem()}</header>
  ${areaBar()}
  <div class="chips">${chipsHTML}</div>
  <div class="row2" style="margin:var(--e3) 0"><button class="big" data-act="novapessoa"><i class="ic i-plus"></i> Pessoa</button><button class="big ghost" data-act="vcf"><i class="ic i-contact"></i> Importar contatos</button></div>
  ${todas.length > 6 ? `<div class="searchbox"><span class="mag"><i class="ic i-search"></i></span><input id="pq" type="search" autocomplete="off" placeholder="Buscar pessoa…" value="${esc(pessoaBusca)}"></div>` : ''}
  ${com.length ? `<section><h2><span class="dot" style="background:${NIVER_CORES.breve}"></span>Próximos aniversários</h2><div class="list">${com.map(personRowHTML).join('')}</div></section>` : ''}
  ${sem.length ? `<section><h2>Sem data de aniversário</h2><div class="list">${sem.map(personRowHTML).join('')}</div></section>` : ''}
  ${!todas.length ? '<div class="empty" style="margin-top:var(--e4)">Ninguém cadastrado ainda.<br>Toque em <b><i class="ic i-plus"></i> Pessoa</b> ou importe seus contatos (.vcf) para trazer os aniversários.</div>' : ''}
  <input type="file" id="vcfFile" accept=".vcf,text/vcard,text/x-vcard" class="hidden">`;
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
  const n = m.niver ? diasAte(m.niver) : null, idade = m.niver ? idadeFaz(m.niver) : null;
  openSheet(`
    <h3>${TYPES.pessoa.icon} ${it ? esc(m.nome) : 'Nova pessoa'}</h3>
    ${m.niver ? `<p class="hint" style="margin-top:-4px"><i class="ic i-cake"></i> ${fmtNiver(m.niver)} · ${quandoNiver(n)}${idade ? ` · faz ${idade} anos` : ''}</p>` : ''}
    <div class="pform">
      <label>Nome<input id="pNome" type="text" value="${esc(m.nome)}" placeholder="Nome e sobrenome" autocomplete="off"></label>
      <label>Quem é<input id="pRel" type="text" value="${esc(m.rel || '')}" placeholder="ex.: irmã da igreja, colega da Frame, sogra"></label>
      <div class="row2">
        <label><i class="ic i-cake"></i> Aniversário<input id="pNiver" type="text" inputmode="numeric" value="${esc(fmtNiver(m.niver))}" placeholder="dd/mm ou dd/mm/aaaa"></label>
        <label><i class="ic i-smartphone"></i> WhatsApp<input id="pTel" type="tel" value="${esc(m.tel || '')}" placeholder="(81) 9…"></label>
      </div>
      <div class="chips" id="pArea">${Object.entries(AREAS).map(([k, a]) => `<button class="chip ${k === (m.area || 'pessoal') ? 'on' : ''}" data-k="${k}">${a.icon} ${a.label}</button>`).join('')}</div>
      <label>Convívio e detalhes<textarea class="cap" id="pNotas" style="min-height:120px" placeholder="Família, filhos, gostos, como se conheceram, pedidos de oração, última conversa…">${esc(m.notas || '')}</textarea></label>
      <label class="toggle"><input type="checkbox" id="pAvisar" ${m.avisar !== false ? 'checked' : ''}><span><i class="ic i-bell"></i> Avisar no aniversário<small>às 8h, com a mensagem pronta para revisar</small></span></label>
    </div>
    <button class="big" id="pSave">Salvar</button>
    ${it ? `<div class="row2" style="margin-top:var(--e2)">
      <button class="big ghost" id="pMsg"><i class="ic i-cake"></i> Parabéns</button>
      <a class="big ghost" id="pWa" href="${waLink(m.tel)}" target="_blank" rel="noopener" style="text-align:center;text-decoration:none"><i class="ic i-message-circle"></i> WhatsApp</a></div>` : ''}
    ${cit.length ? `<p class="hint" style="margin:var(--e4) 2px var(--e2)">Registros que citam ${esc(m.nome.split(' ')[0])}:</p>${listHTML(cit)}` : ''}
    ${it ? '<button class="big danger" id="pDel">Excluir pessoa</button>' : ''}`, (s) => {
    let area = m.area || 'pessoal';
    $('#pArea', s).onclick = (e) => { const b = e.target.closest('.chip'); if (!b) return; area = b.dataset.k; s.querySelectorAll('#pArea .chip').forEach((c) => c.classList.toggle('on', c === b)); };
    const coletar = () => {
      const nome = $('#pNome', s).value.trim();
      if (!nome) { $('#pNome', s).focus(); toast('Escreva o nome'); return null; }
      const nv = parseNiverInput($('#pNiver', s).value);
      if (nv === undefined) { $('#pNiver', s).focus(); toast('Data inválida — use dd/mm ou dd/mm/aaaa'); return null; }
      return { nome, rel: $('#pRel', s).value.trim(), niver: nv || null, tel: $('#pTel', s).value.trim(), notas: $('#pNotas', s).value.trim(), area, avisar: $('#pAvisar', s).checked };
    };
    $('#pSave', s).onclick = async () => {
      const v = coletar(); if (!v) return;
      const dup = !it && pessoas().find((p) => norm(nomeP(p)) === norm(v.nome));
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

/* ---------- modelo padrão de aniversário ----------
   Editado por você, fica num registro type='modelo' com meta.uso='niver' (sincroniza como as mensagens prontas).
   Variáveis: {pessoa} primeiro nome do aniversariante, {saudacao} e {nome} (o seu, de Meus dados). */
const NIVER_PADRAO = `{saudacao}, {pessoa}! 🎂

Feliz aniversário! Louvo a Deus pela sua vida e por mais este ano que ele lhe concedeu.

“Este é o dia que o SENHOR fez; exultemos e alegremo-nos nele.” (Salmo 118.24, NAA)

Minha oração é que o Senhor renove as suas forças, guarde a sua família e faça você crescer na graça e no conhecimento de Jesus Cristo.

Um abraço!`;
const modeloNiverItem = () => cfgItems.filter((i) => i.type === 'modelo' && i.meta?.uso === 'niver').sort((a, b) => b.updatedAt - a.updatedAt)[0];
const modeloNiver = () => modeloNiverItem()?.meta?.texto || NIVER_PADRAO;
// "Pr. João Silva" → "Pr. João"; "Ana Paula Souza" → "Ana"
function primeiroNome(nome) {
  const p = String(nome || '').trim().split(/\s+/);
  return p.length > 1 && /^(pr|pra|pastor|pastora|dr|dra|dona|seu|sr|sra|irm[ãa]o?|ir|tio|tia|prof|profa)\.?$/i.test(p[0]) ? p[0] + ' ' + p[1] : p[0] || '';
}
function textoNiver(modelo, m) {
  const auto = { ...autoVars(), pessoa: primeiroNome(m.nome) };
  let t = String(modelo);
  if (!auto.nome) t = t.replace(/,?\s*\{nome\}\s*$/i, '!'); // sem "Meus dados": termina em "Um abraço!"
  return t.replace(VAR_RE, (_, k, padrao) => { return auto[semAcento(k)] || padrao || ''; }).trim();
}
function openModeloNiver(depois) {
  const cur = modeloNiverItem(), ex = { nome: 'Ana Paula' };
  openSheet(`<h3><i class="ic i-cake"></i> Modelo de aniversário</h3>
    <p class="hint">O nome de cada aniversariante entra sozinho no lugar de <b>{pessoa}</b>.</p>
    <textarea class="cap" id="nvTx" style="min-height:220px">${esc(modeloNiver())}</textarea>
    <div class="chips" id="nvVars">${[['pessoa', 'Nome da pessoa'], ['saudacao', 'Bom dia / Boa tarde'], ['nome', 'Meu nome']].map(([k, l]) => `<button class="chip" data-v="${k}"><i class="ic i-plus"></i> ${l}</button>`).join('')}</div>
    <p class="hint" style="margin-top:var(--e3)">Como fica:</p>
    <div class="quote" id="nvPrev" style="white-space:pre-wrap;font-style:normal"></div>
    <button class="big" id="nvSalvar">Salvar modelo</button>
    <button class="big ghost" id="nvOrig">Voltar ao texto original</button>`, (s) => {
    const tx = $('#nvTx', s);
    const pintar = () => { $('#nvPrev', s).textContent = textoNiver(tx.value, ex); };
    tx.addEventListener('input', pintar); pintar();
    $('#nvVars', s).onclick = (e) => { const b = e.target.closest('[data-v]'); if (!b) return; tx.setRangeText(`{${b.dataset.v}}`, tx.selectionStart, tx.selectionEnd, 'end'); tx.focus(); pintar(); };
    $('#nvOrig', s).onclick = () => { tx.value = NIVER_PADRAO; pintar(); toast('Texto original de volta. Toque em Salvar.'); };
    $('#nvSalvar', s).onclick = async () => {
      const texto = tx.value.trim(); if (!texto) { toast('Escreva a mensagem'); return; }
      const meta = { emoji: '🎂', titulo: 'Parabéns de aniversário', uso: 'niver', texto, tel: '' };
      await dbPut(cur ? { ...cur, meta, updatedAt: Date.now() } : novoRegistro('modelo', '🎂 Mensagem pronta: Parabéns de aniversário', meta));
      closeSheet(); await refresh(); toast('Modelo salvo'); if (depois) setTimeout(depois, 450);
    };
  });
}
// Mensagens prontas → Parabéns: escolhe para quem
function openEscolherAniversariante() {
  const ps = items.filter((i) => i.type === 'pessoa' && metaP(i).niver).sort((a, b) => diasAte(metaP(a).niver) - diasAte(metaP(b).niver)).slice(0, 10);
  openSheet(`<h3><i class="ic i-cake"></i> Parabéns para quem?</h3>
    ${ps.length ? `<div class="list">${ps.map((p) => `<button class="row" style="width:100%;text-align:left;--c:${diasAte(metaP(p).niver) === 0 ? NIVER_CORES.hoje : NIVER_CORES.breve}" data-act="niver" data-id="${p.id}"><span class="ico"><i class="ic i-cake"></i></span>
      <span class="main"><b class="title" style="display:block">${esc(nomeP(p))}</b><span class="meta">${fmtNiver(metaP(p).niver).slice(0, 5)} · ${quandoNiver(diasAte(metaP(p).niver))}</span></span></button>`).join('')}</div>`
    : '<div class="empty">Ninguém com aniversário cadastrado ainda.</div>'}
    <button class="big ghost" data-act="novapessoa" style="margin-top:var(--e3)"><i class="ic i-plus"></i> Cadastrar pessoa</button>`);
}

/* ---------- mensagem de aniversário: sai do modelo padrão; a IA só escreve se você pedir ---------- */
const TONS = [['carinhosa', '<i class="ic i-heart"></i> IA carinhosa'], ['pastoral', '<i class="ic i-hand-heart"></i> IA pastoral'], ['curta', '<i class="ic i-zap"></i> IA curta'], ['formal', '<i class="ic i-briefcase"></i> IA formal']];
function openBdayMsg(id) {
  const it = items.find((i) => i.id === id); if (!it) return;
  const m = metaP(it);
  let tom = 'modelo', gerando = false;
  const idade = m.niver ? idadeFaz(m.niver) : null, n = m.niver ? diasAte(m.niver) : null;
  openSheet(`
    <h3><i class="ic i-cake"></i> Mensagem para ${esc(m.nome)}</h3>
    <p class="hint" style="margin-top:-4px">${m.niver ? `${fmtNiver(m.niver).slice(0, 5)} · ${quandoNiver(n)}${idade ? ` · faz ${idade}` : ''}` : 'sem data de aniversário'}${m.rel ? ' · ' + esc(m.rel) : ''}</p>
    <div class="chips" id="mTom">${[['modelo', '<i class="ic i-file-text"></i> Meu modelo'], ...TONS].map(([k, l]) => `<button class="chip ${k === tom ? 'on' : ''}" data-k="${k}">${l}</button>`).join('')}</div>
    <input type="text" id="mExtra" placeholder="Algo a incluir? (opcional) ex.: lembrar da viagem dele" style="width:100%;padding:var(--e3);border-radius:var(--r2);border:2px solid var(--line);background:var(--card);margin-top:var(--e2)">
    <textarea class="cap" id="mTxt" style="min-height:300px" placeholder="A mensagem aparece aqui. Você pode editar à vontade."></textarea>
    <p class="hint" id="mInfo"></p>
    <div class="row2"><button class="big ghost" id="mEdit"><i class="ic i-pencil"></i> Editar modelo</button><button class="big ghost" id="mGen"><i class="ic i-sparkles"></i> Escrever com IA</button><button class="big ghost" id="mCopy"><i class="ic i-copy"></i> Copiar</button></div>
    <a class="big" id="mSend" href="#" target="_blank" rel="noopener" style="display:block;text-align:center;text-decoration:none;margin-top:var(--e2)"><i class="ic i-message-circle"></i> Abrir no WhatsApp para enviar</a>
    <p class="hint" style="text-align:center;margin-top:var(--e2)">${waNumero(m.tel) ? 'Abre a conversa com a mensagem pronta. Você confere e toca em enviar lá.' : 'Sem número cadastrado: o WhatsApp vai pedir para escolher o contato.'}</p>`, (s) => {
    const txt = $('#mTxt', s), info = $('#mInfo', s), gen = $('#mGen', s), send = $('#mSend', s);
    const upd = () => { send.href = waLink(m.tel, txt.value.trim()); };
    txt.addEventListener('input', upd);
    // mostra só o que serve para a opção escolhida
    const modo = () => { const ia = tom !== 'modelo'; $('#mExtra', s).classList.toggle('hidden', !ia); gen.classList.toggle('hidden', !ia); $('#mEdit', s).classList.toggle('hidden', ia); };
    const usarModelo = () => { txt.value = textoNiver(modeloNiver(), m); upd(); info.textContent = 'Saiu do seu modelo. Dá para mudar só esta antes de enviar.'; };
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
    $('#mEdit', s).onclick = () => openModeloNiver(() => openBdayMsg(id));
    gen.onclick = escrever;
    $('#mCopy', s).onclick = async () => { try { await navigator.clipboard.writeText(txt.value); toast('Copiado'); } catch (e) { txt.select(); } };
    send.onclick = async (e) => {
      if (!txt.value.trim()) { e.preventDefault(); toast('Escreva ou gere a mensagem primeiro'); return; }
      upd();
      const ano = new Date().getFullYear(), antes = m.parabens;
      if (n === 0 || (n !== null && n >= 360)) { // é hoje (ou foi há poucos dias): marca como enviada
        await salvarPessoa(it, { parabens: ano });
        setTimeout(() => { closeSheet(); refresh(); toast('Marquei como enviada', 'Desfazer', async () => { await salvarPessoa(items.find((i) => i.id === id), { parabens: antes || null }); refresh(); }); }, 600);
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
function openVcfImport(raw) {
  const lista = parseVcf(raw);
  if (!lista.length) { toast('Não achei contatos nesse arquivo'); return; }
  const existentes = new Map(pessoas().map((p) => [norm(nomeP(p)), p]));
  const rows = lista.map((c, k) => ({ ...c, k, ja: existentes.get(norm(c.nome)) }));
  const comNiver = rows.filter((r) => r.niver).length;
  let area = defaultArea();
  openSheet(`
    <h3><i class="ic i-contact"></i> Importar contatos</h3>
    <p class="hint">${lista.length} contato${lista.length === 1 ? '' : 's'} no arquivo · ${comNiver} com aniversário. Marquei os que têm aniversário; quem já existe só ganha os dados que faltam.</p>
    <div class="chips" style="margin:var(--e2) 0"><button class="chip" id="vTodos">Marcar todos</button><button class="chip" id="vNiver">Só com aniversário</button><button class="chip" id="vNada">Desmarcar</button></div>
    <div class="chips" id="vArea">${Object.entries(AREAS).map(([k, a]) => `<button class="chip ${k === area ? 'on' : ''}" data-k="${k}">${a.icon} ${a.label}</button>`).join('')}</div>
    <div class="vlist">${rows.map((r) => `<label class="toggle" style="margin-bottom:var(--e2)"><input type="checkbox" data-k="${r.k}" ${r.niver ? 'checked' : ''}><span>${esc(r.nome)}${r.ja ? ' <small style="display:inline">· já cadastrado</small>' : ''}<small>${r.niver ? '<i class="ic i-cake"></i> ' + fmtNiver(r.niver) : 'sem aniversário'}${r.tel ? ' · <i class="ic i-smartphone"></i>' : ''}${r.rel ? ' · ' + esc(r.rel) : ''}</small></span></label>`).join('')}</div>
    <button class="big" id="vGo">Importar selecionados</button>`, (s) => {
    const cbs = [...s.querySelectorAll('.vlist input')];
    const cont = () => { $('#vGo', s).textContent = `Importar ${cbs.filter((c) => c.checked).length} selecionado(s)`; };
    s.querySelector('.vlist').onchange = cont; cont();
    $('#vTodos', s).onclick = () => { cbs.forEach((c) => (c.checked = true)); cont(); };
    $('#vNada', s).onclick = () => { cbs.forEach((c) => (c.checked = false)); cont(); };
    $('#vNiver', s).onclick = () => { cbs.forEach((c) => (c.checked = !!rows[+c.dataset.k].niver)); cont(); };
    $('#vArea', s).onclick = (e) => { const b = e.target.closest('.chip'); if (!b) return; area = b.dataset.k; s.querySelectorAll('#vArea .chip').forEach((c) => c.classList.toggle('on', c === b)); };
    $('#vGo', s).onclick = async () => {
      const sel = cbs.filter((c) => c.checked).map((c) => rows[+c.dataset.k]);
      if (!sel.length) { toast('Nenhum selecionado'); return; }
      let novos = 0, atual = 0;
      for (const r of sel) {
        if (r.ja) {
          const m = metaP(r.ja), add = {};
          if (!m.niver && r.niver) add.niver = r.niver;
          if (!m.tel && r.tel) add.tel = r.tel;
          if (!m.rel && r.rel) add.rel = r.rel;
          if (Object.keys(add).length) { await salvarPessoa(r.ja, add); atual++; }
        } else { await salvarPessoa(null, { nome: r.nome, niver: r.niver, tel: r.tel, rel: r.rel, notas: r.notas, area, avisar: true }); novos++; }
      }
      closeSheet(); tudoFilter = 'pessoa'; tab = 'tudo'; await refresh();
      toast(`${novos} pessoa${novos === 1 ? '' : 's'} nova${novos === 1 ? '' : 's'}${atual ? ` · ${atual} atualizada${atual === 1 ? '' : 's'}` : ''}`);
    };
  });
}
