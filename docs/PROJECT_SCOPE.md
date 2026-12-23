# PROJECT_SCOPE — 项目边界与防跑偏契约

> 本文件是项目的最高范围约束。Step 0–5 的任何实现、依赖、类型字段与 UI 入口都不得突破以下边界。
> 违反任一条即视为回归（regression），必须回滚。自动化守卫见 `src/guardrails.test.ts` 与 `eslint.config.js`。

## 1. 产品定位

香港全港实时公共交通到站信息 PWA。**纯静态、零后端、零 API Key**，部署于 GitHub Pages。
覆盖 8 个运营商编码：`KMB`（九巴）、`LWB`（龙运）、`CTB`（城巴）、`NLB`（新大屿山巴士）、`MTR_BUS`（港铁巴士）、`GMB`（专线小巴）、`MTR`（港铁重铁）、`LRT`（轻铁），对应 7 大官方数据源（KMB/LWB 共用九巴开放数据平台）。

核心用户任务只有一个：**快速看到「某站 / 某路线」下一班车什么时候到**。

## 2. 主页面边界（永久锁定 3 个）

| # | Tab | Hash 路由 | 唯一职责 |
|---|-----|-----------|----------|
| 1 | 附近 Nearby | `#/nearby` | 基于用户定位，展示附近站点及其实时到站 |
| 2 | 搜索 Search | `#/search` | 按路线号 / 站点名（繁简英归一化）搜索并进入站点或路线站序 |
| 3 | 收藏 Favorites | `#/favorites` | 展示已收藏的「路线+站点」或「站点」及其实时到站 |

**硬性规则：**

- 永久禁止新增第 4 个 Tab、第 4 个主页面、独立设置页、独立关于页、独立路线详情页路由。
- 「站点详情」「路线站序」「运营商/语言/主题设置」等只能以**当前 Tab 内的底部抽屉（Sheet）或子视图**呈现，不改变当前 Tab 数量，不新增顶层路由。
- Hash 路由只识别 `#/nearby`、`#/search`、`#/favorites`；任何其他值（含 `#/map`、`#/settings`、`#/route/xxx`）一律回退到 `#/nearby`（见 `src/utils/hashRoute.ts`）。
- `src/pages/` 下只能存在 `NearbyPage.tsx`、`SearchPage.tsx`、`FavoritesPage.tsx` 三个 `*Page.tsx` 文件。

## 3. 绝对禁止项

| 类别 | 禁止内容 |
|------|----------|
| 地图与导航 | 禁止安装 `leaflet`、`react-leaflet`、`maplibre-gl`、`mapbox-gl`、`mapbox`、`@types/google.maps`、`@types/leaflet`、`@googlemaps/js-api-loader` 或任何地图 / 地理编码 / 路径规划 SDK；禁止嵌入地图瓦片、地图画布、路线折线。 |
| 路线规划 | 禁止 A 点到 B 点换乘规划、步行导航、行程时间对比、路线推荐、票价计算；禁止在类型中新增 `transfer`、`itinerary`、`journey`、`walkingDistance`、`navigation` 等字段。 |
| 后端与云服务 | 禁止 Express / Fastify / Koa / Next.js SSR、数据库、Supabase、Firebase、任何需要 API Key 的第三方 SDK、任何服务端代理。仓库内不得出现服务端运行时代码。 |
| 假数据 | 禁止编造路线号、站名、坐标、到站时间、票价；禁止 `mock` / `fake` / `sample` 数据进入 `src/` 或 `public/data/`；禁止在 ETA 未知时用 `0`、当前时间或随机值填充。 |
| 依赖膨胀 | 除已授权的 `react`、`react-dom`、`zustand` 及 `vite` / `typescript` / `tailwindcss` / `vitest` / `eslint` 必要工具链与 `@types/*` 外，任何新增依赖必须先写入 ADR 并在汇报中单独列明理由，未获批准不得安装。当前**未**引入图标库、路由库、i18n 库、日期库、图表库、UI 组件库。 |
| 提前越步 | Step 0 不写业务页面 UI、不写适配器网络请求、不抓取外部数据、不写入静态索引。 |

## 4. 数据真实性（P0 铁律）

1. 所有展示给用户的路线、站点、坐标、到站时间、备注必须可追溯到官方数据源（见 `docs/DATA_SOURCE_REGISTRY.md`）。
2. 统一领域模型强制携带来源类别与采集时间：
   - 静态索引：`NormalizedRoute.dataClass === 'B_STATIC'`、`StaticIndexManifest.builtAt`；
   - 实时数据：`EtaPrediction.dataClass`、`EtaFetchResult.fetchedAt`（Unix ms）。
3. UI 必须能根据 `fetchedAt` 与 `EtaFetchResult.status` 显示「数据过期 / 暂时无法取得实时到站资料」，不得把缓存或计划班次伪装成实时车辆。
4. `isScheduled === true` 的预测必须在 UI 上明确区分（计划班次 ≠ 实时车辆）。
5. 官方未提供简体或英文文本时，允许繁简转换 / 回退原文，**不得**杜撰翻译内容；三语字段缺失时回退 `zhHant`。
6. 尚未经 Step 1 实测的接口路径、字段名、CORS 结论，一律标记 `PENDING_PROBE`，不得写入适配器或文档结论。

## 5. 全局 UI 状态（7 种，缺一不可）

Step 3 的通用组件必须覆盖以下状态；Step 4 每个数据页面都必须能明确呈现：

| 状态 | 触发条件 | 用户可见表现（最低要求） |
|------|----------|--------------------------|
| `Loading` | 首次加载静态索引或 ETA 请求进行中 | 骨架屏 / 加载指示，不展示过期数字 |
| `Empty` | 请求成功但无班次、搜索结果为空、收藏为空 | 明确说明「暂时没有资料 / 没有结果」，提供下一步动作 |
| `Error` | 上游错误、解析失败、非预期 HTTP 状态 | 错误提示 + 重试按钮，保留已加载的静态信息 |
| `Offline` | `navigator.onLine === false` | 全局离线条，说明当前仅可查看缓存/静态索引，暂停轮询 |
| `Stale` | 有缓存数据但超出新鲜度阈值，或 `status === 'stale'` | 显示数据采集时间与「数据可能已过期」，允许手动刷新 |
| `LocationDenied` | 用户拒绝定位、定位超时或不可用 | 说明原因并提供转往「搜索」的手动路径，**不得**终止整个应用 |
| `Success` | 数据新鲜且非空 | 展示到站倒计时/时间、路线号、目的地、数据采集时间 |

`EtaFetchResult.status` 的 `cors_blocked` / `timeout` / `ended` 分别映射为 Error（含专门文案）/ Error（超时文案）/ Empty（服务已结束文案），不得静默失败。

## 6. 技术与部署边界

- 技术栈固定：Vite + React 18/19 + TypeScript（strict 全开）+ Tailwind CSS + Zustand + Vitest + ESLint。
- `vite.config.ts` 的 `base` 必须可由 `VITE_BASE_PATH` 或 `GITHUB_REPOSITORY` 推导，本地默认 `/`，项目站点为 `/<repo>/`，`<user>.github.io` 仓库为 `/`。
- 静态索引由 GitHub Actions 预构建到 `public/data/`，客户端只读取静态文件 + 直连官方实时 ETA 接口。
- 路由采用 Hash 模式，保证 GitHub Pages 刷新任意 URL 不出现 404（见 ADR-002）。

## 7. 验收标准（Definition of Done）

**Step 0 验收（本步）：**
- [ ] `npm run typecheck`、`npm run lint`、`npm run test`、`npm run build` 全部退出码 0。
- [ ] `src/types/transit.ts` 完整包含 Step 0 指定类型，零 `any`。
- [ ] 目录结构与 Step 0 指令一致；空模块有职责注释。
- [ ] 三份护栏文档存在且状态真实（数据源全部 `PENDING_PROBE`）。
- [ ] 依赖清单未引入未授权包；无地图库、无后端框架。
- [ ] `src/pages/` 恰好 3 个占位页面。

**后续步骤统一验收门槛：**
- 任一 UI 状态不得被静默吞掉；任何数据必须带 `dataClass` 与采集时间。
- 新增任何依赖、路由、Tab、类型字段若触碰第 2/3 节，视为不通过。
- 真实数据只来自 Step 1 实测通过的官方接口；使用假数据直接判定不通过。
