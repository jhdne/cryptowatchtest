self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('push', e => e.waitUntil((async () => {
  let s = null;
  try { s = await (await fetch('/api/push?latest=1&' + self.location.search.slice(1))).json(); } catch {}
  const title = s ? `🐋 ${s.chain.toUpperCase()} $${s.symbol} · ${s.types.includes('A') ? '共识×' + s.whales : '新币首买'}` : '🐋 新的巨鲸信号';
  const body = s ? `${s.eth.toFixed(2)} ETH · 上涨概率约 ${Math.round(s.p * 100)}% · 质量 ${s.Q} / 时机 ${s.T}` : '打开看板查看';
  await self.registration.showNotification(title, { body, tag: s ? s.id : 'whale' });
})()));
self.addEventListener('notificationclick', e => { e.notification.close(); e.waitUntil(self.clients.openWindow('/')); });

