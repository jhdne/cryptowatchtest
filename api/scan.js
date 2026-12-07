import { CHAINS, authed } from '../lib/config.js';
import { kv, setJ } from '../lib/kv.js';
import { scanEvm } from '../lib/chains.js';
import { run, settle } from '../lib/engine.js';

export default async function handler(req, res) {
  if (!authed(req)) return res.status(401).json({ error: 'unauthorized' });
  const names = ['base', 'bsc', 'robinhood'], report = {};
  let cur = { pos: {} };
  try {
    const v = await kv('MGET', ...names.map(n => 'wallets:' + n), 'cur');
    if (v[3]) cur = JSON.parse(v[3]);
    const pos = { ...cur.pos }, buys = [];
    const rs = await Promise.allSettled(names.map(async (n, i) => {
      const ws = v[i] ? JSON.parse(v[i]).map(x => x.a) : [];
      if (!ws.length) throw new Error('名单未生成');
      return scanEvm(n, CHAINS[n], ws, pos[n]);
    }));
    rs.forEach((r, i) => {
      if (r.status === 'fulfilled') { buys.push(...r.value.buys); pos[names[i]] = r.value.last; report[names[i]] = 'ok'; }
      else report[names[i]] = String(r.reason.message).slice(0, 120);
    });
    const signals = await run(buys);                 // 成功后才推进游标, 失败下轮重扫(有去重)
    if (new Date().getMinutes() % 10 === 0) await settle();
    await setJ('cur', { pos, ts: Date.now(), report });
    res.json({ ok: true, report, signals });
  } catch (e) {
    await setJ('cur', { pos: cur.pos, ts: Date.now(), report, error: e.message }).catch(() => {});
    res.json({ ok: false, error: e.message, report });
  }
}
