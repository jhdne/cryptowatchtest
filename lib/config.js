const e = (k, d) => process.env[k] || d;
const low = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.toLowerCase(), v]));
const urls = (k, d) => e(k, d).split(',').map(s => s.trim()).filter(Boolean);

export const CFG = {
  minBuyEth: +e('MIN_BUY_ETH', 1), minAssetEth: +e('MIN_ASSET_ETH', 100), minAgeH: 24,
  newMaxDays: +e('NEW_MAX_DAYS', 30), windowH: +e('CONSENSUS_WINDOW_H', 6),
  minWallets: 100, maxWallets: +e('MAX_WALLETS', 200),
  discUsd: +e('DISC_MIN_USD', 1000),            // 发现候选: 单笔成交额下限
  minClosed: +e('MIN_CLOSED', 20),              // 30 天内有结果的代币数下限(经常交易)
  mobCredits: +e('MOBULA_MONTHLY_CREDITS', 9000),
  recheckDays: +e('RECHECK_DAYS', 14), poolMax: 800,
};

export const IGNORE_SYM = new Set(['ETH', 'WETH', 'BNB', 'WBNB', 'SOL', 'WSOL', 'USDC', 'USDT', 'DAI',
  'USD1', 'FDUSD', 'USDE', 'WBTC', 'BTCB', 'CBBTC', 'CBETH']);

// gt = GeckoTerminal 网络名, mob = Mobula 链标识, ds = DexScreener 链名
export const CHAINS = {
  sol: { type: 'sol', ds: 'solana', gt: 'solana', mob: e('MOB_SOL', 'solana:solana'), native: 'SOL',
    rpc: process.env.HELIUS_API_KEY ? ['https://mainnet.helius-rpc.com/?api-key=' + process.env.HELIUS_API_KEY] : [],
    wrapped: 'So11111111111111111111111111111111111111112',
    quotes: { EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: ['USD', 6], Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: ['USD', 6] } },
  base: { type: 'evm', id: 8453, ds: 'base', gt: 'base', mob: e('MOB_BASE', 'evm:8453'), native: 'ETH', span: +e('BASE_SPAN', 300),
    rpc: urls('BASE_RPC', 'https://mainnet.base.org,https://base-rpc.publicnode.com'),
    wrapped: '0x4200000000000000000000000000000000000006',
    quotes: { '0x4200000000000000000000000000000000000006': ['ETH', 18], '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913': ['USD', 6] } },
  bsc: { type: 'evm', id: 56, ds: 'bsc', gt: 'bsc', mob: e('MOB_BSC', 'evm:56'), native: 'BNB', span: +e('BSC_SPAN', 500),
    rpc: urls('BSC_RPC', 'https://bsc-rpc.publicnode.com,https://bsc.drpc.org'),
    wrapped: '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c',
    quotes: { '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c': ['BNB', 18], '0x55d398326f99059ff775485246999027b3197955': ['USD', 18],
      '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d': ['USD', 18] } },
  robinhood: { type: 'evm', id: 4663, ds: 'robinhood', gt: 'robinhood', mob: e('MOB_RH', 'evm:4663'), native: 'ETH',
    span: +e('RH_SPAN', 1000), rpc: urls('RH_RPC', 'https://rpc.mainnet.chain.robinhood.com,https://robinhood.drpc.org'),
    quotes: low(JSON.parse(e('RH_QUOTES', '{}'))) },
};

export const authed = req => { const s = process.env.CRON_SECRET, a = req.headers.authorization; return !!s && (a === s || a === 'Bearer ' + s); };
export const viewer = req => !process.env.DASH_KEY || req.query.k === process.env.DASH_KEY;
