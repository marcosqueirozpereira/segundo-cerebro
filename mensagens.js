/* Segundo Cérebro — Mensagens prontas e Meus dados
   - "Meus dados" (nome, endereço, telefone, Pix) ficam num registro type='perfil'.
   - Cada mensagem pronta é um registro type='modelo'.
   Os dois ficam fora das listas e da busca (o texto indexado é só o título; o conteúdo vai em meta).
   Variáveis no texto: {saudacao} {nome} {endereco} {telefone} {pix} {data}
   Qualquer outra {variavel} é perguntada na hora; {variavel=padrão} já vem preenchida. */

// compra, estoque, remedio e dose: ver casa.js
const CFG_TYPES = new Set(['modelo', 'perfil', 'compra', 'estoque', 'remedio', 'dose']);
let cfgItems = [];
function separarCfg(all) {
  cfgItems = all.filter((i) => CFG_TYPES.has(i.type));
  return all.filter((i) => !CFG_TYPES.has(i.type));
}

const PERFIL_CAMPOS = [
  ['nome', 'Nome (como assina)', 'Ex.: Marcos Queiroz'],
  ['endereco', 'Endereço', 'Rua, número, apto…'],
  ['telefone', 'Telefone', '(81) 9…'],
  ['pix', 'Chave Pix', 'e-mail, CPF ou telefone'],
  ['sobre', 'Quem é você (ajuda a IA)', 'Ex.: professora, líder dos jovens na igreja'],
];
const perfilItem = () => cfgItems.find((i) => i.type === 'perfil');
const meuPerfil = () => (perfilItem() && perfilItem().meta) || {};
// "eu", o nome de "Meus dados" ou o primeiro nome dele, com ou sem "Pr.", "Dra."…
function souEu(quem) {
  const limpo = (s) => norm(s).replace(/^(pr|pra|pastora?|dra?|sra?|prof|profa)\.?\s+/, '').trim();
  const q = limpo(quem), n = limpo(meuPerfil().nome);
  return q === 'eu' || (!!n && !!q && (q === n || q === n.split(/\s+/)[0]));
}
const modelos = () => cfgItems.filter((i) => i.type === 'modelo' && !String(i.meta?.uso || '').startsWith('niver')).sort((a, b) => (a.meta?.titulo || '').localeCompare(b.meta?.titulo || '', 'pt-BR'));

function saudacao() { const h = new Date().getHours(); return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'; }
const VAR_RE = /\{([\p{L}\d_]+)(?:=([^}]*))?\}/gu;
const semAcento = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function autoVars() {
  const p = meuPerfil();
  return { saudacao: saudacao(), nome: p.nome || '', endereco: p.endereco || '', telefone: p.telefone || '', pix: p.pix || '', data: new Date().toLocaleDateString('pt-BR') };
}
/* variáveis que precisam ser perguntadas (as que não são automáticas) */
function perguntas(texto) {
  const auto = autoVars(), out = [], vistos = new Set();
  for (const m of String(texto).matchAll(VAR_RE)) {
    const k = semAcento(m[1]);
    if (k in auto || vistos.has(k)) continue;
    vistos.add(k); out.push({ k, rotulo: m[1], padrao: m[2] || '' });
  }
  return out;
}
function preencher(texto, respostas) {
  const auto = autoVars();
  return String(texto).replace(VAR_RE, (_, nome, padrao) => {
    const k = semAcento(nome);
    if (k in auto) return auto[k];
    const v = respostas[k];
    return v != null && v !== '' ? v : padrao || '';
  });
}
const faltaPerfil = (texto) => {
  const auto = autoVars();
  return [...new Set([...String(texto).matchAll(VAR_RE)].map((m) => semAcento(m[1])).filter((k) => k in auto && !auto[k]))];
};

function novoRegistro(type, text, meta) {
  const now = Date.now();
  return { id: uid(), type, text, tags: [], createdAt: now, updatedAt: now, due: null, status: null, notified: false, snoozes: 0, meta };
}

const MODELO_AGUA = {
  emoji: '💧', titulo: 'Pedir galão de água', tel: '',
  texto: '{saudacao}! Estou precisando de {quantidade=um} galão INDAIÁ de 20L.\n\nO pagamento será no pix.\n\nMeu endereço: {endereco}\n\n{nome}',
};

/* ---------- lista ---------- */
function openMensagens() {
  const ms = modelos();
  openSheet(`<h3><i class="ic i-message-circle"></i> Mensagens prontas</h3>
    <p class="hint">Toque numa mensagem: ela é preenchida com os seus dados e abre no WhatsApp para você enviar.</p>
    <div style="display:flex;gap:var(--e2);margin:var(--e2) 0">
        <button class="big ghost" id="niverUsar" style="flex:1;text-align:left"><i class="ic i-cake"></i> Aniversário e casamento</button>
        <button class="big ghost" id="niverEditar" style="width:56px" aria-label="Editar modelo de aniversário"><i class="ic i-pencil"></i></button></div>
    ${ms.length ? ms.map((m) => `<div style="display:flex;gap:var(--e2);margin:var(--e2) 0">
        <button class="big ghost" data-usar="${m.id}" style="flex:1;text-align:left">${esc(m.meta?.emoji || '💬')} ${esc(m.meta?.titulo || 'Mensagem')}</button>
        <button class="big ghost" data-editar="${m.id}" style="width:56px" aria-label="Editar"><i class="ic i-pencil"></i></button></div>`).join('')
      : `<div class="empty">Nenhuma mensagem ainda.</div>
         <button class="big ghost" id="exAgua" style="margin-top:var(--e2)"><i class="ic i-droplet"></i> Criar exemplo: pedir galão de água</button>`}
    <button class="big" id="nova" style="margin-top:var(--e3)"><i class="ic i-plus"></i> Nova mensagem</button>
    <button class="big ghost" id="perfil" style="margin-top:var(--e3)"><i class="ic i-user-round"></i> Meus dados${meuPerfil().nome ? ' · ' + esc(meuPerfil().nome) : ' (preencher)'}</button>`, (s) => {
    s.querySelectorAll('[data-usar]').forEach((b) => (b.onclick = () => openUsarModelo(b.dataset.usar)));
    s.querySelectorAll('[data-editar]').forEach((b) => (b.onclick = () => openEditarModelo(b.dataset.editar)));
    $('#niverUsar', s).onclick = openEscolherAniversariante;
    $('#niverEditar', s).onclick = () => openModeloNiver(openMensagens);
    $('#nova', s).onclick = () => openEditarModelo(null);
    $('#perfil', s).onclick = () => openPerfil();
    const ex = $('#exAgua', s);
    if (ex) ex.onclick = () => openEditarModelo(null, MODELO_AGUA);
  });
}

/* ---------- usar ---------- */
function openUsarModelo(id) {
  const m = cfgItems.find((i) => i.id === id); if (!m) return;
  const t = m.meta?.texto || '', qs = perguntas(t), falta = faltaPerfil(t);
  openSheet(`<h3>${esc(m.meta?.emoji || '💬')} ${esc(m.meta?.titulo || 'Mensagem')}</h3>
    ${falta.length ? `<p class="hint" style="color:var(--warn-ink)"><i class="ic i-triangle-alert"></i> Faltam seus dados: ${falta.join(', ')}. <button class="chip" id="irPerfil"><i class="ic i-user-round"></i> Preencher</button></p>` : ''}
    ${qs.map((q) => `<label class="hint" style="display:block;margin-top:var(--e2)">${esc(q.rotulo)}</label><input data-q="${q.k}" value="${esc(q.padrao)}" style="width:100%">`).join('')}
    <div class="quote" id="prev" style="white-space:pre-wrap;margin-top:var(--e3)"></div>
    <button class="big" id="wa" style="margin-top:var(--e3)"><i class="ic i-message-circle"></i> Abrir no WhatsApp</button>
    <button class="big ghost" id="copiar" style="margin-top:var(--e3)"><i class="ic i-copy"></i> Copiar texto</button>
    ${m.meta?.tel ? `<p class="hint">Vai para: ${esc(m.meta.tel)}</p>` : '<p class="hint">Sem contato salvo: o WhatsApp pede para você escolher a conversa.</p>'}`, (s) => {
    const resp = () => Object.fromEntries([...s.querySelectorAll('[data-q]')].map((i) => [i.dataset.q, i.value.trim()]));
    const atual = () => preencher(t, resp());
    const pintar = () => { $('#prev', s).textContent = atual(); };
    s.querySelectorAll('[data-q]').forEach((i) => i.addEventListener('input', pintar)); pintar();
    const ip = $('#irPerfil', s); if (ip) ip.onclick = () => openPerfil(() => openUsarModelo(id));
    $('#wa', s).onclick = () => { window.open(waLink(m.meta?.tel || '', atual()), '_blank', 'noopener'); };
    $('#copiar', s).onclick = async () => { try { await navigator.clipboard.writeText(atual()); toast('Copiado'); } catch (e) { toast('Não consegui copiar'); } };
  });
}

/* ---------- criar / editar ---------- */
function openEditarModelo(id, base) {
  const m = id ? cfgItems.find((i) => i.id === id) : null;
  const d = (m && m.meta) || base || { emoji: '💬', titulo: '', texto: '{saudacao}! ', tel: '' };
  const chips = ['saudacao', 'nome', 'endereco', 'telefone', 'pix', 'data'];
  openSheet(`<h3>${m ? '<i class="ic i-pencil"></i> Editar mensagem' : '<i class="ic i-plus"></i> Nova mensagem'}</h3>
    <div style="display:flex;gap:var(--e2)"><input id="emo" value="${esc(d.emoji || '💬')}" style="width:64px;text-align:center" maxlength="4" aria-label="Emoji">
    <input id="tit" placeholder="Nome (ex.: Pedir água)" value="${esc(d.titulo || '')}" style="flex:1"></div>
    <textarea class="cap" id="tx" style="margin-top:var(--e3)">${esc(d.texto || '')}</textarea>
    <p class="hint">Toque para inserir seus dados no texto:</p>
    <div class="chips" id="vars">${chips.map((c) => `<button class="chip" data-v="${c}">{${c}}</button>`).join('')}<button class="chip" data-v="?">+ perguntar na hora</button></div>
    <p class="hint">Ex.: <b>{quantidade=um}</b> pergunta a quantidade e já sugere "um".</p>
    <label class="hint" style="display:block;margin-top:var(--e3)">WhatsApp de quem recebe (opcional)</label>
    <input id="tel" inputmode="tel" placeholder="(81) 9…" value="${esc(d.tel || '')}" style="width:100%">
    <button class="big" id="salvar" style="margin-top:var(--e4)">Salvar</button>
    ${m ? '<button class="big danger" id="apagar">Excluir</button>' : ''}`, (s) => {
    const tx = $('#tx', s);
    const inserir = (str) => { const a = tx.selectionStart ?? tx.value.length, b = tx.selectionEnd ?? a; tx.value = tx.value.slice(0, a) + str + tx.value.slice(b); tx.focus(); tx.selectionStart = tx.selectionEnd = a + str.length; };
    $('#vars', s).onclick = (e) => {
      const b = e.target.closest('[data-v]'); if (!b) return;
      if (b.dataset.v !== '?') return inserir('{' + b.dataset.v + '}');
      const nome = (prompt('O que perguntar na hora? (ex.: quantidade, horário)') || '').trim().replace(/[{}=\s]+/g, '_');
      if (nome) inserir('{' + nome + '}');
    };
    $('#salvar', s).onclick = async () => {
      const meta = { emoji: $('#emo', s).value.trim() || '💬', titulo: $('#tit', s).value.trim(), texto: tx.value.trim(), tel: $('#tel', s).value.trim() };
      if (!meta.titulo || !meta.texto) { toast('Dê um nome e escreva a mensagem.'); return; }
      const reg = m ? { ...m, meta, text: '💬 Mensagem pronta: ' + meta.titulo, updatedAt: Date.now() } : novoRegistro('modelo', '💬 Mensagem pronta: ' + meta.titulo, meta);
      await dbPut(reg); closeSheet(); await refresh(); toast('Mensagem salva');
      setTimeout(openMensagens, 450);
    };
    const ap = $('#apagar', s);
    if (ap) ap.onclick = async () => { if (!ap.dataset.c) { ap.dataset.c = 1; ap.textContent = 'Toque de novo para excluir'; return; } await dbDel(m.id); closeSheet(); await refresh(); toast('Excluída'); setTimeout(openMensagens, 450); };
  });
}

/* ---------- meus dados ---------- */
function openPerfil(depois) {
  const p = meuPerfil();
  openSheet(`<h3><i class="ic i-user-round"></i> Meus dados</h3>
    <p class="hint">Usados nas mensagens prontas. O nome e “Quem é você” também vão para a IA quando você a usa.</p>
    ${PERFIL_CAMPOS.map(([k, l, ph]) => `<label class="hint" style="display:block;margin-top:var(--e2)">${l}</label>
      ${k === 'endereco' ? `<textarea id="p_${k}" rows="2" placeholder="${ph}" style="width:100%">${esc(p[k] || '')}</textarea>` : `<input id="p_${k}" placeholder="${ph}" value="${esc(p[k] || '')}" style="width:100%">`}`).join('')}
    <button class="big" id="salvar" style="margin-top:var(--e4)">Salvar</button>`, (s) => {
    $('#salvar', s).onclick = async () => {
      const meta = Object.fromEntries(PERFIL_CAMPOS.map(([k]) => [k, $('#p_' + k, s).value.trim()]));
      const cur = perfilItem();
      await dbPut(cur ? { ...cur, meta, text: '👤 Meus dados', updatedAt: Date.now() } : novoRegistro('perfil', '👤 Meus dados', meta));
      closeSheet(); await refresh(); toast('Dados salvos');
      setTimeout(depois || openMensagens, 450);
    };
  });
}
