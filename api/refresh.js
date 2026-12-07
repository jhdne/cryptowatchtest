import { CFG, CHAINS, authed } from '../lib/config.js';
import { kv, setJ } from '../lib/kv.js';
import { assetsEvm, assetsSol } from '../lib/chains.js';
import { prices } from '../lib/market.js';

// 两段式: 第一次调用启动 Dune 查询, 之后的调用取结果并做资产筛选
export default async function handler(req, res) {
  if (!authed(req)) return res.status(401).json({ error: 'unauthorized' });
  const name = req.query.chain, c = CHAINS[name];
  if (!c) return res.status(400).json({ error: 'chain 取值: ' + Object.keys(CHAINS).join('/') });
  const sol = c.type === 'sol', qid = process.env[sol ? 'DUNE_QUERY_SOL' : 'DUNE_QUERY_EVM'];
  const H = { 'X-Dune-API-Key': process.env.DUNE_API_KEY, 'content-type': 'application/json' };
  try {
    const eid = await kv('GET', 'dune:' + name);
    if (!eid) {
      const j = await (await fetch(`https://api.dune.com/api/v1/query/${qid}/execute`, { method: 'POST', headers: H,
        body: JSON.stringify(sol ? {} : { query_parameters: { chain: c.dune } }) })).json();
      if (!j.execution_id) return res.status(502).json({ error: 'dune 启动失败', detail: j });
      await kv('SET', 'dune:' + name, j.execution_id, 'EX', 7200);
      return res.json({ chain: name, state: 'started' });
    }
    const j = await (await fetch(`https://api.dune.com/api/v1/execution/${eid}/results?limit=1000`, { headers: H })).json();
    if (!j.is_execution_finished) return res.json({ chain: name, state: 'pending' });
    await kv('DEL', 'dune:' + name);
    if (j.state !== 'QUERY_STATE_COMPLETED') return res.status(502).json({ error: 'dune 查询失败', state: j.state });
    const rows = j.result.rows.map(r => ({ a: sol ? r.wallet : String(r.wallet).toLowerCase(),
      wr: +r.winrate, closed: +r.closed, pnl: Math.round(+r.pnl_usd) }));
    const px = await prices();
    const assets = await (sol ? assetsSol : assetsEvm)(c, rows.map(r => r.a), px);
    const ok = rows.map((r, i) => ({ ...r, eth: assets[i] }))
      .filter(r => r.eth != null && r.eth >= CFG.minAssetEth)
      .map(r => ({ ...r, eth: Math.round(r.eth) })).slice(0, CFG.maxWallets);
    const meta = { count: ok.length, candidates: rows.length, updated: Date.now(), short: ok.length < CFG.minWallets };
    if (ok.length) await setJ('wallets:' + name, ok);     // 结果为空时保留旧名单
    await setJ('meta:' + name, meta);
    res.json({ chain: name, state: 'done', ...meta });
  } catch (e) { res.status(500).json({ error: e.message }); }
}
