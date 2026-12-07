import { CHAINS, viewer } from '../lib/config.js';
import { pipe } from '../lib/kv.js';

export default async function handler(req, res) {
  if (!viewer(req)) return res.status(401).json({ error: 'key' });
  try {
    const names = Object.keys(CHAINS), full = 'full' in req.query;
    const r = await pipe([['MGET', 'cur', ...names.map(n => 'meta:' + n)], ['LRANGE', 'signals', 0, 59],
      ...(full ? [['LRANGE', 'feed', 0, 59], ['HGETALL', 'cal']] : [])]);
    const out = { cur: r[0][0] && JSON.parse(r[0][0]), signals: r[1].map(JSON.parse),
      chains: Object.fromEntries(names.map((n, i) => [n, r[0][i + 1] && JSON.parse(r[0][i + 1])])) };
    if (out.cur) delete out.cur.pos;
    if (full) {
      out.feed = r[2].map(JSON.parse); out.cal = {};
      for (let i = 0; i < (r[3] || []).length; i += 2) out.cal[r[3][i]] = +r[3][i + 1];
    }
    res.setHeader('cache-control', 'public, s-maxage=30, stale-while-revalidate=30');
    res.json(out);
  } catch (e) { res.status(500).json({ error: e.message }); }
}
