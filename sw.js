/* NOARSignal service worker — ใช้แสดงการแจ้งเตือนของระบบ (ไม่แคชไฟล์ใดๆ เพื่อไม่ให้หน้าค้างเวอร์ชันเก่า) */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

// เผื่อใช้กับ Web Push จากเซิร์ฟเวอร์ในอนาคต
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { title: 'NOARSignal', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'NOARSignal', {
    body: d.body || '', icon: '/icon-192.png', badge: '/icon-192.png', tag: d.tag || 'noar', data: { url: d.url || '/app/' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/app/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) if (c.url.indexOf('/app/') >= 0 && 'focus' in c) return c.focus();
    return self.clients.openWindow(url);
  }));
});
