import { kv, getJ, setJ } from './kv.js';

const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const pad = a => '0x' + '0'.repeat(24) + a.slice(2);
const unpad = t => '0x' + t.slice(26);
const hex = n => '0x' + n.toString(16);

// 批量 JSON-RPC。calls: [[method, params]]，单条失败返回 null
export async function rpc(url, calls, size = 50) {
  const out = [];
  for (let i = 0; i < calls.length; i += size) {
    const body = calls.slice(i, i + size).map(([method, params], n) => ({ jsonrpc: '2.0', id: i + n, method, params }));
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
    const j = await r.json();
    if (!Array.isArray(j)) throw new Error('rpc: ' + JSON.stringify(j).slice(0, 200));
    const m = new Map(j.map(x => [x.id, x]));
    for (const b of body) out.push(m.get(b.id)?.result ?? null);
  }
  return out;
}

export async function scanEvm(name, c, wallets) {
  const ws = new Set(wallets);
  const head = parseInt((await rpc(c.rpc, [['eth_blockNumber', []]]))[0], 16);
  if (!head) throw new Error(name + ' rpc 无响应');
  let last = +(await kv('GET', 'cur:' + name)) || head - 20;
  if (head - last > 20 * c.span) last = head - c.span;          // 长时间停机后不回补
  const seen = new Map();
  for (let n = 0; n < 4 && last < head; n++) {
    const to = Math.min(head, last + c.span), calls = [];
    for (let i = 0; i < wallets.length; i += 50)
      calls.push(['eth_getLogs', [{ fromBlock: hex(last + 1), toBlock: hex(to),
        topics: [TRANSFER, null, wallets.slice(i, i + 50).map(pad)] }]]);
    const r = await rpc(c.rpc, calls, 10);
    if (r.includes(null)) throw new Error(name + ' getLogs 失败, 游标不前移');
    for (const lg of r.flat()) {
      if (lg.topics.length !== 3) continue;                     // 仅 ERC20
      const w = unpad(lg.topics[2]);
      if (ws.has(w)) seen.set(lg.transactionHash + w, [lg.transactionHash, w]);
    }
    last = to;
  }
  const ev = [...seen.values()].slice(0, 150);
  const txs = await rpc(c.rpc, ev.map(([h]) => ['eth_getTransactionByHash', [h]]));
  const rcs = await rpc(c.rpc, ev.map(([h]) => ['eth_getTransactionReceipt', [h]]));
  const raw = [];
  ev.forEach(([h, w], i) => {
    const tx = txs[i], rc = rcs[i];
    if (!tx || !rc || rc.status !== '0x1' || tx.from.toLowerCase() !== w) return;   // 必须本人发起
    const net = {};
    let paid = BigInt(tx.value) > 0n;
    for (const l of rc.logs) {
      if (l.topics[0] !== TRANSFER || l.topics.length !== 3) continue;
      const v = BigInt(l.data === '0x' ? 0 : l.data), k = l.address.toLowerCase();
      if (unpad(l.topics[2]) === w) net[k] = (net[k] || 0n) + v;
      if (unpad(l.topics[1]) === w) { net[k] = (net[k] || 0n) - v; paid = true; }
    }
    if (!paid) return;                                          // 无支出 = 空投/转入, 不算买入
    for (const [token, v] of Object.entries(net)) if (v > 0n) raw.push({ chain: name, wallet: w, token, v, tx: h });
  });
  const toks = [...new Set(raw.map(b => b.token))];
  const dec = await rpc(c.rpc, toks.map(t => ['eth_call', [{ to: t, data: '0x313ce567' }, 'latest']]));
  const D = Object.fromEntries(toks.map((t, i) => [t, dec[i] && dec[i] !== '0x' ? parseInt(dec[i], 16) : 18]));
  await kv('SET', 'cur:' + name, last);
  return raw.map(({ v, ...b }) => ({ ...b, qty: Number(v) / 10 ** D[b.token] }));
}

export async function scanSol(name, c, wallets) {
  const prev = (await getJ('solsig')) || {};
  const sigs = await rpc(c.rpc, wallets.map(w =>
    ['getSignaturesForAddress', [w, { limit: 15, commitment: 'confirmed', ...(prev[w] ? { until: prev[w] } : {}) }]]));
  let todo = [];
  wallets.forEach((w, i) => {
    const s = sigs[i];
    if (!s?.length) return;
    if (prev[w]) for (const x of s) if (!x.err) todo.push([w, x.signature]);   // 首次只记游标
    prev[w] = s[0].signature;
  });
  todo = todo.slice(0, 200);
  const txs = await rpc(c.rpc, todo.map(([, s]) =>
    ['getTransaction', [s, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'confirmed' }]]), 25);
  const buys = [];
  todo.forEach(([w, sig], i) => {
    const m = txs[i]?.meta;
    if (!m || m.err || txs[i].transaction.message.accountKeys[0].pubkey !== w) return;   // 必须是付费签名者
    const d = {};
    for (const [sgn, key] of [[-1, 'preTokenBalances'], [1, 'postTokenBalances']])
      for (const b of m[key] || []) if (b.owner === w) d[b.mint] = (d[b.mint] || 0) + sgn * (+b.uiTokenAmount.uiAmountString || 0);
    const solOut = (m.preBalances[0] - m.postBalances[0] - m.fee) / 1e9;
    if (!(solOut > 0.001 || Object.values(d).some(v => v < 0))) return;
    for (const [mint, v] of Object.entries(d)) if (v > 0) buys.push({ chain: name, wallet: w, token: mint, qty: v, tx: sig });
  });
  await setJ('solsig', prev);
  return buys;
}

// 资产(折 ETH)。返回 null=查询失败, -1=合约地址
export async function assetsEvm(c, wallets, px) {
  const q = Object.entries(c.quotes), n = 2 + q.length;
  const r = await rpc(c.rpc, wallets.flatMap(w => [['eth_getBalance', [w, 'latest']], ['eth_getCode', [w, 'latest']],
    ...q.map(([t]) => ['eth_call', [{ to: t, data: '0x70a08231' + pad(w).slice(2) }, 'latest']])]), 100);
  return wallets.map((w, i) => {
    const o = r.slice(i * n, i * n + n);
    if (o[0] == null) return null;
    const code = o[1] || '0x';
    if (code !== '0x' && !code.startsWith('0xef0100')) return -1;   // 放行 EIP-7702 委托的普通账户
    let eth = Number(BigInt(o[0])) / 1e18 * px[c.native];
    q.forEach(([, [sym, dec]], k) => { if (o[2 + k] && o[2 + k] !== '0x') eth += Number(BigInt(o[2 + k])) / 10 ** dec * px[sym]; });
    return eth;
  });
}

export async function assetsSol(c, wallets, px) {
  const usdc = Object.keys(c.quotes)[0];
  const r = await rpc(c.rpc, wallets.flatMap(w => [['getBalance', [w]],
    ['getTokenAccountsByOwner', [w, { mint: usdc }, { encoding: 'jsonParsed' }]]]), 50);
  return wallets.map((w, i) => {
    if (r[2 * i] == null) return null;
    const u = (r[2 * i + 1]?.value || []).reduce((s, a) => s + (a.account.data.parsed.info.tokenAmount.uiAmount || 0), 0);
    return r[2 * i].value / 1e9 * px.SOL + u * px.USD;
  });
}
