const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const pad = a => '0x' + '0'.repeat(24) + a.slice(2);
const unpad = t => '0x' + t.slice(26);
const hex = n => '0x' + n.toString(16);

// 批量 JSON-RPC, 多地址故障切换。strict=true 时任何一条失败都换下一个地址
export async function rpc(urls, calls, strict = false, size = 10) {
  let err;
  for (const url of urls) {
    try {
      const out = [];
      for (let i = 0; i < calls.length; i += size) {
        const body = calls.slice(i, i + size).map(([method, params], n) => ({ jsonrpc: '2.0', id: i + n, method, params }));
        const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body), signal: AbortSignal.timeout(8000) });
        const j = await r.json();
        if (!Array.isArray(j)) throw new Error(JSON.stringify(j).slice(0, 160));
        const m = new Map(j.map(x => [x.id, x]));
        for (const b of body) {
          const x = m.get(b.id);
          if (strict && x?.result == null) throw new Error(x?.error?.message || '空结果');
          out.push(x?.result ?? null);
        }
      }
      return out;
    } catch (x) { err = x; }
  }
  throw new Error(err ? err.message : '未配置 RPC');
}

export async function scanEvm(name, c, wallets, cursor) {
  const ws = new Set(wallets);
  const head = parseInt((await rpc(c.rpc, [['eth_blockNumber', []]], true))[0], 16);
  let last = cursor || head - 20;
  if (head - last > 20 * c.span) last = head - c.span;          // 长时间停机后不回补
  const seen = new Map();
  for (let n = 0; n < 4 && last < head; n++) {
    const to = Math.min(head, last + c.span), calls = [];
    for (let i = 0; i < wallets.length; i += 50)
      calls.push(['eth_getLogs', [{ fromBlock: hex(last + 1), toBlock: hex(to),
        topics: [TRANSFER, null, wallets.slice(i, i + 50).map(pad)] }]]);
    for (const lg of (await rpc(c.rpc, calls, true)).flat()) {
      if (lg.topics.length !== 3) continue;                     // 仅 ERC20
      const w = unpad(lg.topics[2]);
      if (ws.has(w)) seen.set(lg.transactionHash + w, [lg.transactionHash, w]);
    }
    last = to;
  }
  const ev = [...seen.values()].slice(0, 100);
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
    if (!paid) return;                                          // 无支出 = 空投/转入
    for (const [token, v] of Object.entries(net)) if (v > 0n) raw.push({ chain: name, wallet: w, token, v, tx: h });
  });
  const toks = [...new Set(raw.map(b => b.token))];
  const dec = await rpc(c.rpc, toks.map(t => ['eth_call', [{ to: t, data: '0x313ce567' }, 'latest']]));
  const D = Object.fromEntries(toks.map((t, i) => [t, dec[i] && dec[i] !== '0x' ? parseInt(dec[i], 16) : 18]));
  return { last, buys: raw.map(({ v, ...b }) => ({ ...b, qty: Number(v) / 10 ** D[b.token] })) };
}

// 资产(折 ETH)。null=查询失败, -1=合约地址
export async function assetsEvm(c, wallets, px) {
  const q = Object.entries(c.quotes), n = 2 + q.length;
  const r = await rpc(c.rpc, wallets.flatMap(w => [['eth_getBalance', [w, 'latest']], ['eth_getCode', [w, 'latest']],
    ...q.map(([t]) => ['eth_call', [{ to: t, data: '0x70a08231' + pad(w).slice(2) }, 'latest']])]));
  return wallets.map((w, i) => {
    const o = r.slice(i * n, i * n + n);
    if (o[0] == null) return null;
    const code = o[1] || '0x';
    if (code !== '0x' && !code.startsWith('0xef0100')) return -1;
    let eth = Number(BigInt(o[0])) / 1e18 * px[c.native];
    q.forEach(([, [sym, d]], k) => { if (o[2 + k] && o[2 + k] !== '0x') eth += Number(BigInt(o[2 + k])) / 10 ** d * px[sym]; });
    return eth;
  });
}

export async function assetsSol(c, wallets, px) {
  const usdc = Object.keys(c.quotes)[0];
  const r = await rpc(c.rpc, wallets.flatMap(w => [['getBalance', [w]],
    ['getTokenAccountsByOwner', [w, { mint: usdc }, { encoding: 'jsonParsed' }]]]));
  return wallets.map((w, i) => {
    if (r[2 * i] == null) return null;
    const u = (r[2 * i + 1]?.value || []).reduce((s, a) => s + (a.account.data.parsed.info.tokenAmount.uiAmount || 0), 0);
    return r[2 * i].value / 1e9 * px.SOL + u * px.USD;
  });
}
