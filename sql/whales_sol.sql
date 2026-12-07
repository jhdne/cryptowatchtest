-- Dune 查询，无参数。逻辑与 EVM 版一致
WITH t AS (
  SELECT trader_id AS wallet, block_time, amount_usd,
         token_bought_mint_address AS b, token_sold_mint_address AS s,
         token_bought_amount AS bq, token_sold_amount AS sq
  FROM dex_solana.trades
  WHERE block_time > now() - interval '30' day AND amount_usd > 0
),
legs AS (
  SELECT wallet, b AS token, amount_usd AS bu, 0e0 AS su, bq, 0e0 AS sq, block_time FROM t
  UNION ALL
  SELECT wallet, s AS token, 0e0 AS bu, amount_usd AS su, 0e0 AS bq, sq, block_time FROM t
),
majors AS (SELECT token FROM legs GROUP BY 1 ORDER BY sum(bu + su) DESC LIMIT 12),
pos AS (
  SELECT wallet, token, sum(bu) AS buy_usd, sum(su) AS sell_usd, sum(bq) AS buy_qty, sum(sq) AS sell_qty,
         min(CASE WHEN bq > 0 THEN block_time END) AS t0, max(CASE WHEN sq > 0 THEN block_time END) AS t1
  FROM legs WHERE token NOT IN (SELECT token FROM majors) GROUP BY 1, 2
),
closed AS (
  SELECT *, date_diff('second', t0, t1) AS hold FROM pos
  WHERE buy_qty > 0 AND sell_qty BETWEEN 0.9 * buy_qty AND 1.1 * buy_qty
),
w AS (
  SELECT wallet, count(*) AS closed,
         avg(CASE WHEN sell_usd > buy_usd * least(1e0, sell_qty / buy_qty) THEN 1e0 ELSE 0e0 END) AS winrate,
         sum(sell_usd - buy_usd * least(1e0, sell_qty / buy_qty)) AS pnl_usd,
         sum(buy_usd) AS volume_usd, approx_percentile(hold, 0.5) AS med_hold
  FROM closed GROUP BY 1
)
SELECT wallet, closed, winrate, pnl_usd, volume_usd FROM w
WHERE closed >= 20 AND winrate > 0.60 AND winrate <= 0.95 AND med_hold >= 60 AND pnl_usd > 0
  AND wallet IN (SELECT wallet FROM t WHERE block_time > now() - interval '7' day)
ORDER BY pnl_usd DESC
LIMIT 800
