/* Entende datas e horas em português dentro de um texto.
   Ex.: "ligar pro dentista amanhã às 10", "sexta 14h30", "dia 20/12 de manhã", "daqui 30 minutos".
   Devolve { due: ms, label, match } ou null. */
(function (root) {
  const DIAS = { domingo: 0, segunda: 1, terca: 2, quarta: 3, quinta: 4, sexta: 5, sabado: 6 };
  const nrm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  function parseWhen(text, nowMs) {
    const now = new Date(nowMs || Date.now());
    const t = nrm(text);
    const hits = [];

    // 1) relativo: "em 2 horas", "daqui 30 min", "daqui a 1h"
    let m = t.match(/\b(?:em|daqui(?: a)?)\s+(\d{1,3})\s*(min(?:uto)?s?|h(?:ora)?s?)\b/);
    if (m) {
      const n = +m[1], ms = /^h/.test(m[2]) ? n * 3600e3 : n * 60e3;
      return { due: now.getTime() + ms, label: /^h/.test(m[2]) ? `em ${n}h` : `em ${n} min`, match: m[0] };
    }

    // 2) dia
    let day = null, dayLabel = '';
    if ((m = t.match(/\bdepois de amanha\b/))) { day = addDays(now, 2); dayLabel = 'depois de amanhã'; hits.push(m[0]); }
    else if ((m = t.match(/\bamanha\b/))) { day = addDays(now, 1); dayLabel = 'amanhã'; hits.push(m[0]); }
    else if ((m = t.match(/\bhoje\b/))) { day = addDays(now, 0); dayLabel = 'hoje'; hits.push(m[0]); }
    else if ((m = t.match(/\b(?:dia\s+)?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/))) {
      let y = m[3] ? (+m[3] < 100 ? 2000 + +m[3] : +m[3]) : now.getFullYear();
      let d = new Date(y, +m[2] - 1, +m[1]);
      if (!m[3] && d < addDays(now, 0)) d = new Date(y + 1, +m[2] - 1, +m[1]);
      day = d; dayLabel = `${String(+m[1]).padStart(2, '0')}/${String(+m[2]).padStart(2, '0')}`; hits.push(m[0]);
    } else if ((m = t.match(/\bdia\s+(\d{1,2})\b(?!\s*(?:h|:|horas?))/))) {
      let d = new Date(now.getFullYear(), now.getMonth(), +m[1]);
      if (d < addDays(now, 0)) d = new Date(now.getFullYear(), now.getMonth() + 1, +m[1]);
      day = d; dayLabel = `dia ${+m[1]}`; hits.push(m[0]);
    } else if ((m = t.match(/\b(?:(proxim[ao]|na|no|nesta|nessa|essa|esta)\s+)?(domingo|segunda|terca|quarta|quinta|sexta|sabado)(?:-feira)?\b/))) {
      const target = DIAS[m[2]];
      let add = (target - now.getDay() + 7) % 7;
      day = addDays(now, add); // hoje mesmo se a hora ainda não passou (resolvido abaixo)
      var sameDay = add === 0; dayLabel = m[2].replace('terca', 'terça').replace('sabado', 'sábado'); hits.push(m[0]);
    }

    // 3) hora
    let h = null, min = 0;
    if ((m = t.match(/\b(?:as|a)\s+(\d{1,2})(?:(?:h|:)(\d{2})?)?\s*(?:h|horas?)?\b/)) && +m[1] <= 23) { h = +m[1]; min = +(m[2] || 0); hits.push(m[0]); }
    else if ((m = t.match(/\b(\d{1,2})(?:h(\d{2})?|:(\d{2}))\b/)) && +m[1] <= 23) { h = +m[1]; min = +(m[2] || m[3] || 0); hits.push(m[0]); }
    else if ((m = t.match(/\bmeio[- ]dia\b/))) { h = 12; hits.push(m[0]); }
    else if ((m = t.match(/\b(?:de|pela|a)\s+manha\b/))) { h = 9; hits.push(m[0]); }
    else if ((m = t.match(/\b(?:de|pela|a)\s+tarde\b/))) { h = 14; hits.push(m[0]); }
    else if ((m = t.match(/\b(?:de|pela|a)\s+noite\b/))) { h = 19; hits.push(m[0]); }
    // "às 7" à noite/tarde: horas pequenas sem contexto → tarde se já passou de manhã? mantemos literal.

    if (day === null && h === null) return null;
    if (day === null) {
      day = addDays(now, 0); dayLabel = 'hoje';
      const cand = new Date(day); cand.setHours(h, min, 0, 0);
      if (cand.getTime() <= now.getTime()) { day = addDays(now, 1); dayLabel = 'amanhã'; }
    }
    if (h === null) h = 9;
    let due = new Date(day); due.setHours(h, min, 0, 0);
    if (typeof sameDay !== 'undefined' && sameDay && due.getTime() <= now.getTime()) { due = new Date(due.getTime() + 7 * 86400000); }
    if (due.getTime() <= now.getTime()) return null;
    return { due: due.getTime(), label: `${dayLabel} ${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`, match: hits.join(' ') };
  }

  function addDays(base, n) { const d = new Date(base); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n); return d; }

  root.parseWhen = parseWhen;
  if (typeof module !== 'undefined') module.exports = { parseWhen };
})(typeof window !== 'undefined' ? window : globalThis);
