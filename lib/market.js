import { CHAINS } from './config.js';

async function ds(chain, addrs) {
  const out = [];
  for (let i = 0; i < addrs.length; i += 30) {
    const r = await fetch(`https://api.dexscreener.com/tokens/v1/${chain}/${addrs.slice(i, i + 30).join(',')}`,
      { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error('dexscreener ' + r.status);
    out.push(...(await r.json()));
  }
  return out;
}

// 返回 Map(小写地址 -> 代币行情)。币龄取该币最早交易对的创建时间
export async function tokenInfo(dsChain, addrs) {
  const m = new Map();
  for (const p of await ds(dsChain, addrs)) {
    const k = p.baseToken.address.toLowerCase(), liq = p.liquidity?.usd || 0;
    const t = m.get(k) || { liq: -1, created: Infinity, pools: 0 };
    t.pools++;
    if (p.pairCreatedAt) t.created = Math.min(t.created, p.pairCreatedAt);
    if (liq > t.liq) Object.assign(t, { liq, symbol: p.baseToken.symbol || '?', name: p.baseToken.name || '', price: +p.priceUsd || 0,
      fdv: p.fdv || 0, vol24: p.volume?.h24 || 0, vol1: p.volume?.h1 || 0, buys1: p.txns?.h1?.buys || 0,
      sells1: p.txns?.h1?.sells || 0, chg: p.priceChange || {}, url: p.url });
    m.set(k, t);
  }
  for (const t of m.values()) t.ageH = (Date.now() - t.created) / 3600e3;   // 未知币龄为负无穷, 不会触发推送
  return m;
}

export async function prices() {
  const one = async k => {
    const t = (await tokenInfo(CHAINS[k].ds, [CHAINS[k].wrapped])).get(CHAINS[k].wrapped.toLowerCase());
    if (!t?.price) throw new Error('价格获取失败 ' + k);
    return t.price;
  };
  const [eth, bnb, sol] = await Promise.all([one('base'), one('bsc'), one('sol')]);
  return { ETH: 1, BNB: bnb / eth, SOL: sol / eth, USD: 1 / eth, ethUsd: eth };
}
