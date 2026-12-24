/* Segundo Cérebro — Casa: compras, estoque e remédios
   Tudo fica em "items", com o conteúdo em meta. O campo text é genérico de propósito: nada de nome de remédio lá.
     compra  { nome, qtd, estoque: id ligado ou null, ok: quando foi comprado ou null, somou: quanto entrou no estoque }
     estoque { nome, qtd, min, un, msg: id da mensagem pronta para pedir }
     remedio { nome, dose, horarios: ['08:00'], comp: comprimidos por dose, qtd, qtdEm, mostrar, desde: 'AAAA-MM-DD', regraEm }
     dose    { remedio, dia, hora, comp, res: 'nao' (não tomei) ou 'sem' (ficou sem resposta) }  + due/status/doneAt do registro
   Estes tipos ficam fora de listas, busca e contagem de tarefas (separarCfg, em mensagens.js). */

const DIAS_DOSE = 14;             // até quantos dias à frente os lembretes ficam prontos
const ESQUECIDA = 30 * 60e3;      // depois disso a dose aparece como esquecida
const deCasa = (tipo) => cfgItems.filter((i) => i.type === tipo);
const acharRegistro = (id) => items.find((i) => i.id === id) || cfgItems.find((i) => i.id === id);
const numQ = (s) => { const v = parseFloat(String(s ?? '').trim().replace(',', '.')); return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : null; };
const fmtQ = (v) => Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const diaISO = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const plC = (n, um, varios) => `${fmtQ(n)} ${n === 1 ? um : varios}`;

// muda só o meta, partindo da versão mais nova guardada no aparelho
async function mudarMeta(id, fn) {
  const cur = await rawGet(id); if (!cur || cur.deleted) return null;
  const novo = { ...cur, meta: { ...cur.meta } };
  fn(novo.meta, novo);
  await dbPut(novo);
  return novo;
}
async function apagarCom(lista, msg, depois) {
  const copias = lista.map((i) => ({ ...i }));
  for (const i of copias) await dbDel(i.id);
  await refresh();
  toast(msg, 'Desfazer', async () => { for (const c of copias) await dbPut({ ...c, deleted: false }); if (depois) await depois(copias); await refresh(); });
}

/* ---------- compras ---------- */
const compras = () => deCasa('compra').sort((a, b) => (a.meta.ok || 0) - (b.meta.ok || 0) || a.createdAt - b.createdAt);
const comprasAbertas = () => compras().filter((c) => !c.meta.ok);
const estoqueDe = (nome) => deCasa('estoque').find((e) => norm(e.meta.nome).trim() === norm(nome).trim());
// "2 leite, pão, 1,5 kg de carne" → três itens; número solto na frente vira quantidade
function lerCompras(txt) {
  return String(txt).split(/\n|;|,(?!\d)/).map((s) => s.replace(/^[-•*\s]+/, '').trim()).filter(Boolean).map((s) => {
    const m = s.match(/^(\d{1,3})\s*x?\s+(?!(?:kg|g|mg|l|ml|litros?|quilos?|gramas?)\b)(.+)$/i);
    return m && +m[1] > 0 ? { nome: m[2].trim(), qtd: +m[1] } : { nome: s, qtd: 1 };
  });
}
async function addCompras(lista) {
  let n = 0; const ja = [];
  for (const { nome, qtd, estoque } of lista) {
    if (comprasAbertas().some((c) => norm(c.meta.nome) === norm(nome))) { ja.push(nome); continue; }
    const e = estoque || (estoqueDe(nome) || {}).id || null;
    const reg = novoRegistro('compra', 'Item de compra', { nome: nome.slice(0, 200), qtd: qtd || 1, estoque: e, ok: null, somou: 0 });
    reg.createdAt += n; // mantém a ordem em que foi escrito
    await dbPut(reg); cfgItems.push(reg); n++;
  }
  await refresh();
  if (ja.length) toast(`${ja[0]} já está na lista`);
  return n;
}
// Ticar soma no estoque ligado; desticar tira a mesma quantidade
async function ticarCompra(id) {
  const c = await rawGet(id); if (!c || c.deleted) return;
  const comprar = !c.meta.ok;
  let somou = 0, nomeE = '';
  if (comprar && c.meta.estoque) {
    const e = await mudarMeta(c.meta.estoque, (m) => { m.qtd = numQ((m.qtd || 0) + (c.meta.qtd || 1)); });
    if (e) { somou = c.meta.qtd || 1; nomeE = `${e.meta.nome}: agora ${fmtQ(e.meta.qtd)} no estoque`; }
  } else if (!comprar && c.meta.estoque && c.meta.somou) {
    const e = await mudarMeta(c.meta.estoque, (m) => { m.qtd = Math.max(0, Math.round(((m.qtd || 0) - c.meta.somou) * 100) / 100); });
    if (e) nomeE = `${e.meta.nome}: voltou para ${fmtQ(e.meta.qtd)}`;
  }
  await mudarMeta(id, (m) => { m.ok = comprar ? Date.now() : null; m.somou = somou; });
  await refresh();
  if (nomeE) toast(nomeE);
}
function enviarLista() {
  const l = comprasAbertas(); if (!l.length) { toast('A lista está vazia'); return; }
  const txt = '🛒 Lista de compras\n\n' + l.map((c) => `• ${c.meta.nome}${c.meta.qtd > 1 ? ` (${fmtQ(c.meta.qtd)})` : ''}`).join('\n');
  window.open(waLink('', txt), '_blank', 'noopener');
}
function openCompra(id) {
  const c = acharRegistro(id); if (!c) return;
  const es = deCasa('estoque').sort((a, b) => a.meta.nome.localeCompare(b.meta.nome, 'pt-BR'));
  openSheet(`<h3><i class="ic i-shopping-basket"></i> Item da lista</h3><div class="pform casaf">
    <label>O que comprar<input type="text" id="cNome" value="${esc(c.meta.nome)}"></label>
    <label>Quantidade<input type="text" inputmode="decimal" id="cQtd" value="${fmtQ(c.meta.qtd || 1)}"></label>
    ${es.length && !c.meta.ok ? `<label>Quando comprar, somar no estoque de<select id="cEst"><option value="">Nenhum</option>${es.map((e) => `<option value="${e.id}" ${e.id === c.meta.estoque ? 'selected' : ''}>${esc(e.meta.nome)}</option>`).join('')}</select></label>` : ''}</div>
    <button class="big" id="cOk">Salvar</button><button class="big danger" id="cDel">Tirar da lista</button>`, (s) => {
    $('#cOk', s).onclick = async () => {
      const nome = $('#cNome', s).value.trim(), qtd = numQ($('#cQtd', s).value);
      if (!nome) { toast('Escreva o que comprar'); return; }
      if (!qtd) { toast('A quantidade precisa ser maior que zero'); return; }
      const sel = $('#cEst', s);
      await mudarMeta(id, (m) => { m.nome = nome; m.qtd = qtd; if (sel) m.estoque = sel.value || null; });
      closeSheet(); await refresh(); toast('Salvo');
    };
    $('#cDel', s).onclick = async () => { closeSheet(); await apagarCom([c], 'Tirei da lista'); };
  });
}

/* ---------- estoque ---------- */
const acabando = (e) => (e.meta.qtd || 0) <= (e.meta.min || 0);
const estoques = () => deCasa('estoque').sort((a, b) => acabando(b) - acabando(a) || a.meta.nome.localeCompare(b.meta.nome, 'pt-BR'));
const ehAgua = (nome) => /\bagua\b|\bgalao\b|\bgaloes\b/.test(norm(nome));
const naLista = (e) => comprasAbertas().some((c) => c.meta.estoque === e.id);
// quanto falta para sair do "acabando"
const sugestao = (e) => Math.max(1, Math.ceil((e.meta.min || 0) - (e.meta.qtd || 0) + 1));
async function mexerEstoque(id, d) {
  await mudarMeta(id, (m) => { m.qtd = Math.max(0, Math.round(((m.qtd || 0) + d) * 100) / 100); });
  await refresh();
}
async function porNaLista(id) {
  const e = acharRegistro(id); if (!e) return;
  if (naLista(e)) { toast('Já está na lista'); return; }
  const mesmo = comprasAbertas().find((c) => norm(c.meta.nome) === norm(e.meta.nome));
  if (mesmo) { await mudarMeta(mesmo.id, (m) => { m.estoque = id; }); await refresh(); toast('Já estava na lista. Liguei ao estoque.'); return; }
  const n = sugestao(e);
  if (await addCompras([{ nome: e.meta.nome, qtd: n, estoque: id }])) toast(`${e.meta.nome} na lista (${n})`);
}
function pedirEstoque(id) {
  const e = acharRegistro(id); if (!e) return;
  const m = modelos().find((x) => x.id === e.meta.msg) || (ehAgua(e.meta.nome) && modelos().find((x) => /\bagua\b/.test(norm(x.meta.titulo))));
  if (m) openUsarModelo(m.id); else openEditarModelo(null, MODELO_AGUA);
}
function openEstoque(id) {
  const e = id ? acharRegistro(id) : null, m = (e && e.meta) || { nome: '', qtd: 1, min: 1, un: '', msg: '' };
  const ms = modelos();
  openSheet(`<h3><i class="ic i-package"></i> ${e ? 'Item do estoque' : 'Novo item no estoque'}</h3><div class="pform casaf">
    <label>O que é<input type="text" id="eNome" value="${esc(m.nome)}" placeholder="Ex.: Água, café, ração"></label>
    <div class="row2"><label>Tenho agora<input type="text" inputmode="decimal" id="eQtd" value="${fmtQ(m.qtd)}"></label>
    <label>Avisar com<input type="text" inputmode="decimal" id="eMin" value="${fmtQ(m.min)}"></label></div>
    <label>Unidade (opcional)<input type="text" id="eUn" value="${esc(m.un || '')}" placeholder="Ex.: galões, pacotes"></label>
    ${ms.length ? `<label>Mensagem pronta para pedir<select id="eMsg"><option value="">Nenhuma</option>${ms.map((x) => `<option value="${x.id}" ${x.id === m.msg ? 'selected' : ''}>${esc(x.meta.titulo)}</option>`).join('')}</select></label>` : ''}</div>
    <p class="hint">Quando chegar nesse número ou menos, aparece o selo “acabando”.</p>
    <button class="big" id="eOk">Salvar</button>
    ${e ? '<button class="big ghost" id="eLista"><i class="ic i-shopping-basket"></i> Pôr na lista de compras</button><button class="big danger" id="eDel">Excluir</button>' : ''}`, (s) => {
    $('#eOk', s).onclick = async () => {
      const nome = $('#eNome', s).value.trim(), qtd = numQ($('#eQtd', s).value), min = numQ($('#eMin', s).value), sm = $('#eMsg', s);
      if (!nome) { $('#eNome', s).focus(); toast('Escreva o nome'); return; }
      if (qtd === null || min === null) { toast('Use só números na quantidade'); return; }
      const novo = { nome, qtd, min, un: $('#eUn', s).value.trim(), msg: sm ? sm.value : m.msg || '' };
      if (e) await mudarMeta(id, (x) => Object.assign(x, novo)); else await dbPut(novoRegistro('estoque', 'Item de estoque', novo));
      closeSheet(); await refresh(); toast('Salvo');
    };
    const l = $('#eLista', s); if (l) l.onclick = async () => { closeSheet(); await porNaLista(id); };
    const d = $('#eDel', s); if (d) d.onclick = async () => { closeSheet(); await apagarCom([e], 'Excluído'); };
    if (!e) setTimeout(() => $('#eNome', s).focus(), 250);
  });
}

/* ---------- remédios ---------- */
const remedios = () => deCasa('remedio').sort((a, b) => a.meta.nome.localeCompare(b.meta.nome, 'pt-BR'));
const remedioDe = (dose) => cfgItems.find((i) => i.type === 'remedio' && i.id === dose.meta.remedio);
const nomeDose = (dose) => (remedioDe(dose) || { meta: {} }).meta.nome || 'Remédio';
const dosesVivas = () => deCasa('dose').filter(remedioDe); // remédio excluído some junto com as doses
const dosePend = (d) => d.status === 'pendente';
const doseEsquecida = (d) => dosePend(d) && d.due < Date.now() - ESQUECIDA;
const filtroCasa = () => areaFilter === 'todas' || areaFilter === 'pessoal'; // remédio conta como pessoal
const dosesDoDia = (t0) => dosesVivas().filter((d) => (d.due >= t0 && d.due < t0 + DAY) || (d.meta.dia === diaISO(t0) && !dosePend(d))).sort((a, b) => a.due - b.due);
// dias anteriores que ficaram sem resposta (últimos 3 dias)
const dosesSemResposta = () => dosesVivas().filter((d) => d.due < sod() && d.due >= sod() - 3 * DAY && (dosePend(d) || (d.meta.res === 'sem' && d.status !== 'feito'))).sort((a, b) => b.due - a.due);
// perguntas "já tomou?": só as de menos de 12 h, para não abrir uma pilha
const dosesParaPerguntar = () => { const n = Date.now(); return dosesVivas().filter((d) => dosePend(d) && d.due <= n && d.due > n - 12 * 3600e3); };

/* Comprimidos restantes = contagem que você informou menos as doses marcadas depois dela.
   É conta, não número gravado: "Feito" na notificação, outro aparelho e "Desfazer" acertam sozinhos. */
function restam(r) {
  if (r.meta.qtd == null) return null;
  const usados = deCasa('dose').filter((d) => d.meta.remedio === r.id && d.status === 'feito' && d.doneAt >= (r.meta.qtdEm || 0)).reduce((s, d) => s + (d.meta.comp || 1), 0);
  return Math.max(0, Math.round((r.meta.qtd - usados) * 100) / 100);
}
const diasDeRemedio = (r) => { const q = restam(r); return q == null ? null : Math.floor(q / ((r.meta.comp || 1) * r.meta.horarios.length)); };
const remedioAcabando = (r) => { const d = diasDeRemedio(r); return d != null && d <= 5; };

/* Mantém as doses dos próximos 14 dias prontas (o servidor avisa por elas com o app fechado).
   O id é sempre o mesmo para remédio + dia + hora, então dois aparelhos não duplicam.
   O que o app faz sozinho leva um updatedAt antigo (o da regra): uma resposta sua, em qualquer aparelho, sempre ganha. */
let cuidando = null;
// depois de mexer num remédio: espera a rodada em curso (que leu a regra velha) e roda outra
async function cuidarDeNovo() { if (cuidando) await cuidando; return cuidarDoses(); }
function cuidarDoses() { return cuidando || (cuidando = cuidarDosesJa().catch((e) => { console.warn('doses', e); return false; }).finally(() => { cuidando = null; })); }
async function cuidarDosesJa() {
  const todos = await rawAll(), agora = Date.now(), hoje = sod(), mapa = new Map(), meds = new Map(), gravar = [];
  for (const i of todos) if (i.type === 'dose') mapa.set(i.id, i); else if (i.type === 'remedio') meds.set(i.id, i);
  if (!meds.size) return false;
  const auto = (d, extra, base = 0) => gravar.push({ ...d, ...extra, updatedAt: Math.max(base, d.updatedAt + 1), _dirty: 1 });
  const textoDose = (r) => (r.meta.mostrar ? 'Hora do remédio: ' + r.meta.nome : 'Hora do remédio');

  for (const d of mapa.values()) {
    if (d.deleted || d.status !== 'pendente') continue;
    const r = meds.get(d.meta.remedio);
    if (!r) continue; // o remédio ainda não chegou neste aparelho
    const vale = !r.deleted && (d.meta.dia < r.meta.desde || r.meta.horarios.includes(d.meta.hora));
    if (r.deleted || (!vale && d.due > agora)) auto(d, { deleted: true });
    else if (d.due < hoje && d.due < agora - 6 * 3600e3) auto(d, { status: null, meta: { ...d.meta, res: 'sem' } }); // virou o dia sem resposta
    else if (d.due > agora && (d.text !== textoDose(r) || d.meta.comp !== r.meta.comp)) auto(d, { text: textoDose(r), meta: { ...d.meta, comp: r.meta.comp } });
  }
  for (const r of meds.values()) {
    if (r.deleted) continue;
    for (let k = 0; k <= DIAS_DOSE; k++) {
      const base = new Date(hoje); base.setDate(base.getDate() + k);
      const dia = diaISO(base.getTime()); if (dia < r.meta.desde) continue;
      for (const hora of r.meta.horarios) {
        const [h, m] = hora.split(':').map(Number), due = new Date(base).setHours(h, m, 0, 0);
        if (due <= agora) continue;
        const id = `dose-${r.id}-${dia}-${hora.replace(':', '')}`, cur = mapa.get(id), em = r.meta.regraEm;
        if (cur && !(cur.deleted && cur.updatedAt < em)) continue;
        gravar.push({ id, type: 'dose', text: textoDose(r), tags: [], createdAt: em, updatedAt: em, due, fim: null, status: 'pendente', notified: false, snoozes: 0, doneAt: null,
          deleted: false, meta: { remedio: r.id, dia, hora, comp: r.meta.comp }, _dirty: 1 });
      }
    }
  }
  if (!gravar.length) return false;
  // confere de novo na hora de gravar: a notificação pode ter respondido uma dose no meio do caminho
  await tx('items', 'readwrite', (s) => { for (const g of gravar) { const q = s.get(g.id); q.onsuccess = () => { const c = q.result; if (!c || c.updatedAt < g.updatedAt) s.put(g); }; } });
  scheduleSync(800);
  return true;
}

async function responderDose(id, r, quando) {
  const cur = await rawGet(id); if (!cur || cur.deleted) return;
  const prev = { ...cur, meta: { ...cur.meta } }, novo = { ...cur, meta: { ...cur.meta } };
  delete novo.meta.res;
  if (r === 'feito') Object.assign(novo, { status: 'feito', doneAt: sod(cur.due) >= sod() ? Date.now() : cur.due });
  else if (r === 'nao') { novo.status = null; novo.doneAt = null; novo.meta.res = 'nao'; }
  else if (r === 'adiar') Object.assign(novo, { status: 'pendente', due: quando, notified: false, snoozes: (cur.snoozes || 0) + 1 });
  else if (r === 'voltar') Object.assign(novo, { status: 'pendente', doneAt: null, notified: cur.due <= Date.now() });
  await dbPut(novo);
  checkinOpen = null; dismissed.delete(id); closeNotification(id);
  if ($('#sheet').classList.contains('show')) closeSheet();
  await refresh();
  const med = remedioDe(novo), q = med ? restam(med) : null;
  const msg = r === 'feito' ? `Anotado: tomou ${nomeDose(novo)}${q != null ? ` · restam ${fmtQ(q)}` : ''}` : r === 'nao' ? 'Anotado como não tomado' : r === 'adiar' ? `Lembro de novo às ${hhmm(quando)}` : 'Voltou para pendente';
  toast(msg, 'Desfazer', async () => { await dbPut(prev); refresh(); });
  setTimeout(nextCheckin, 600);
}
function openDose(d) {
  const r = remedioDe(d), feito = d.status === 'feito', pend = dosePend(d), futura = pend && d.due > Date.now();
  if (pend && !futura) checkinOpen = d.id;
  const quando = feito ? `tomado ${sod(d.doneAt) === sod() ? 'às ' + hhmm(d.doneAt) : dayLabel(d.due).toLowerCase()}` : futura ? `${sod(d.due) === sod() ? 'hoje' : dayLabel(d.due).toLowerCase()} às ${hhmm(d.due)}` : `era ${whenLabel(d.due).toLowerCase()}`;
  openSheet(`<div class="checkin"><div class="bell"><i class="ic i-pill"></i></div>
    <div class="q">${feito ? 'Dose tomada' : futura ? 'Próxima dose' : 'Já tomou?'}</div>
    <div class="what quebra">${esc(nomeDose(d))}${r && r.meta.dose ? '<br>' + esc(r.meta.dose) : ''}<br><small>${quando}${d.meta.res === 'nao' ? ' · marcada como não tomada' : ''}</small></div>
    ${feito ? '<button class="big ghost" data-d="voltar">Desmarcar</button>' : `<div class="ans" ${pend ? '' : 'style="grid-template-columns:1fr 1fr"'}>
      <button class="a-done" data-d="feito"><span class="e"><i class="ic i-circle-check"></i></span>Tomei</button>
      ${pend ? '<button class="a-snz" data-d="adiar"><span class="e"><i class="ic i-hourglass"></i></span>Adiar</button>' : ''}
      <button class="a-no" data-d="nao"><span class="e"><i class="ic i-circle-x"></i></span>Não tomei</button></div>`}
    ${!feito && !futura && d.due < Date.now() - ESQUECIDA ? '<p class="hint" style="margin-top:var(--e4)">Passou da hora? Antes de tomar atrasado, veja a bula ou pergunte ao médico ou farmacêutico. Não tome em dobro.</p>' : ''}
    <button class="big ghost" id="dDepois" style="margin-top:var(--e3)">${pend && !futura ? 'Responder depois' : 'Fechar'}</button></div>`, (s) => {
    s.querySelectorAll('[data-d]').forEach((b) => (b.onclick = () => {
      if (b.dataset.d !== 'adiar') return responderDose(d.id, b.dataset.d);
      checkinOpen = null;
      const base = Math.max(Date.now(), d.due);
      openSheet(`<h3><i class="ic i-hourglass"></i> Lembrar de novo em…</h3><div class="row2">${[[15, '15 min'], [30, '30 min'], [60, '1 hora'], [120, '2 horas']].map(([m, l]) => `<button class="big ghost" data-m="${m}">${l}</button>`).join('')}</div>`, (s2) => {
        s2.querySelectorAll('[data-m]').forEach((x) => (x.onclick = () => responderDose(d.id, 'adiar', base + x.dataset.m * 60e3)));
      });
    }));
    $('#dDepois', s).onclick = closeSheet;
  });
}
function openSemResposta() {
  const l = dosesSemResposta(); if (!l.length) return;
  if (l.length === 1) return openDose(l[0]);
  openSheet(`<h3><i class="ic i-pill"></i> Doses sem resposta</h3><p class="hint">Toque em cada uma para dizer se tomou.</p><div class="list casa">${l.map((d) => `<button class="row" style="width:100%;text-align:left" data-d="${d.id}"><span class="ico"><i class="ic i-pill"></i></span><span class="main"><b class="title" style="display:block">${esc(nomeDose(d))}</b><span class="meta">${whenLabel(d.due)}</span></span></button>`).join('')}</div>`, (s) => {
    s.querySelectorAll('[data-d]').forEach((b) => (b.onclick = () => openDose(acharRegistro(b.dataset.d))));
  });
}

function openRemedio(id) {
  const r = id ? acharRegistro(id) : null, m = (r && r.meta) || { nome: '', dose: '', horarios: ['08:00'], comp: 1, qtd: null, mostrar: false };
  const q0 = r ? restam(r) : null;
  let hs = [...m.horarios], desde = 'amanha';
  openSheet(`<h3><i class="ic i-pill"></i> ${r ? 'Editar remédio' : 'Novo remédio'}</h3><div class="pform casaf">
    <label>Nome<input type="text" id="rNome" value="${esc(m.nome)}" placeholder="Como está na caixa" autocomplete="off"></label>
    <label>Dose<input type="text" id="rDose" value="${esc(m.dose)}" placeholder="Ex.: 1 comprimido de 50 mg"></label>
    <b class="rot">Horários, todos os dias</b>
    <div class="chips" id="rPre">${[['08:00'], ['08:00', '20:00'], ['08:00', '14:00', '20:00']].map((x) => `<button type="button" class="chip" data-h="${x.join()}">${x.length}x ao dia</button>`).join('')}</div>
    <div class="horas" id="rHs"></div>
    <div id="rDesde" class="hidden"><b class="rot">Os novos horários valem a partir de</b><div class="seg" style="grid-template-columns:1fr 1fr"><button type="button" data-k="amanha" aria-pressed="true">Amanhã</button><button type="button" data-k="hoje" aria-pressed="false">Hoje</button></div>
      <p class="hint" style="margin-top:var(--e2)">Se já tomou hoje, deixe em “Amanhã”, para o app não pedir outra dose.</p></div>
    <div class="row2"><label>Comprimidos por dose<input type="text" inputmode="decimal" id="rComp" value="${fmtQ(m.comp || 1)}"></label>
    <label>Quantos restam<input type="text" inputmode="decimal" id="rQtd" value="${q0 == null ? '' : fmtQ(q0)}" placeholder="opcional"></label></div>
    <label class="toggle"><input type="checkbox" id="rMostrar" ${m.mostrar ? 'checked' : ''}><span>Mostrar o nome no aviso<small>Desligado: aparece só “Hora do remédio”.</small></span></label></div>
    <button class="big" id="rOk">Salvar</button>${r ? '<button class="big danger" id="rDel">Excluir remédio</button>' : ''}`, (s) => {
    const mudou = () => [...new Set(hs)].sort().join() !== [...m.horarios].sort().join();
    const pintar = () => {
      $('#rHs', s).innerHTML = hs.map((h, k) => `<span class="hora"><input type="time" value="${h}" data-k="${k}" aria-label="Horário ${k + 1}">${hs.length > 1 ? `<button type="button" data-x="${k}" aria-label="Tirar horário ${h}"><i class="ic i-x"></i></button>` : ''}</span>`).join('') + '<button type="button" class="chip" data-mais="1"><i class="ic i-plus"></i> Horário</button>';
      s.querySelectorAll('#rPre .chip').forEach((c) => c.classList.toggle('on', c.dataset.h === hs.join()));
      $('#rDesde', s).classList.toggle('hidden', !r || !mudou());
    };
    pintar();
    $('#rPre', s).onclick = (e) => { const b = e.target.closest('.chip'); if (b) { hs = b.dataset.h.split(','); pintar(); } };
    $('#rHs', s).onclick = (e) => { const x = e.target.closest('[data-x]'); if (x) { hs.splice(+x.dataset.x, 1); pintar(); } else if (e.target.closest('[data-mais]')) { hs.push(['08:00', '20:00', '14:00', '12:00', '22:00'].find((h) => !hs.includes(h)) || '18:00'); pintar(); } };
    $('#rHs', s).onchange = (e) => { if (e.target.dataset.k) { hs[+e.target.dataset.k] = e.target.value; s.querySelectorAll('#rPre .chip').forEach((c) => c.classList.toggle('on', c.dataset.h === hs.join())); $('#rDesde', s).classList.toggle('hidden', !r || !mudou()); } };
    $('#rDesde', s).onclick = (e) => { const b = e.target.closest('button'); if (!b) return; desde = b.dataset.k; s.querySelectorAll('#rDesde button').forEach((x) => x.setAttribute('aria-pressed', x === b)); };
    $('#rOk', s).onclick = async () => {
      const nome = $('#rNome', s).value.trim(), comp = numQ($('#rComp', s).value), qt = $('#rQtd', s).value.trim(), qtd = qt ? numQ(qt) : null;
      if (!nome) { $('#rNome', s).focus(); toast('Escreva o nome do remédio'); return; }
      if (hs.some((h) => !/^\d{2}:\d{2}$/.test(h))) { toast('Preencha todos os horários'); return; }
      if (!comp) { toast('Confira os comprimidos por dose'); return; }
      if (qt && qtd === null) { toast('Use só números em “Quantos restam”'); return; }
      const agora = Date.now(), novosH = mudou(), novo = { nome, dose: $('#rDose', s).value.trim(), horarios: [...new Set(hs)].sort(), comp, mostrar: $('#rMostrar', s).checked, regraEm: agora };
      if (!r || qtd !== q0) Object.assign(novo, { qtd, qtdEm: agora });
      if (!r) novo.desde = diaISO(); else if (novosH) novo.desde = desde === 'hoje' ? diaISO() : diaISO(at(1, 12));
      const b = $('#rOk', s); b.disabled = true;
      if (r) await mudarMeta(id, (x) => Object.assign(x, novo)); else await dbPut(novoRegistro('remedio', 'Remédio', novo));
      await cuidarDeNovo(); closeSheet(); await refresh();
      if ('Notification' in window && Notification.permission === 'default') toast('Salvo. Falta ligar os avisos', 'Ativar avisos', enableNotifs); else toast('Remédio salvo');
    };
    const d = $('#rDel', s); if (d) d.onclick = async () => {
      if (!d.dataset.c) { d.dataset.c = 1; d.textContent = 'Toque de novo para excluir'; return; }
      closeSheet();
      await dbDel(id); await cuidarDeNovo(); await refresh();
      toast('Remédio excluído, sem mais lembretes', 'Desfazer', async () => { await dbPut({ ...r, deleted: false, meta: { ...r.meta, regraEm: Date.now() } }); await cuidarDeNovo(); refresh(); });
    };
    if (!r) setTimeout(() => $('#rNome', s).focus(), 250);
  });
}

/* ---------- tela Casa ---------- */
let casaAba = 'compras';
const engrenagem = () => '<button class="icon-btn so-cel" data-act="settings" aria-label="Ajustes"><i class="ic i-settings"></i></button>';

function comprasHTML() {
  const l = compras(), ok = l.filter((c) => c.meta.ok), abertas = l.length - ok.length;
  const linha = (c) => `<div class="row ${c.meta.ok ? 'comprado' : ''}"><button class="check ${c.meta.ok ? 'done' : ''}" data-act="compra-ok" data-id="${c.id}" aria-label="${c.meta.ok ? 'Desmarcar' : 'Marcar como comprado'}: ${esc(c.meta.nome)}">${c.meta.ok ? '<i class="ic i-check"></i>' : ''}</button>
    <button class="main" data-act="compra" data-id="${c.id}"><span class="title">${esc(c.meta.nome)}</span>${c.meta.estoque && acharRegistro(c.meta.estoque) ? '<span class="meta"><span><i class="ic i-package"></i> soma no estoque</span></span>' : ''}</button>
    ${c.meta.qtd !== 1 ? `<span class="qt">${fmtQ(c.meta.qtd)}x</span>` : ''}</div>`;
  return `<h2><i class="ic i-shopping-basket"></i> Compras<span class="lado">${abertas ? `${abertas} para comprar` : ''}</span></h2>
    <form class="addc" id="compraForm"><input id="compraNova" type="text" enterkeyhint="done" autocomplete="off" placeholder="Leite, 2 pães…" aria-label="Adicionar à lista"><button class="addb" aria-label="Adicionar"><i class="ic i-plus"></i></button></form>
    ${l.length ? `<div class="list">${l.filter((c) => !c.meta.ok).map(linha).join('')}</div>` : '<div class="empty">Lista vazia. Escreva acima o que falta em casa.<br>Dá para pôr vários de uma vez, com vírgula.</div>'}
    ${abertas ? '<button class="big ghost zap" data-act="lista-enviar"><i class="ic i-message-circle"></i> Enviar lista no WhatsApp</button>' : ''}
    ${ok.length ? `<div class="sub"><span>Comprados (${ok.length})</span><button class="linkbtn" data-act="compras-limpar">Limpar comprados</button></div><div class="list">${ok.map(linha).join('')}</div>` : ''}`;
}
function estoqueHTML() {
  const l = estoques(), n = l.filter(acabando).length;
  return `<h2><i class="ic i-package"></i> Estoque<span class="lado">${n ? `${n} acabando` : ''}</span></h2>
    ${l.length ? `<div class="list">${l.map((e) => { const a = acabando(e), pede = e.meta.msg || ehAgua(e.meta.nome); return `<div class="row est">
      <button class="main" data-act="estoque" data-id="${e.id}"><span class="title">${esc(e.meta.nome)}</span><span class="meta">${a ? '<span class="selo">acabando</span>' : ''}<span>${e.meta.un ? esc(e.meta.un) + ' · ' : ''}mínimo ${fmtQ(e.meta.min)}</span></span></button>
      <div class="passo"><button data-act="est-menos" data-id="${e.id}" aria-label="Tirar 1 de ${esc(e.meta.nome)}" ${e.meta.qtd ? '' : 'disabled'}><i class="ic i-minus"></i></button><b>${fmtQ(e.meta.qtd)}</b><button data-act="est-mais" data-id="${e.id}" aria-label="Pôr 1 em ${esc(e.meta.nome)}"><i class="ic i-plus"></i></button></div>
      ${a ? `<div class="acoes">${naLista(e) ? '<span class="jalista"><i class="ic i-check"></i> Na lista de compras</span>' : `<button data-act="est-lista" data-id="${e.id}"><i class="ic i-shopping-basket"></i> Pôr na lista</button>`}${pede ? `<button data-act="est-pedir" data-id="${e.id}"><i class="ic i-message-circle"></i> ${ehAgua(e.meta.nome) ? 'Pedir água' : 'Pedir'}</button>` : ''}</div>` : ''}</div>`; }).join('')}</div>`
    : '<div class="empty">Nada no estoque ainda.<br>Comece pelo que não pode faltar, como a água.</div>'}
    <button class="big ghost" data-act="estoque-novo"><i class="ic i-plus"></i> Item no estoque</button>`;
}
function remediosHTML() {
  const l = remedios(), hoje = dosesDoDia(sod()), sem = dosesSemResposta().length;
  const perm = 'Notification' in window ? Notification.permission : 'sem';
  const ate = dosesVivas().filter(dosePend).reduce((m, d) => Math.max(m, d.due), 0);
  const falta = isIOS() && !isStandalone() ? 'Para receber avisos no iPhone, primeiro instale o app: Compartilhar → Adicionar à Tela de Início.' : perm === 'granted' ? '' : perm === 'denied' ? 'Os avisos estão bloqueados neste aparelho. Libere nas configurações do navegador.' : perm === 'sem' ? 'Este navegador não recebe avisos.' : 'Os avisos estão desligados neste aparelho.';
  const estado = (d) => (d.status === 'feito' ? ['ok', 'i-check', 'tomada'] : d.meta.res === 'nao' ? ['nao', 'i-x', 'não tomada'] : doseEsquecida(d) ? ['esq', 'i-triangle-alert', 'esquecida'] : ['', 'i-alarm-clock', 'pendente']);
  return `<h2><i class="ic i-pill"></i> Remédios</h2>
    ${l.length && falta ? `<div class="avisoc"><i class="ic i-triangle-alert"></i><span>${falta}</span>${perm === 'default' && !(isIOS() && !isStandalone()) ? '<button data-act="avisos">Ativar avisos</button>' : ''}</div>` : ''}
    ${sem ? `<button class="avisoc" data-act="dose-sem"><i class="ic i-pill"></i><span>${plC(sem, 'dose de dias anteriores sem resposta', 'doses de dias anteriores sem resposta')}</span><u>Ver</u></button>` : ''}
    ${l.length ? `<div class="list">${l.map((r) => { const q = restam(r), dias = diasDeRemedio(r), ds = hoje.filter((d) => d.meta.remedio === r.id); return `<div class="row rem">
      <button class="main" data-act="remedio" data-id="${r.id}"><span class="title">${esc(r.meta.nome)}</span><span class="meta">${r.meta.dose ? `<span>${esc(r.meta.dose)}</span>` : ''}<span><i class="ic i-alarm-clock"></i> ${r.meta.horarios.join(' · ')}</span></span>
      ${q != null ? `<span class="meta">${remedioAcabando(r) ? '<span class="selo">acabando</span>' : ''}<span>${q === 1 ? 'resta 1' : `restam ${fmtQ(q)}`}${dias ? ` · dá para ${plC(dias, 'dia', 'dias')}` : ''}</span></span>` : ''}</button>
      ${ds.length ? `<div class="hoje"><span>Hoje</span>${ds.map((d) => { const [c, i, t] = estado(d); return `<button class="dz ${c}" data-act="dose" data-id="${d.id}" aria-label="${hhmm(d.due)}, ${t}"><i class="ic ${i}"></i>${hhmm(d.due)}</button>`; }).join('')}</div>` : ''}</div>`; }).join('')}</div>`
    : '<div class="empty">Toma remédio todo dia?<br>Cadastre aqui e as doses aparecem em “Seu dia”.</div>'}
    <button class="big ghost" data-act="remedio-novo"><i class="ic i-plus"></i> Remédio</button>
    <p class="hint honesto"><b>Não use como seu único lembrete.</b> O aviso pode atrasar ou não chegar.${ate ? ` Os lembretes estão prontos até ${ddmm(ate)}.` : ''}</p>
    <details class="help"><summary>Como funcionam os avisos</summary><ul><li>Precisa do app instalado no celular e dos avisos ligados.</li><li>Pode atrasar, por exemplo sem internet ou com o celular economizando bateria.</li><li>O app prepara 14 dias de lembretes. <b>Se passar 14 dias sem abrir o app, eles param.</b> Abrir já renova.</li><li>Em remédio que não pode falhar, use também o alarme do celular.</li></ul></details>`;
}
function renderCasa() {
  const n = comprasAbertas().length, e = deCasa('estoque').filter(acabando).length, d = dosesDoDia(sod()).filter(doseEsquecida).length;
  const abas = [['compras', 'Compras', n], ['estoque', 'Estoque', e], ['remedios', 'Remédios', d]];
  return `<header class="top"><h1>Casa<small>Compras, estoque e remédios</small></h1>${engrenagem()}</header>
  <div class="seg abas" role="group" aria-label="Partes da casa">${abas.map(([k, l, q]) => `<button data-act="casa-aba" data-k="${k}" aria-pressed="${casaAba === k}">${l}${q ? ` <span class="n">${q}</span>` : ''}</button>`).join('')}</div>
  <div class="casa" data-aba="${casaAba}"><section data-p="compras">${comprasHTML()}</section><section data-p="estoque">${estoqueHTML()}</section><section data-p="remedios">${remediosHTML()}</section></div>`;
}
// a tela se redesenha quando chega algo da nuvem: não perder o que está sendo digitado
function guardarDigitacao() {
  const i = $('#compraNova'); if (!i) return null;
  return { v: i.value, foco: document.activeElement === i, a: i.selectionStart, b: i.selectionEnd };
}
function mountCasa(g) {
  const i = $('#compraNova');
  if (g) { i.value = g.v; if (g.foco) { i.focus({ preventScroll: true }); i.setSelectionRange(g.a, g.b); } }
  $('#compraForm').onsubmit = async (e) => {
    e.preventDefault();
    const l = lerCompras(i.value); if (!l.length) { i.focus(); return; }
    i.value = ''; i.focus();
    await addCompras(l);
  };
}
// cartão pequeno da tela Hoje, em Atalhos
function casaCard() {
  const n = comprasAbertas().length, ac = deCasa('estoque').filter(acabando), r = remedios().filter(remedioAcabando).length;
  const partes = [n ? plC(n, 'item para comprar', 'itens para comprar') : '', ac.length === 1 ? `${ac[0].meta.nome} acabando` : ac.length ? `${ac.length} itens acabando` : '', r ? plC(r, 'remédio acabando', 'remédios acabando') : ''].filter(Boolean);
  return `<button class="meetcard" data-act="casa" data-k="${n || !ac.length ? 'compras' : 'estoque'}"><span class="ico"><i class="ic i-shopping-basket"></i></span><div><b>Casa</b><span>${esc(partes.join(' · ')) || 'Compras, estoque e remédios'}</span></div></button>`;
}
// linha da dose em "Seu dia"
function doseLinha(d) {
  const feita = d.status === 'feito', nao = !feita && !dosePend(d), esq = doseEsquecida(d), r = remedioDe(d);
  const txt = feita ? 'Tomado' : nao ? (d.meta.res === 'nao' ? 'Não tomado' : 'Sem resposta') : esq ? `Esquecido? Era às ${hhmm(d.due)}` : d.due <= Date.now() ? 'Está na hora' : (r && r.meta.dose) || 'Remédio';
  return `<div class="it a-pessoal ${feita || nao ? 'past' : ''} ${esq ? 'esq' : ''}"><div class="h">${hhmm(feita ? d.doneAt : d.due)}</div><div class="n"><button class="no" data-act="${nao ? 'dose' : 'dose-ok'}" data-id="${d.id}" aria-label="${feita ? 'Desmarcar' : nao ? 'Abrir' : 'Marcar como tomado'}: ${esc(nomeDose(d))}">${feita ? '<i class="ic i-check"></i>' : nao ? '<i class="ic i-x"></i>' : ''}</button></div>
    <button class="c" data-act="dose" data-id="${d.id}"><b>${esc(nomeDose(d))}</b><span><i class="ic i-pill"></i> ${esc(txt)}</span></button></div>`;
}

/* cliques da Casa (o ouvinte geral, no index.html, chama aqui) */
// um toque de cada vez: tocar rápido no + não perde nenhum
let fila = Promise.resolve();
const naFila = (fn) => (fila = fila.then(fn).catch((e) => { console.warn('casa', e); toast('Não consegui salvar. Tente de novo.'); }));
function acaoCasa(a, id, t) {
  if (a === 'casa') { tab = 'casa'; casaAba = t.dataset.k || casaAba; render(); scrollTo(0, 0); }
  else if (a === 'casa-aba') { casaAba = t.dataset.k; render(); }
  else if (a === 'compra-ok') naFila(() => ticarCompra(id));
  else if (a === 'compra') openCompra(id);
  else if (a === 'compras-limpar') { const l = compras().filter((c) => c.meta.ok); apagarCom(l, l.length === 1 ? '1 item limpo' : `${l.length} itens limpos`); }
  else if (a === 'lista-enviar') enviarLista();
  else if (a === 'estoque') openEstoque(id);
  else if (a === 'estoque-novo') openEstoque(null);
  else if (a === 'est-mais') naFila(() => mexerEstoque(id, 1));
  else if (a === 'est-menos') naFila(() => mexerEstoque(id, -1));
  else if (a === 'est-lista') naFila(() => porNaLista(id));
  else if (a === 'est-pedir') pedirEstoque(id);
  else if (a === 'remedio') openRemedio(id);
  else if (a === 'remedio-novo') openRemedio(null);
  else if (a === 'dose') { const d = acharRegistro(id); if (d) openDose(d); }
  else if (a === 'dose-ok') { const d = acharRegistro(id); if (d) responderDose(id, d.status === 'feito' ? 'voltar' : 'feito'); }
  else if (a === 'dose-sem') openSemResposta();
  else if (a === 'avisos') enableNotifs();
}
