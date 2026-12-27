const CACHE = 'container-log-cf-v1';

// Only precache local assets — external CDN URLs can fail caches.addAll()
// and cause the entire SW install to be rejected, killing the install prompt.
const PRECACHE = [
  '/app/',
  '/app/manifest.json',
  '/app/icon-192-192-any.png',
  '/app/icon-512-512-any.png',
  '/app/icon-192-192-maskable.png',
  '/app/icon-512-512-maskable.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const { request } = e;
  const url = new URL(request.url);

  // API calls: network-first, fall back to a minimal offline response
  if (url.pathname.startsWith('/api/')) {
    e.respondWith(
      fetch(request).catch(() =>
        new Response(JSON.stringify([]), {
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );
    return;
  }

  // Only cache the app's own files; leave the site and other origins alone
  if (url.origin !== self.location.origin || !url.pathname.startsWith('/app/')) return;

  // Everything else: cache-first, update cache in background
  e.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request).then((response) => {
        if (response.ok) {
          caches.open(CACHE).then((c) => c.put(request, response.clone()));
        }
        return response;
      });
      return cached || network;
    })
  );
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (_) {}
  event.waitUntil(
    self.registration.showNotification(data.title || 'ContainerLog reminder', {
      body: data.body || 'An item is approaching its expiry date.',
      icon: '/app/icon-192-192-any.png',
      badge: '/app/icon-192-192-any.png',
      tag: data.stickerId ? `expiry-${data.stickerId}` : 'expiry-reminder',
      data: { url: data.url || '/app/', stickerId: data.stickerId || null },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = event.notification.data?.url || '/app/';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        if ('focus' in client) {
          client.navigate(target);
          return client.focus();
        }
      }
      return clients.openWindow(target);
    })
  );
});
