import crypto from 'node:crypto';
import { viewer } from '../lib/config.js';
import { kv } from '../lib/kv.js';
import { keygen } from '../lib/push.js';

const HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/;

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  if ('keygen' in req.query) return res.json(keygen());         // 一次性生成 VAPID 密钥, 复制进环境变量
  if (!viewer(req)) return res.status(401).json({ error: 'key' });
  try {
    if (req.method === 'GET') {
      if ('latest' in req.query) { const s = await kv('LINDEX', 'signals', 0); return res.json(s ? JSON.parse(s) : null); }
      return res.json({ key: process.env.VAPID_PUBLIC || null });
    }
    const ep = String(req.body?.endpoint || '');
    let host = ''; try { host = new URL(ep).hostname; } catch {}
    if (!ep.startsWith('https://') || !HOSTS.test(host)) return res.status(400).json({ error: '无效的推送地址' });
    const id = crypto.createHash('sha1').update(ep).digest('hex');
    await (req.method === 'DELETE' ? kv('HDEL', 'subs', id) : kv('HSET', 'subs', id, ep));
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
}
