// Кешує лише оболонку застосунку. Дані пари завжди беруться із Supabase і не кешуються.
const CACHE = 'mi-shell-v24';
const SHELL = ['./', './index.html', './pet.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './apple-touch-icon.png', './badge-72.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(fetch(req, { cache:'no-cache' }).then(res => {
    const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); return res;
  }).catch(() => caches.match(req).then(r => r || caches.match('./index.html'))));
});

// ───── Push-сповіщення ─────
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Ми ❤️', {
    body: d.body || '',
    icon: 'icon-192.png',
    badge: 'badge-72.png',
    tag: d.tag || undefined,
    renotify: !!d.tag,
    data: { url: d.url || './' }
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope);
  const tab = url.hash.slice(1);
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    for (const c of cs) {
      if (c.url.startsWith(self.registration.scope)) {
        if (/pet\.html$/.test(url.pathname)) return c.focus().then(w => (w || c).navigate ? (w || c).navigate(url.href) : self.clients.openWindow(url.href)).catch(() => self.clients.openWindow(url.href));
        c.postMessage({ tab }); return c.focus();
      }
    }
    return self.clients.openWindow(url.href);
  }));
});
