import { CHAINS } from './config.js';
import { kv } from './kv.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

async function goplus(c, token) {
  const u = c.type === 'sol'
    ? `https://api.gopluslabs.io/api/v1/solana/token_security?contract_addresses=${token}`
    : `https://api.gopluslabs.io/api/v1/token_security/${c.id}?contract_addresses=${token}`;
  try {
    const j = await (await fetch(u, { signal: AbortSignal.timeout(8000) })).json();
    return Object.values(j.result || {})[0] || null;
  } catch { return null; }
}

function score(chain, t, g, whales, buy) {
  let Q = 50, T = 50, fatal = false;
  const flags = [], add = (d, msg) => { Q += d; flags.push(msg); };
  // —— 质量 ——
  Q += t.liq >= 5e5 ? 15 : t.liq >= 1e5 ? 8 : t.liq >= 3e4 ? 0 : -20;
  if (t.liq < 3e4) flags.push('流动性低于 $30k');
  if (t.fdv && t.liq / t.fdv < 0.01) add(-5, '流动性/FDV 低于 1%');
  if (t.ageH >= 168) Q += 6;
  if (!g) add(-5, '无安全检测数据');
  else if (chain === 'sol') {
    if (g.mintable?.status === '1') add(-10, '可增发');
    if (g.freezable?.status === '1') add(-15, '可冻结账户');
  } else {
    const hp = g.is_honeypot === '1';
    if (chain === 'robinhood' && hp && g.hidden_owner === '1' && g.owner_change_balance === '1' && !(+g.sell_tax > 0))
      add(-10, 'GoPlus 标记蜜罐(符合 Robinhood 链已知误报特征, 需人工核对)');
    else {
      if (hp || g.cannot_sell_all === '1') { fatal = true; flags.push('蜜罐/无法卖出'); }
      if (g.owner_change_balance === '1
