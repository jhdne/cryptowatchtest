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
  // —— 质量分 ——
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
      if (g.owner_change_balance === '1') add(-25, '所有者可改余额');
      if (g.hidden_owner === '1') add(-8, '隐藏所有者');
    }
    if (+g.sell_tax > 0.1 || +g.buy_tax > 0.1) add(-20, '买卖税高于 10%');
    if (g.is_open_source === '0') add(-15, '合约未开源');
    if (g.is_mintable === '1') add(-8, '可增发');
    if (g.is_blacklisted === '1') add(-5, '有黑名单功能');
  }
  const hc = +(g?.holder_count || 0);
  if (hc) Q += hc >= 2000 ? 8 : hc < 200 ? -8 : 0;
  let top = (Array.isArray(g?.holders) ? g.holders : [])
    .filter(h => +h.is_contract !== 1 && +h.is_locked !== 1).slice(0, 10).reduce((s, h) => s + (+h.percent || 0), 0);
  if (top > 1.5) top /= 100;                       // 兼容百分数格式
  if (top > 0.5) add(-15, `前十大非合约地址持仓 ${Math.round(top * 100)}%`);
  // —— 时机分 ——
  const c24 = +t.chg.h24 || 0, c1 = +t.chg.h1 || 0;
  T += c24 > 200 ? -20 : c24 > 80 ? -8 : c24 >= -30 ? 8 : -5;
  if (c24 > 200) flags.push('24 小时涨幅超 200%, 追高风险');
  if (c1 > 40) T -= 10;
  const bs = t.buys1 / Math.max(1, t.sells1);
  T += bs > 1.3 ? 8 : bs < 0.7 ? -8 : 0;
  const turn = t.vol24 / Math.max(1, t.liq);
  T += turn > 20 ? -8 : turn >= 0.5 ? 6 : -4;
  if (turn > 20) flags.push('换手异常高, 可能刷量');
  if (t.vol1 * 24 > t.vol24 * 1.5) T += 8;         // 近 1 小时放量
  T += whales >= 3 ? 18 : whales === 2 ? 12 : 0;
  if (buy.usd > t.liq * 0.05) { T -= 6; flags.push('该笔买入超过池子流动性 5%'); }
  Q = clamp(Q, 0, 100); T = clamp(T, 0, 100);
  const S = 0.55 * Q + 0.45 * T;
  return { Q: Math.round(Q), T: Math.round(T), S: Math.round(S), b: Math.min(4, Math.floor(S / 20)),
    fatal, flags, p0: fatal ? 0.03 : 0.2 + 0.45 * S / 100, holders: hc };
}

const SYS = `你是链上代币研究员。只能依据用户给出的 JSON 数据判断，不得编造团队、叙事、新闻等数据里没有的信息，数据不足就直说。
从"币质量"和"买入时机"两方面评价。只输出 JSON：
{"summary":"两三句结论","bull":["最多3条"],"bear":["最多3条"],"adjust":整数}
adjust 是对基础胜率的修正，单位百分点，范围 -10 到 10。`;

async function ai(facts) {
  if (!process.env.AI_API_KEY) return null;
  try {
    const r = await fetch((process.env.AI_BASE_URL || 'https://api.caprioletech.com/v1') + '/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + process.env.AI_API_KEY },
      body: JSON.stringify({ model: process.env.AI_MODEL || 'claude-latest',
        messages: [{ role: 'system', content: SYS }, { role: 'user', content: JSON.stringify(facts) }] }),
      signal: AbortSignal.timeout(25000) });
    const txt = (await r.json()).choices[0].message.content;
    return JSON.parse(txt.slice(txt.indexOf('{'), txt.lastIndexOf('}') + 1));
  } catch (e) { console.error('ai', e.message); return null; }
}

export async function research(sig, useAI = true) {
  const { buy, token: t, whales } = sig, c = CHAINS[buy.chain];
  const g = await goplus(c, buy.token);
  const s = score(buy.chain, t, g, whales, buy);
  const [n, w] = ((await kv('HMGET', 'cal', s.b + ':n', s.b + ':w')) || []).map(x => +x || 0);
  let p = (s.p0 * 20 + w) / (20 + n);              // 先验 + 该分数档的历史实际结果
  let a = null;
  if (useAI) {
    const { holders, lp_holders, dex, creators, ...sec } = g || {};
    a = await ai({ chain: buy.chain, symbol: t.symbol, name: t.name, ageHours: Math.round(t.ageH), priceUsd: t.price,
      liquidityUsd: t.liq, fdvUsd: t.fdv, volume24h: t.vol24, volume1h: t.vol1, priceChangePct: t.chg,
      buys1h: t.buys1, sells1h: t.sells1, pools: t.pools, whalesInWindow: whales, thisBuyEth: buy.eth,
      qualityScore: s.Q, timingScore: s.T, riskFlags: s.flags, holderCount: s.holders,
      security: JSON.stringify(sec).slice(0, 3000) });
    if (a && !s.fatal) p += clamp(+a.adjust || 0, -10, 10) / 100;
  }
  return { ...s, p: clamp(p, 0.02, 0.85), samples: n, ai: a };
}
