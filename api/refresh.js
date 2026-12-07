import { CFG, CHAINS, authed } from '../lib/config.js';
import { kv, getJ, setJ } from '../lib/kv.js';
import { assetsEvm, assetsSol } from '../lib/chains.js';
import { prices } from '../lib/market.js';

const DAY = 864e5;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// GeckoTerminal 公共接口; 被限流且配置了 CoinGecko 免费 Demo Key 时改走带 Key 的同名接口
async function gt(path) {
  const o = { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) };
  let r = await fetch('https://api.geckoterminal.com/api/v2/networks/' + path, o);
  if (r.status === 429 && process.env.CG_DEMO_KEY)
    r = await fetch('https://api.coingecko.com/api/v3/onchain/networks/' + path,
      { ...o, headers: { ...o.headers, 'x-cg-demo-api-key': process.env.CG_DEMO_KEY } });
  if (!r.ok) throw new Error('geckoterminal ' + r.status);
  return (await r.json()).data || [];
}

// ① 发现: 热门池子里的大额成交 → 交易发起地址
async function discover(c, S, now) {
  if (!S.pools?.length || now - (S.pt || 0) > 6 * 3600e3) {       // 每 6 小时换一批热门池
    S.pools = (await gt(`${c.gt}/trending_pools`)).map(p => p.attributes.address);
    S.pt = now; S.pi = 0; S.ps = {};
    return;
  }
  for (let k = 0; k < 2; k++) {                                    // 每次 2 个池子, 控制请求频率
    const pool = S.pools[S.pi++ % S.pools.length], since = S.ps[pool] || 0;
    let newest = since;
    for (const t of await gt(`${c.gt}/pools/${pool}/trades?trade_volume_in_usd_greater_than=${CFG.discUsd}`)) {
      const a = t.attributes, ts = Date.parse(a.block_timestamp) || 0;
      if (ts <= since || !a.tx_from_address) continue;             // 已统计过
      newest = Math.max(newest, ts);
      const w = c.type === 'sol' ? a.tx_from_address : a.tx_from_address.toLowerCase();
      const x = S.w[w] || (S.w[w] = { n: 0, v: 0 });
      x.n++; x.v = Math.round(x.v + (+a.volume_in_usd || 0)); x.l = now;
    }
    S.ps[pool] = newest;
  }
}

// ② 资产门槛(免费 RPC): 2=达标 1=不达标或合约
async function assetPhase(c, S, now) {
  const todo = Object.entries(S.w).filter(([, x]) => x.st == null || (x.st === 1 && now - x.ct > 7 * DAY))
    .sort((a, b) => b[1].v - a[1].v).slice(0, 40).map(([w]) => w);
  if (!todo.length) return;
  const as = await (c.type === 'sol' ? assetsSol : assetsEvm)(c, todo, await prices());
  todo.forEach((w, i) => {
    if (as[i] == null) return;                                     // 查询失败, 下次再查
    Object.assign(S.w[w], { e: Math.round(as[i]), ct: now, st: as[i] >= CFG.minAssetEth ? 2 : 1 });
  });
}

// ③ 胜率核验(Mobula, 每次 5 点): 只查资产达标的地址, 受月度额度限制
async function winPhase(c, S, now) {
  const key = process.env.MOBULA_API_KEY;
  if (!key) throw new Error('未配置 MOBULA_API_KEY');
  const todo = Object.entries(S.w).filter(([, x]) => x.st === 2 && (!x.vt || now - x.vt > CFG.recheckDays * DAY))
    .sort((a, b) => (a[1].vt || 0) - (b[1].vt || 0) || b[1].v - a[1].v).slice(0, 4);
  if (!todo.length) return;
  const used = await kv('INCRBY', 'mob:' + new Date(now).toISOString().slice(0, 7), todo.length * 5);
  if (used > CFG.mobCredits) throw new Error('本月 Mobula 额度已用完, 下月自动恢复');
  for (const [w, x] of todo) {
    const r = await fetch(`https://api.mobula.io/api/2/wallet/analysis?wallet=${w}&blockchains=${encodeURIComponent(c.mob)}&period=30d`,
      { headers: { Authorization: key }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error('mobula ' + r.status + ' ' + (await r.text()).slice(0, 100));
    const d = (await r.json()).data || {}, st = d.stat || d;
    let win = 0, all = 0;                                          // 按代币收益率分布统计: 负区间为亏
    for (const [k, n] of Object.entries(d.winRateDistribution || {})) { all += +n || 0; if (!/^<?\s*-/.test(k)) win += +n || 0; }
    Object.assign(x, { vt: now, wr: all ? +(win / all).toFixed(3) : 0, cl: all, pnl: Math.round(+st.periodRealizedPnlUSD || 0) });
    await sleep(1100);                                             // 免费档限速每秒 1 次
  }
}

async function syncHelius(addrs, host) {
  const key = process.env.HELIUS_API_KEY, base = 'https://api.helius.xyz/v0/webhooks', id = await kv('GET', 'helius:id');
  const r = await fetch(`${base}${id ? '/' + id : ''}?api-key=${key}`, { method: id ? 'PUT' : 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ webhookURL: `https://${host}/api/hook`, webhookType: 'enhanced', accountAddresses: addrs,
      transactionTypes: (process.env.HELIUS_TX_TYPES || 'SWAP').split(','), authHeader: process.env.CRON_SECRET }) });
  const j = await r.json();
  if (!r.ok) throw new Error('helius: ' + JSON.stringify(j).slice(0, 160));
  if (!id && j.webhookID) await kv('SET', 'helius:id', j.webhookID);
}

export default async function handler(req, res) {
  if (!authed(req)) return res.status(401).json({ error: 'unauthorized' });
  const names = Object.keys(CHAINS), now = Date.now();
  const n = req.query.chain || names[Math.floor(now / 60e3) % names.length], c = CHAINS[n];   // 按分钟轮转
  if (!c) return res.json({ error: 'chain 取值: ' + names.join('/') });
  const errs = [];
  try {
    const S = (await getJ('cand:' + n)) || { w: {}, ps: {} };
    for (const [label, fn] of [['发现', discover], ['资产', assetPhase], ['胜率', winPhase]])
      try { await fn(c, S, now); } catch (e) { errs.push(label + ': ' + e.message); }   // 单步失败不影响其余步骤

    const all = Object.entries(S.w);
    const good = all.filter(([, x]) => x.st === 2 && x.vt && x.wr > 0.6 && x.wr <= 0.95 && x.cl >= CFG.minClosed)
      .sort((a, b) => b[1].pnl - a[1].pnl).slice(0, CFG.maxWallets);
    const sig = good.map(([a]) => a).sort().join(',');
    if (sig !== S.sig && good.length) {                            // 名单有变化才写库
      const list = good.map(([a, x]) => ({ a, wr: x.wr, closed: x.cl, pnl: x.pnl, eth: x.e }));
      try {
        if (c.type === 'sol') await syncHelius(list.map(x => x.a), req.headers.host);
        await setJ('wallets:' + n, list); S.sig = sig;
      } catch (e) { errs.push('同步: ' + e.message); }
    }
    if (all.length > CFG.poolMax) {                                // 候选池上限: 保留资产达标的, 其余按成交额淘汰
      const keep = new Set(all.filter(([, x]) => x.st === 2 || now - (x.l || 0) < DAY)
        .sort((a, b) => (b[1].st === 2) - (a[1].st === 2) || b[1].v - a[1].v).slice(0, CFG.poolMax).map(([w]) => w));
      for (const [w] of all) if (!keep.has(w)) delete S.w[w];
    }
    await setJ('cand:' + n, S);
    const meta = { count: good.length, candidates: all.length, rich: all.filter(([, x]) => x.st === 2).length,
      verified: all.filter(([, x]) => x.vt).length, updated: now, short: good.length < CFG.minWallets,
      ...(errs.length ? { error: errs.join(' | ') } : {}) };
    await setJ('meta:' + n, meta);
    res.json({ chain: n, ...meta });
  } catch (e) { res.json({ chain: n, error: e.message }); }
}
