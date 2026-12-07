import { CHAINS } from '../lib/config.js';
import { pipe } from '../lib/kv.js';

export default async function handler(req, res) {
  try {
    const names = Object.keys(CHAINS);
    const [signals, feed, cal, status, ...metas] = await pipe([['LRANGE', 'signals', 0, 49], ['LRANGE', 'feed', 0, 49],
      ['HGETALL', 'cal'], ['GET', 'status'], ...names.map(n => ['GET', 'meta:' + n])]);
    const c = {};
    for (let i = 0; i < (cal || []).length; i += 2) c[cal[i]] = +cal[i + 1];
    res.setHeader('cache-control', 'no-store');
    res.json({ signals: signals.map(JSON.parse), feed: feed.map(JSON.parse), cal: c, status: status && JSON.parse(status),
      chains: Object.fromEntries(names.map((n, i) => [n, metas[i] && JSON.parse(metas[i])])) });
  } catch (e) { res.status(500).json({ error: e.message }); }
}
