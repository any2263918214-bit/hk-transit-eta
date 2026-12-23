# 香港公共交通到站 · HK Transit ETA

一个**纯静态、零后端、零 API Key** 的香港全港实时公共交通到站 PWA，可直接部署到 GitHub Pages。

## 1. 项目定位

- **覆盖 8 大运营商**：九巴（KMB）、龙运（LWB）、城巴（CTB）、新大屿山巴士（NLB）、港铁巴士（MTR Bus）、专线小巴（GMB）、港铁重铁（MTR）、轻铁（Light Rail）。
- **只做 3 个主页面**（永久锁定，不新增 Tab / 独立路由）：
  1. **附近**：基于定位展示最近站点与实时到站；定位被拒时可用真实港铁站表作为参考锚点。
  2. **搜索**：单框检索路线号 / 站名 / 起讫点，查看路线站序与逐站实时 ETA。
  3. **收藏**：收藏「路线 + 站点」或整站，查看实时到站、排序、备注与 JSON 备份/导入。
- **不含地图与路线规划**：没有地图 SDK、A→B 换乘规划、步行导航或路线对比。
- **纯静态**：路线、站点、坐标与站序由 GitHub Actions 每日预构建到 `public/data/`；浏览器直连官方实时 ETA API，通过适配器层统一超时、并发队列、缓存与错误分类。

技术栈：Vite · React 19 · TypeScript（严格模式）· Tailwind CSS v4 · Zustand · Vitest · ESLint。生产依赖仅 `react`、`react-dom`、`zustand`，无地图库、UI 组件库或第三方数据 SDK。

## 2. 本地开发

要求 Node.js 20+（CI 使用 Node 22）。

```bash
npm install          # 或 npm ci
npm run dev          # 本地开发服务器（不注册 Service Worker）
npm run typecheck    # tsc --noEmit
npm run lint         # ESLint
npm run test         # Vitest 单元测试
npm run build        # 生产构建到 dist/
npm run preview      # 预览生产构建（PWA/Service Worker 仅在 preview 与线上生效）
```

`vite.config.ts` 的 `base` 推导规则：

| 环境 | base |
|---|---|
| 本地默认 | `/` |
| GitHub Actions 项目仓库 `owner/hk-transit-eta` | `/hk-transit-eta/` |
| 仓库名为 `owner.github.io` | `/` |
| 显式 `VITE_BASE_PATH=/custom/path/` | `/custom/path/` |

静态索引与文档：

- `docs/PROJECT_SCOPE.md` — 3 页面边界、禁止项、7 种全局 UI 状态与验收标准
- `docs/DATA_SOURCE_REGISTRY.md` — 7 大官方数据源实测字段、CORS 结论与坐标源记录
- `docs/ARCHITECTURE_DECISIONS.md` — ADR（静态预构建索引、Hash 路由、适配器层、分片与兜底策略）
- `scripts/probe-apis.mjs` — 官方接口探针
- `scripts/build-transit-index.mjs` — 全量静态索引构建（并发限流、重试、坐标过滤、原子替换）
- `scripts/merge-transit-shards.mjs` — 并行构建产物合并与校验

## 3. GitHub Pages 一键上线

1. 把仓库推送到 GitHub，默认分支为 `main`。
2. 打开仓库 **Settings → Pages → Build and deployment → Source**，选择 **GitHub Actions**。
3. 向 `main` 推送一次提交（或在 **Actions → Deploy to GitHub Pages** 手动 `Run workflow`）。
4. 工作流 `.github/workflows/deploy-pages.yml` 会依次执行：
   `npm ci` → `typecheck` → `lint` → `test` → `build` → 上传 Pages 产物 → 部署。
5. 完成后访问 `https://<username>.github.io/<repo-name>/`（`<username>.github.io` 仓库则为根路径）。

说明：

- `base` 自动读取 `GITHUB_REPOSITORY` 推导，无需手改配置；资源与 `public/data/*.json`、`sw.js` 注册路径都兼容子路径。
- 部署工作流权限为 `contents: read`、`pages: write`、`id-token: write`，并带 `concurrency` 防止并发部署冲突。
- 首次上线前仓库里已带一份可用的静态索引快照（KMB / LWB / NLB / MTR Bus / MTR / LRT），打开即可使用。

## 4. 补齐城巴（CTB）与专线小巴（GMB）全量数据

城巴没有批量站点接口；专线小巴（GMB）自 Step 6.5 起改用**运输署官方批量 GeoJSON**（`JSON_GMB.json`，单文件含全部 `routeId/routeSeq/stopSeq/stopId`、三语站名与 WGS84 坐标，与 GMB API 站序/坐标实测一致），只需 1 次请求即可构建，无需逐站抓取。工作流并行执行：

1. 进入 GitHub 仓库 **Actions → Daily Transit Index Build → Run workflow**（分支选 `main`）手动触发一次。
2. 工作流会并行执行：
   - `build-core`：KMB / LWB / NLB / MTR Bus / MTR / LRT
   - `build-ctb`：CTB（独立缓存 `.cache/transit-stops-ctb`）
   - `build-gmb`：GMB（运输署批量 GeoJSON 单文件，无需逐站缓存）
   - `merge-and-commit`：合并成功的产物、重建 `search-index.json` 与 `manifest.json`，仅在 `public/data/` 有实质变更时提交（推送前 `git pull --rebase origin main`）
   - `deploy`：仅在 `merge-and-commit` 成功且 `changed=true` 时调用 `./.github/workflows/deploy-pages.yml` 自动重新部署 Pages（`workflow_call`，无需个人 PAT）
3. 首次运行会填充 CTB 站点缓存；之后每天 UTC 21:30（香港时间 05:30）自动增量构建，CTB 只补拉缺失或超过 7 天的站点，GMB 每次读取最新官方批量文件。
4. 任一 Job 失败不会覆盖已有数据：合并脚本会沿用仓库上一版对应运营商分片并标为 `partial`；若 `build-core` 失败则不合并、不提交、不部署。
5. 未补齐前，搜索页底部会明确提示尚未收录的运营商，不伪造任何路线或站点。可在 Actions 日志确认构建与自动部署结果。

## 5. PWA 离线壳与缓存边界

- `public/manifest.webmanifest` + `public/icons/`（192/512 PNG 与 SVG）支持安装到主屏幕，`display: standalone`，路径全部相对 `./`。
- `public/sw.js` 仅在**生产构建**由 `src/main.tsx` 注册（`import.meta.env.PROD`）：
  - 应用壳导航：stale-while-revalidate
  - 同源 JS/CSS/图标：cache-first
  - `data/*.json` 静态索引：stale-while-revalidate（地铁/弱网仍能打开站表与搜索）
  - **实时 ETA 域名**（`data.etabus.gov.hk`、`rt.data.gov.hk`、`data.etagmb.gov.hk`）：严格 **Network Only**，永不写入缓存，避免过期到站时间冒充实时数据。
- 缓存版本号变更时会清理旧缓存。

## 6. 已知数据边界与透明度说明

- **官方无简体字段**：MTR、LRT、MTR Bus 等官方源缺少简体文本时，`zhHans` 回退繁体（`zhHant`），不做机器翻译。
- **LWB 归类**：九巴开放平台 `co` 恒为 `KMB`，龙运无独立字段；当前按官方路线编号规则（A/NA/E、R8/R33/R42、S1/S64 系列、机场相关 X 线）拆分，并在 `manifest.json` 备注规则，起讫点已核对。
- **MTR 坐标**：使用地政总署 CSDI 三维室内地图（`Type=trainstation`）车站多边形质心（WGS84），适合距离排序，不用于导航；匹配不到的站不写入索引、不编造坐标。
- **LRT 坐标**：使用地政总署「地理位置搜寻」API（HK1980 网格）并通过官方 Geodetic Transform API 转为 WGS84；官方 CSV 方向仅有 `1/2`，`bound` 记为 `UNKNOWN`。
- **KMB / LWB 物理同站**：索引层保持各自命名空间（`KMB:` / `LWB:`），附近页可能出现同一物理站多条记录；合并展示可在 UI 层聚类。
- **CTB / GMB 快照状态**：仓库当前快照中可能仍为 `skipped` 或 `partial`，取决于首次手动运行构建结果；搜索页会透明提示。
- **实时数据边界**：所有 ETA 来自运营商官方接口，可能因网络、限流或 CORS 状态变化失败；界面统一显示「暂时无法取得实时到站资料」或对应错误态，并保留采集时间供判断新鲜度。
- **无后端、零密钥**：不存在任何服务端、数据库或需 API Key 的第三方 SDK。
