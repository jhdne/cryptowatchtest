import { CFG, CHAINS, authed } from '../lib/config.js';
import { kv, setJ } from '../lib/kv.js';
import { assetsEvm, assetsSol } from '../lib/chains.js';
import { prices } from '../lib/market.js';

const DAY = 22 * 3600e3, DUNE = 'https://api.dune.com/api/v1';
const H = () => ({ 'X-Dune-API-Key': process.env.DUNE_API_KEY, 'content-type': 'application/json' });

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

async function finish(n, meta) { await setJ('meta:' + n, { updated: Date.now(), ...meta }); await kv('DEL', 'rf:' + n); }

// 返回 null 表示该链在等 Dune, 可以先处理下一条链
async function step(n, c, st, host) {
  const sol = c.type === 'sol';
  if (!st) {                                                    // ① 启动 Dune 查询
    const j = await (await fetch(`${DUNE}/query/${process.env[sol ? 'DUNE_QUERY_SOL' : 'DUNE_QUERY_EVM']}/execute`,
      { method: 'POST', headers: H(), body: JSON.stringify(sol ? {} : { query_parameters: { chain: c.dune } }) })).json();
    if (!j.execution_id) throw new Error('dune 启动失败: ' + JSON.stringify(j).slice(0, 160));
    await setJ('rf:' + n, { eid: j.execution_id, t: Date.now() });
    return { state: 'started' };
  }
  if (st.eid) {                                                 // ② 取结果
    const j = await (await fetch(`${DUNE}/execution/${st.eid}/results?limit=800`, { headers: H() })).json();
    if (!j.is_execution_finished) {
      if (Date.now() - st.t > 45 * 60e3) throw new Error('dune 查询超过 45 分钟未完成');
      return null;
    }
    if (j.state !== 'QUERY_STATE_COMPLETED') throw new Error('dune 查询失败: ' + j.state);
    const rows = j.result.rows.map(r => ({ a: sol ? r.wallet : String(r.wallet).toLowerCase(),
      wr: +r.winrate, closed: +r.closed, pnl: Math.round(+r.pnl_usd) }));
    await setJ('rf:' + n, { rows, i: 0, ok: [] });
    return { state: 'fetched', candidates: rows.length };
  }
  const part = st.rows.slice(st.i, st.i + CFG.step);            // ③ 分批核对 100 ETH 资产门槛
  const assets = await (sol ? assetsSol : assetsEvm)(c, part.map(r => r.a), await prices());
  part.forEach((r, k) => { if (assets[k] != null && assets[k] >= CFG.minAssetEth) st.ok.push({ ...r, eth: Math.round(assets[k]) }); });
  st.i += CFG.step;
  if (st.ok.length < CFG.maxWallets && st.i < st.rows.length) { await setJ('rf:' + n, st); return { state: 'checking', done: st.i, ok: st.ok.length }; }
  const ok = st.ok.slice(0, CFG.maxWallets);                    // ④ 落库
  if (ok.length) { await setJ('wallets:' + n, ok); if (sol) await syncHelius(ok.map(x => x.a), host); }
  await finish(n, { count: ok.length, candidates: st.rows.length, short: ok.length < CFG.minWallets });
  return { state: 'done', count: ok.length };
}

export default async function handler(req, res) {
  if (!authed(req)) return res.status(401).json({ error: 'unauthorized' });
  const names = Object.keys(CHAINS);
  try {
    const v = await kv('MGET', ...names.map(n => 'meta:' + n), ...names.map(n => 'rf:' + n));
    for (let i = 0; i < names.length; i++) {
      const n = names[i], meta = v[i] && JSON.parse(v[i]), st = v[i + names.length] && JSON.parse(v[i + names.length]);
      if (!st && meta && Date.now() - meta.updated < DAY) continue;
      try {
        const r = await step(n, CHAINS[n], st, req.headers.host);
        if (r) return res.json({ chain: n, ...r });
      } catch (e) {                                             // 失败: 保留旧名单, 1 小时后重试
        await finish(n, { ...(meta || {}), updated: Date.now() - DAY + 3600e3, error: e.message });
        return res.json({ chain: n, error: e.message });
      }
    }
    res.json({ state: 'idle' });
  } catch (e) { res.json({ error: e.message }); }
}
