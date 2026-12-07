# Whale Radar
SOL / Base / BSC / Robinhood 四链巨鲸买入监控。零 npm 依赖，GitHub + Vercel 部署。

- /api/refresh?chain=sol|base|bsc|robinhood  每日重建名单（Dune 胜率 + 链上资产门槛）
- /api/scan    扫描买入、触发规则 A/B、研究、推送、结算历史信号
- /api/state   看板数据
- 调度: .github/workflows/cron.yml
- 环境变量: 见 .env.example
