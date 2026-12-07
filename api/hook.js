import { authed } from '../lib/config.js';
import { getJ } from '../lib/kv.js';
import { run } from '../lib/engine.js';

export default async function handler(req, res) {
  if (!authed(req)) return res.status(401).end();
  try {
    const cand = [];
    for (const tx of Array.isArray(req.body) ? req.body : []) {
      if (tx.transactionError) continue;
      const w = tx.feePayer, net = {};
      let paid = (tx.nativeTransfers || []).some(n => n.fromUserAccount === w && n.amount > 1e6);
      for (const t of tx.tokenTransfers || []) {
        if (t.toUserAccount === w) net[t.mint] = (net[t.mint] || 0) + t.tokenAmount;
        if (t.fromUserAccount === w) { net[t.mint] = (net[t.mint] || 0) - t.tokenAmount; paid = true; }
      }
      if (paid) for (const [mint, v] of Object.entries(net))
        if (v > 1e-9) cand.push({ chain: 'sol', wallet: w, token: mint, qty: v, tx: tx.signature });
    }
    let signals = 0;
    if (cand.length) {
      const ws = new Set((await getJ('wallets:sol', [])).map(x => x.a));
      signals = await run(cand.filter(b => ws.has(b.wallet)));
    }
    res.json({ ok: true, signals });
  } catch (e) { console.error('hook', e); res.json({ ok: false, error: e.message }); }
}
