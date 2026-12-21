# 全球前沿简报（Global Brief）

零 API Key、零服务器的全球财经与政治一手前沿日报，专为**手机微信竖屏阅读**设计：

- **全球一手信源融合**：美联储、欧洲央行 ECB、国际清算银行 BIS、Reuters、AP、Financial Times、The Economist、NYT、CNBC、MarketWatch、BBC、The Guardian、Al Jazeera，以及 FT 中文网、纽约时报中文网、BBC 中文、联合早报、DW 中文、RFI 中文等公开 RSS/Atom。
- **纯规则评分（影响力 60% + 热度 40%）**：跨源与中英文实体共振聚簇去重，自动评估权威度、央行/政策/地缘外溢信号、量化幅度、多源印证与时效。
- **每日精选 20 条**：财经与政治约各半，顶部突出「今日前沿 Top 5」，支持 **全部 / 财经 / 政治** 筛选与 **综合 / 影响 / 热度 / 时间** 排序。
- **最近三天回看**：按北京时间（UTC+8）每天约 **07:30（晨报）** 与 **19:30（晚报）** 更新，滚动保存「今天 / 昨天 / 前天」。
- **全屏中文全文阅读器**：保留清爽的标题式主界面，点开标题即直接进入站内中文全文阅读（面向公开免费信源自动提取正文并逐段译为中文，英文信源支持右上角一键切换「原文对照」；付费墙或受限站点不绕过访问限制，优先取用同事件公开印证源全文，否则展示中文摘要与原文入口）。

---

## 一、本地预览与测试

需要 Node.js 20+，无需安装任何 npm 依赖：

```bash
# 运行单元测试（解析、时区、聚簇去重、评分、配比）
npm test

# 抓取最新一手新闻并重建最近 3 天数据快照
npm run fetch

# 启动本地预览服务（默认 http://localhost:4173）
npm run serve
```

> 提示：请不要直接双击 `index.html`（浏览器 `file://` 协议会阻止读取 JSON 数据）。

---

## 二、2 分钟免费上线（让微信随时点开即看）

1. 打开 [github.com](https://github.com) 免费注册一个账号（无需绑卡、无需服务器）。
2. 点击右上角 `+` → **New repository**，仓库名填 `global-brief`，选择 **Public**，点击 **Create repository**。
3. 把本目录（`global-brief`）里的所有文件上传到该仓库的 `main` 分支：
   - **最简单方式（网页上传）**：注意也要确保 `.github/workflows/update-and-deploy.yml` 与 `.nojekyll` 被上传；如网页拖拽不便上传隐藏文件夹，可在本地运行：
     ```bash
     git init -b main
     git add .
     git commit -m "init global brief"
     git remote add origin https://github.com/<你的用户名>/global-brief.git
     git push -u origin main
     ```
4. 打开仓库的 **Settings → Pages**，在 **Build and deployment → Source** 中选择 **GitHub Actions**。
5. 切到 **Actions** 标签页，点开 **Update Daily Brief & Deploy Pages** → **Run workflow** 触发首次发布。
6. 约 1 分钟后，你的专属固定 HTTPS 链接就会出现在 **Settings → Pages** 页面（形如 `https://<你的用户名>.github.io/global-brief/`）。
7. 把这个链接发到微信「文件传输助手」或置顶收藏，之后每天早晚云端会自动抓新闻、更新网页（关机也照样运行）。

> **说明**：GitHub Actions 的定时任务按 UTC 调度（已换算为北京时间约 07:30 与 19:30），受平台队列影响通常有几分钟波动；英文免费翻译接口如遇限流，会自动优雅降级保留英文一手原文。
