import crypto from 'node:crypto';
import { kv } from './kv.js';

const b64 = b => Buffer.from(b).toString('base64url');

function vapid(endpoint) {
  const pub = Buffer.from(process.env.VAPID_PUBLIC, 'base64url');
  const key = crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: process.env.VAPID_PRIVATE,
    x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33, 65)) } });
  const head = b64(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 43200,
    sub: process.env.VAPID_SUBJECT || 'mailto:admin@example.com' }));
  const sig = crypto.sign('sha256', Buffer.from(head + '.' + body), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${body}.${b64(sig)}, k=${process.env.VAPID_PUBLIC}`;
}

// 发送不带内容的推送, 浏览器收到后自行向 /api/push?latest 取最新信号
export async function pushAll() {
  if (!process.env.VAPID_PRIVATE || !process.env.VAPID_PUBLIC) return;
  const subs = (await kv('HGETALL', 'subs')) || [];
  const jobs = [];
  for (let i = 0; i < subs.length; i += 2) jobs.push((async () => {
    const r = await fetch(subs[i + 1], { method: 'POST', headers: { TTL: '3600', Urgency: 'high', Authorization: vapid(subs[i + 1]) },
      signal: AbortSignal.timeout(6000) });
    if (r.status === 404 || r.status === 410) await kv('HDEL', 'subs', subs[i]);   // 订阅已失效
  })());
  await Promise.allSettled(jobs);
}

export function keygen() {
  const j = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' });
  return { VAPID_PUBLIC: b64(Buffer.concat([Buffer.from([4]), Buffer.from(j.x, 'base64url'), Buffer.from(j.y, 'base64url')])),
    VAPID_PRIVATE: j.d };
}
