/* Segundo Cérebro — service worker
   - Offline: guarda os arquivos do app em cache.
   - Notificações: trata os botões "Feito" e "+1h" direto no banco (IndexedDB). */
const CACHE = 'sc-v25';
const ASSETS = [
  './', './index.html', './manifest.webmanifest', './config.js', './supabase.js', './parsewhen.js', './pessoas.js', './mensagens.js', './casa.js', './icones.css',
  './icon-192.png', './icon-512.png', './maskable-512.png', './apple-touch-icon.png'
];

// cache: 'reload' busca do servidor: o navegador guarda cópias por 10 min e instalaria a tela velha
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

// Cache primeiro, atualiza em segundo plano (stale-while-revalidate)
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const nav = req.mode === 'navigate';
    const cached = await cache.match(nav ? './index.html' : req); // a tela é sempre o index.html, o mesmo que é atualizado abaixo
    const network = fetch(nav ? req.url : req, { cache: 'no-cache' }).then((res) => {
      if (res && res.ok) cache.put(req.mode === 'navigate' ? './index.html' : req, res.clone());
      return res;
    }).catch(() => null);
    if (cached) { e.waitUntil(network); return cached; }
    const res = await network;
    if (res) return res;
    if (req.mode === 'navigate') return (await cache.match('./index.html')) || Response.error();
    return Response.error();
  })());
});

/* ---------- banco (mesmo esquema do app) ---------- */
function openDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('segundo-cerebro', 2);
    r.onupgradeneeded = (e) => {
      const db = r.result;
      if (!db.objectStoreNames.contains('items')) db.createObjectStore('items', { keyPath: 'id' }).createIndex('createdAt', 'createdAt');
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      if (e.oldVersion === 1) {
        r.transaction.objectStore('items').openCursor().onsuccess = (ev) => { const c = ev.target.result; if (c) { c.update({ ...c.value, _dirty: 1 }); c.continue(); } };
      }
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function updateItem(id, fn) {
  const db = await openDB();
  return new Promise((res, rej) => {
    const t = db.transaction('items', 'readwrite');
    const s = t.objectStore('items');
    const g = s.get(id);
    g.onsuccess = () => { const it = g.result; if (it) { fn(it); it.updatedAt = Date.now(); it._dirty = 1; s.put(it); } };
    t.oncomplete = () => res(g.result);
    t.onerror = () => rej(t.error);
  });
}

async function getSession() {
  const db = await openDB();
  return new Promise((res) => {
    const g = db.transaction('meta', 'readonly').objectStore('meta').get('session');
    g.onsuccess = () => res(g.result); g.onerror = () => res(null);
  });
}
// Tenta salvar direto na nuvem (vale enquanto o login do app estiver válido); senão o app sobe depois.
async function pushToServer(it) {
  try {
    const s = await getSession();
    if (!s || !s.token || s.exp < Date.now() + 30000 || !it) return;
    const iso = (t) => (t ? new Date(t).toISOString() : null);
    await fetch(`${s.url}/rest/v1/items?id=eq.${encodeURIComponent(it.id)}`, {
      method: 'PATCH',
      headers: { apikey: s.key, Authorization: 'Bearer ' + s.token, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ status: it.status, due: iso(it.due), done_at: iso(it.doneAt), notified: !!it.notified, snoozes: it.snoozes || 0, updated_at: iso(it.updatedAt) }),
    });
  } catch (e) { /* sem rede: o app sincroniza ao abrir */ }
}

// Push vindo do servidor (lembrete vencido)
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { title: e.data && e.data.text() }; }
  if (d.kind === 'evento') {
    e.waitUntil(self.registration.showNotification('📅 ' + (d.title || 'Compromisso'), { body: d.body || '', tag: d.id || 'evento', data: { id: d.id, kind: 'evento' }, icon: 'icon-192.png', badge: 'icon-192.png' }));
    return;
  }
  if (d.kind === 'digest') {
    const o = { body: d.body, tag: 'digest-' + d.modo + (d.modo === 'niver' && d.ids ? '-' + d.ids[0] : ''), renotify: true, icon: 'icon-192.png', badge: 'icon-192.png',
      data: { kind: 'digest', modo: d.modo, url: d.url || './', ids: d.ids || [] }, actions: d.actions || [] };
    e.waitUntil(self.registration.showNotification(d.title, o).catch(() => { delete o.actions; return self.registration.showNotification(d.title, o); }));
    return;
  }
  const dose = String(d.id || '').startsWith('dose-'); // remédio (casa.js)
  const opts = {
    body: dose ? 'Já tomou? Toque para responder' : 'Você fez? Toque para responder', tag: d.id || 'lembrete', data: { id: d.id }, requireInteraction: true, renotify: true,
    icon: 'icon-192.png', badge: 'icon-192.png',
    actions: [{ action: 'done', title: dose ? '✅ Tomei' : '✅ Feito' }, { action: 'snooze', title: '⏳ +1h' }],
  };
  e.waitUntil((async () => {
    try { await self.registration.showNotification('⏰ ' + (d.title || 'Lembrete'), opts); }
    catch (err) { delete opts.actions; await self.registration.showNotification('⏰ ' + (d.title || 'Lembrete'), opts); }
    if (self.navigator.setAppBadge) { try { await self.navigator.setAppBadge(); } catch (err) {} }
  })());
});

async function openApp(url, msg) {
  const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  if (list.length) { await list[0].focus(); if (msg) list[0].postMessage(msg); return; }
  await self.clients.openWindow(url);
}
self.addEventListener('notificationclick', (e) => {
  const nd = e.notification.data || {};
  if (nd.kind === 'digest') {
    e.notification.close();
    if (e.action === 'amanha' && nd.ids && nd.ids.length) {
      e.waitUntil(openApp('./?mover=' + nd.ids.join(','), { type: 'mover', ids: nd.ids }));
    } else if (nd.modo === 'niver' && nd.ids && nd.ids[0]) {
      e.waitUntil(openApp('./?pessoa=' + nd.ids[0] + '&msg=1', { type: 'niver', id: nd.ids[0] }));
    } else if (nd.modo === 'semana') {
      e.waitUntil(openApp('./?revisao=1', { type: 'revisao' }));
    } else e.waitUntil(openApp(nd.url || './', null));
    return;
  }
  if (nd.kind === 'evento') { e.notification.close(); e.waitUntil(openApp('./', null)); return; }
  const id = nd.id;
  e.notification.close();
  e.waitUntil((async () => {
    let it = null;
    if (id && e.action === 'done') {
      it = await updateItem(id, (x) => { x.status = 'feito'; x.doneAt = Date.now(); });
      await pushToServer(it);
    } else if (id && e.action === 'snooze') {
      it = await updateItem(id, (x) => { x.due = Date.now() + 3600e3; x.notified = false; x.snoozes = (x.snoozes || 0) + 1; });
      await pushToServer(it);
      // Se o navegador agenda notificações (Notification Triggers), reagenda já.
      if (it && 'showTrigger' in Notification.prototype) {
        try {
          await self.registration.showNotification('⏰ ' + (it.text || '').split('\n')[0].slice(0, 80), {
            body: 'Você fez? Toque para responder', tag: it.id, data: { id: it.id }, requireInteraction: true,
            icon: 'icon-192.png', actions: [{ action: 'done', title: '✅ Feito' }, { action: 'snooze', title: '⏳ +1h' }],
            showTrigger: new TimestampTrigger(it.due)
          });
        } catch (err) { /* ignora */ }
      }
    }
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    list.forEach((c) => c.postMessage({ type: 'refresh' }));
    if (!e.action) {
      if (list.length) {
        await list[0].focus();
        list[0].postMessage({ type: 'checkin', id });
      } else {
        await self.clients.openWindow('./?checkin=' + encodeURIComponent(id || ''));
      }
    }
  })());
});
