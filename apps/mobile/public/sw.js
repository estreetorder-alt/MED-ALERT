// Shows reminders and alerts when the app is closed, and keeps a copy of the
// app so it still opens without internet. Answers and data are never cached here.
const CACHE = 'app-1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((names) => Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n)))).then(() => self.clients.claim()),
));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const save = (key, res) => {
    if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(key, copy))); }
    return res;
  };
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).then((res) => save('/', res), () => caches.match('/')));
  } else if (url.pathname.startsWith('/_expo/') || url.pathname.startsWith('/assets/')) {
    // These file names change whenever their content does.
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => save(e.request, res))));
  }
});

self.addEventListener('push', (e) => {
  const m = e.data.json();
  e.waitUntil(self.registration.showNotification(m.title, {
    body: m.body, icon: '/icon-192.png', tag: m.tag || undefined, renotify: !!m.tag, requireInteraction: true, vibrate: [400, 200, 400], data: { url: m.url || '/' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data.url, location.origin);
  e.waitUntil((async () => {
    const open = url.origin === location.origin && (await self.clients.matchAll({ type: 'window' }))[0];
    if (open) { await open.focus(); open.postMessage('refresh'); } else await self.clients.openWindow(url.href);
  })());
});
