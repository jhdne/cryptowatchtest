import { CHAINS, authed } from '../lib/config.js';
import { kv, pipe, getJ, setJ } from '../lib/kv.js';
import { scanEvm, scanSol } from '../lib/chains.js';
import { prices } from '../lib/market.js';
import { processBuys, settle } from '../lib/engine.js';
import { research } from '../lib/research.js';
import { format, notify } from '../lib/notify.js';

export default async function handler(req, res) {
  if (!authed(req)) return res.status(401).json({ error: 'unauthorized' });
  if ((await kv('SET', 'lock:scan', 1, 'NX', 'EX', 50)) !== 'OK') return res.json({ skipped: 'locked' });
  const report = {}, names = Object.keys(CHAINS);
  try {
    const px = await prices();
    const rs = await Promise.allSettled(names.map(async n => {
      const c = CHAINS[n], ws = (await getJ('wallets:' + n, [])).map(x => x.a);
      if (!c.rpc) throw new Error('未配置 RPC');
      if (!ws.length) throw new Error('名单为空, 请先运行 refresh');
      return c.type === 'sol' ? scanSol(n, c, ws) : scanEvm(n, c, ws);
    }));
    const buys = [];
    rs.forEach((r, i) => {
      if (r.status === 'fulfilled') { buys.push(...r.value); report[names[i]] = r.value.length + ' 笔候选'; }
      else report[names[i]] = 'ERR ' + r.reason.message;
    });
    const signals = await processBuys(buys, px);
    const done = await Promise.all(signals.map((s, i) => research(s, i < 5)));   // AI 每轮最多 5 条
    for (let i = 0; i < signals.length; i++) {
      const { types, buy: b, token: t, whales } = signals[i], r = done[i];
      const rec = { ts: b.ts, types, chain: b.chain, token: b.token, symbol: t.symbol, name: t.name, wallet: b.wallet,
        eth: b.eth, usd: b.usd, tx: b.tx, whales, ageH: b.ageH, liq: t.liq, fdv: t.fdv, chg24: +t.chg.h24 || 0, url: t.url,
        Q: r.Q, T: r.T, p: r.p, samples: r.samples, flags: r.flags, ai: r.ai };
      await pipe([['LPUSH', 'signals', JSON.stringify(rec)], ['LTRIM', 'signals', 0, 199],
        ['ZADD', 'pending', rec.ts, JSON.stringify({ chain: b.chain, token: b.token, price: t.price, b: r.b, ts: rec.ts, tx: b.tx })]]);
      await notify(format(rec));
    }
    await settle();
    await setJ('status', { ts: Date.now(), report, signals: signals.length });
    res.json({ ok: true, report, signals: signals.length });
  } catch (e) {
    await setJ('status', { ts: Date.now(), report, error: e.message }).catch(() => {});
    res.status(500).json({ error: e.message, report });
  }
}
