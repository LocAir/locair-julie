// Service worker minimal : recevoir les notifications push même quand
// l'onglet/l'app est fermé, et refléter un badge sur l'icône de l'app tant
// que la notification n'a pas été vue (voir clearAppBadge() dans index.html,
// appelé à l'ouverture/premier plan de l'app).
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) {}
  const title = data.title || "Loc'Air Admin";
  const options = {
    body: data.body || '',
    tag:  data.tag || 'locair-admin',
    data: { url: data.url || '/admin/' },
    requireInteraction: true,
  };
  event.waitUntil(Promise.all([
    self.registration.showNotification(title, options),
    (self.navigator && self.navigator.setAppBadge) ? self.navigator.setAppBadge().catch(() => {}) : Promise.resolve(),
    // Prévient les onglets admin ouverts pour qu'ils rechargent les données
    // sans que l'admin ait à cliquer sur la notification (même comportement
    // que transporteur/sw.js — voir listener 'message' dans admin/index.html).
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      list.forEach((c) => c.postMessage({ type: 'locair-push' }));
    }),
  ]));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/admin/';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (c.url.includes('/admin') && 'focus' in c) {
          c.postMessage({ type: 'locair-ouvrir', url });
          return c.focus();
        }
      }
      if (clients.openWindow) return clients.openWindow(url);
    })
  );
});
