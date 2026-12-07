import { CFG, CHAINS, IGNORE_SYM } from './config.js';
import { kv, pipe } from './kv.js';
import { tokenInfo } from './market.js';

export async function processBuys(buys, px) {
  const signals = [], now = Date.now(), win = CFG.windowH * 3600;
  for (const chain of new Set(buys.map(b => b.chain))) {
    const c = CHAINS[chain], list = buys.filter(b => b.chain === chain);
    const ign = new Set([c.wrapped, ...Object.keys(c.quotes)].filter(Boolean).map(x => x.toLowerCase()));
    const info = await tokenInfo(c.ds, [...new Set(list.map(b => b.token))]);
    for (const b of list) {
      const t = info.get(b.token.toLowerCase());
      if (!t || ign.has(b.token.toLowerCase()) || IGNORE_SYM.has(t.symbol.toUpperCase())) continue;
      b.usd = b.qty * t.price; b.eth = b.usd / px.ethUsd;
      if (!(b.eth >= CFG.minBuyEth) || !(t.ageH > CFG.minAgeH)) continue;
      if ((await kv('SET', `tx:${b.tx}:${b.token}`, 1, 'NX', 'EX', 86400)) !== 'OK') continue;   // 去重
      Object.assign(b, { symbol: t.symbol, ts: now, ageH: Math.round(t.ageH) });
      const key = `buyers:${chain}:${b.token}`;
      const r = await pipe([
        ['ZADD', key, now, b.wallet], ['ZREMRANGEBYSCORE', key, 0, now - win * 1000], ['ZCARD', key],
        ['SET', `seen:${chain}:${b.token}`, 1, 'NX', 'EX', 7 * 86400], ['EXPIRE', key, win],
        ['LPUSH', 'feed', JSON.stringify(b)], ['LTRIM', 'feed', 0, 199]]);
      const n = r[2], types = [];
      if (r[3] === 'OK' && t.ageH <= CFG.newMaxDays * 24) types.push('B');
      if (n >= 2 && (await kv('SET', `cons:${chain}:${b.token}:${n}`, 1, 'NX', 'EX', win)) === 'OK') types.push('A');
      if (types.length) signals.push({ types, buy: b, token: t, whales: n });
    }
  }
  return signals;
}

// 回查 24 小时前的推送, 累计各分数档的实际胜率
export async function settle() {
  const due = await kv('ZRANGEBYSCORE', 'pending', 0, Date.now() - 864e5, 'LIMIT', 0, 30);
  for (const raw of due || []) {
    try {
      const o = JSON.parse(raw);
      const t = (await tokenInfo(CHAINS[o.chain].ds, [o.token])).get(o.token.toLowerCase());
      await pipe([['HINCRBY', 'cal', o.b + ':n', 1], ['HINCRBY', 'cal', o.b + ':w', t && t.price > o.price ? 1 : 0],
        ['ZREM', 'pending', raw]]);
    } catch { /* 下轮重试 */ }
  }
}

export const run = processBuys;
