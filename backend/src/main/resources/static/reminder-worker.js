// RotaHava service worker: makes the app installable and shows reminder results sent by the server.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('push', event => {
  let message = {};
  try {
    message = event.data ? event.data.json() : {};
  } catch {
    message = {body: event.data?.text() ?? ''};
  }
  event.waitUntil(self.registration.showNotification(message.title || 'RotaHava', {
    body: message.body || 'Yolculuğun için tahmin yeniden kontrol edildi.',
    icon: './icon-192.png',
    badge: './icon-192.png',
    lang: 'tr',
    tag: 'rotahava-' + (message.title || 'hatirlatma'),
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({type: 'window', includeUncontrolled: true});
    const existing = windows.find(client => client.url.startsWith(self.registration.scope));
    if (existing) await existing.focus();
    else await self.clients.openWindow(new URL('index.html', self.registration.scope));
  })());
});
