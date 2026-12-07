const e = (k, d) => process.env[k] || d;
const low = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.toLowerCase(), v]));

export const CFG = {
  minBuyEth: +e('MIN_BUY_ETH', 1), minAssetEth: +e('MIN_ASSET_ETH', 100), minAgeH: 24,
  newMaxDays: +e('NEW_MAX_DAYS', 30), windowH: +e('CONSENSUS_WINDOW_H', 6),
  minWallets: 100, maxWallets: +e('MAX_WALLETS', 300),
};

export const IGNORE_SYM = new Set(['ETH', 'WETH', 'BNB', 'WBNB', 'SOL', 'WSOL', 'USDC', 'USDT', 'DAI',
  'USD1', 'FDUSD', 'USDE', 'WBTC', 'BTCB', 'CBBTC', 'CBETH']);

export const CHAINS = {
  sol: { type: 'sol', ds: 'solana', dune: 'solana', rpc: e('SOL_RPC'), native: 'SOL',
    wrapped: 'So11111111111111111111111111111111111111112',
    quotes: { EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: ['USD', 6], Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: ['USD', 6] } },
  base: { type: 'evm', id: 8453, ds: 'base', dune: 'base', rpc: e('BASE_RPC'), native: 'ETH', span: 500,
    wrapped: '0x4200000000000000000000000000000000000006',
    quotes: { '0x4200000000000000000000000000000000000006': ['ETH', 18], '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913': ['USD', 6] } },
  bsc: { type: 'evm', id: 56, ds: 'bsc', dune: 'bnb', rpc: e('BSC_RPC'), native: 'BNB', span: 1000,
    wrapped: '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c',
    quotes: { '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c': ['BNB', 18], '0x55d398326f99059ff775485246999027b3197955': ['USD', 18],
      '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d': ['USD', 18] } },
  robinhood: { type: 'evm', id: 4663, ds: 'robinhood', dune: 'robinhood', native: 'ETH', span: 2000,
    rpc: e('RH_RPC', 'https://rpc.mainnet.chain.robinhood.com'), quotes: low(JSON.parse(e('RH_QUOTES', '{}'))) },
};

export const authed = req => !!process.env.CRON_SECRET && req.headers.authorization === 'Bearer ' + process.env.CRON_SECRET;
