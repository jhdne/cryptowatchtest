const usd = n => (n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : (+n || 0).toFixed(0));
const short = a => a.slice(0, 6) + '…' + a.slice(-4);

export function format(s) {
  const tag = [s.types.includes('A') ? `巨鲸共识 ×${s.whales}` : '', s.types.includes('B') ? '巨鲸首买新币' : ''].filter(Boolean).join(' + ');
  const age = s.ageH >= 48 ? (s.ageH / 24).toFixed(1) + ' 天' : s.ageH + ' 小时';
  const L = [
    `🐋 [${tag}] ${s.chain.toUpperCase()} $${s.symbol}`,
    `买入: ${short(s.wallet)}  ${s.eth.toFixed(2)} ETH ($${usd(s.usd)})`,
    `币龄 ${age} | 流动性 $${usd(s.liq)} | FDV $${usd(s.fdv)} | 24h ${s.chg24 >= 0 ? '+' : ''}${s.chg24}%`,
    `质量 ${s.Q} / 时机 ${s.T} → 24h 上涨概率约 ${Math.round(s.p * 100)}%（该档已结算样本 ${s.samples}）`,
  ];
  if (s.flags.length) L.push('风险: ' + s.flags.join('；'));
  if (s.ai) {
    L.push('AI: ' + s.ai.summary);
    if (s.ai.bull?.length) L.push('看多: ' + s.ai.bull.join('；'));
    if (s.ai.bear?.length) L.push('看空: ' + s.ai.bear.join('；'));
  }
  L.push(`合约: ${s.token}`, s.url || '', `Tx: ${s.tx}`);
  return L.filter(Boolean).join('\n');
}

export async function notify(text) {
  console.log(text);
  if (!process.env.TG_TOKEN || !process.env.TG_CHAT) return;
  try {
    await fetch(`https://api.telegram.org/bot${process.env.TG_TOKEN}/sendMessage`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: process.env.TG_CHAT, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(10000) });
  } catch (e) { console.error('telegram', e.message); }
}
