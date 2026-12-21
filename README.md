# ALPHA DESK · 交易员晨盘决策台

A 股多维复盘、情绪温度计、6大权威来源直达新闻解读、小作文证伪追踪、最新券商研报联动、可转债实时行情与策略、上海房地产行情与量化选股雷达站点。

- **在线网址**：https://luliheng-llh.github.io/edwinfa.io/

## 云端全自动每日更新（GitHub Actions）
仓库已内置 `.github/workflows/daily-update.yml`，每个交易日（周一至周五）在云端自动运行两次：
- **北京时间 15:45**：拉取全 A 股收盘快照、更新三大指数与 150 日滚动库、重算「低波慢牛·沪深300」与「J负值超跌」雷达、抓取实时可转债与最新新浪券商研报，并自动提交与部署到 GitHub Pages。
- **北京时间 21:00**：晚间二次刷新最新研报与 7×24 财经快讯。

### 开启 AI 自动新闻解读（可选）
1. 进入本仓库 `Settings → Secrets and variables → Actions → New repository secret`；
2. Name 填 `GEMINI_API_KEY`，Secret 填你的 Gemini API Key；
3. 以后每次云端定时跑完，都会自动调用 Gemini 2.5 Flash 将当天新浪财经 7×24 快讯精选并生成「事件发生日 + 交易员深度解读 + 传导路径 + 盯盘观察点」。

### 手动立即触发一次云端更新
进入仓库顶部 **`Actions` → `Daily Cloud Update & Deploy ALPHA DESK` → `Run workflow`** 即可随时手动运行。

## 免责声明
本站点内容仅用于公开市场数据整理、量化回测研究与个人交易复盘，不构成任何证券投资建议、收益承诺或个股推荐。市场有风险，投资需谨慎。
