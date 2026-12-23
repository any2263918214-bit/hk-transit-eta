# ARCHITECTURE_DECISIONS — 架构决策记录（ADR）

> 格式：背景 → 决策 → 后果 → 被否决的方案。新增或推翻决策必须追加新 ADR，不得直接改写历史结论。

## ADR-001：GitHub Actions 预构建静态 JSON 索引，而非浏览器启动时全量拉取

**状态：** 已采纳（Step 0 定案，Step 1 落地）

**背景：**
- 项目托管于 GitHub Pages，只有静态文件托管能力，没有服务端计算与持久化缓存。
- 7 大官方数据源的静态部分（路线列表、站序、站点坐标、名称）数据量大、变化频率低（日级），而 ETA 变化频率高（秒/分钟级）。
- 若浏览器每次启动都向 7 个官方源全量拉取静态数据：首屏延迟不可控、请求数爆炸、容易触发官方限流、弱网/离线体验极差，且受 CORS 与各源分页差异影响。

**决策：**
1. 用 GitHub Actions 定时任务（每日）运行 `scripts/build-transit-index.mjs`：服务端拉取各官方源静态数据 → 归一化为 `NormalizedStop` / `NormalizedRoute` → 写入 `public/data/`，并生成 `manifest.json`（结构见 `StaticIndexManifest`）。
2. 产物随站点一起发布为纯静态文件；客户端只读取 `public/data/manifest.json` 与按需加载的运营商分片，不请求任何自建后端。
3. 实时 ETA 不在构建期固化，由客户端在运行时直连官方实时接口，结果归一化为 `EtaFetchResult`。
4. 索引带 `schemaVersion` 与 `builtAt`；构建失败的运营商在 manifest 中显式标 `skipped` / `partial` 并写 `note`，不阻断其他运营商发布。

**后果：**
- 首屏只需 1 次小体积清单请求 + 按需分片，弱网与静态托管友好；离线壳可缓存索引。
- 静态数据存在最长约 1 天的延迟（可接受：路线/站点变动频率低）；ETA 仍为实时。
- GitHub Actions 成为静态索引的唯一构建入口；本地开发需要 Step 1 的构建脚本产物或回退到空索引状态（UI 必须能处理）。
- 索引体积与分片策略在 Step 1 依据实测响应体积确定，不预先拍脑袋。

**被否决的方案：**
- 浏览器启动时全量拉取 7 源：首屏慢、易限流、无法离线冷启动。
- 自建 Vercel/Cloudflare Worker 代理缓存：违反「零后端」红线，增加运维与费用。
- 把静态索引硬编码进源码：不可持续、仓库膨胀、每次更新需重新构建提交源码。

---

## ADR-002：GitHub Pages 子路径兼容 + Hash 路由（防刷新 404）

**状态：** 已采纳（Step 0 定案）

**背景：**
- GitHub Pages 项目站点部署在 `https://<user>.github.io/<repo>/` 子路径下，而不是域名根目录。
- Pages 是纯静态托管，默认没有 SPA history fallback：使用 BrowserRouter 的深链接在直接访问或刷新时会 404。
- 本项目永久只有 3 个固定 Tab，没有动态路由参数需求。

**决策：**
1. **部署基路径**由 `vite.config.ts` 的 `resolveBaseFromEnv` 统一推导：
   - 显式 `VITE_BASE_PATH` 优先（规范化首尾 `/`，完整 `http(s)` URL 原样保留）；
   - 否则读取 `GITHUB_REPOSITORY`，取仓库名得到 `/<repo-name>/`；仓库名以 `.github.io` 结尾（用户/组织站点）时为 `/`；
   - 本地默认 `/`。
   - 所有静态资源通过 Vite 的 `base` 注入；运行时读取 `public/data/` 必须使用 `import.meta.env.BASE_URL` 拼接，禁止硬编码 `/data/...`。
2. **路由采用 Hash 模式**：`#/nearby`、`#/search`、`#/favorites`。路由状态不影响服务端路径，刷新与直接打开永不会 404，也不需要在仓库里放 `404.html` 跳转技巧。
3. Step 0 以自研极简纯函数实现（`src/utils/hashRoute.ts`，约 30 行），**不引入 `react-router` 等路由库**：只有 3 个固定 Tab、无动态段、无嵌套路由，引入路由库属于依赖膨胀。若未来确需路由库，HashRouter 仍为首选方案，且需新 ADR 批准。
4. 非法 hash 一律回退 `#/nearby`，保证 main 永不空白。

**后果：**
- 任意子路径部署、刷新、分享链接均可靠；部署迁移（改仓库名）只需改 `VITE_BASE_PATH` 或依赖自动推导。
- URL 带 `#`，对 SEO 不友好——本项目是工具型 PWA，非内容站点，可接受。
- 新增「站点详情 / 路线站序」只能作为 Sheet 或子视图，不得扩展 hash 段为独立主页面（见 `docs/PROJECT_SCOPE.md` §2）。

**被否决的方案：**
- BrowserRouter + `404.html` 重定向 hack：依赖额外技巧、首次加载闪烁、本地与线上行为不一致。
- react-router：为一个 3 值枚举引入额外依赖与 API 面。
- 直接部署到 `<user>.github.io` 根仓库：无法与个人主页等其他项目共存，不灵活。

---

## ADR-003：独立运营商 Adapter 模式 + 严格 `EtaFetchResult` 错误分类

**状态：** 已采纳（Step 0 定案，Step 2 实现）

**背景：**
- 7 大数据源由不同部门维护，路径、字段、时间格式、方向枚举、错误语义、CORS 行为均不一致。
- 若 UI 直接调用上游接口，任何一家的字段变化或故障都会渗透到页面组件；也无法统一处理超时、CORS、限流与降级。

**决策：**
1. 每个数据源一个独立 adapter（`src/adapters/<operator>*.ts`），对外暴露统一签名（输入：站点/路线标识；输出：`EtaFetchResult`）。adapter 是唯一允许调用外部官方接口的层。
2. **Adapter 永不向调用方抛异常**：所有失败都必须归一化为 `EtaFetchResult`，`status` 严格限定为：
   - `ok` / `empty` / `ended`：上游正常，分别表示有班次 / 无班次 / 当日服务结束；
   - `error`：非预期 HTTP 状态、响应结构不符、解析失败；
   - `timeout`：受控超时（由 adapter 内部超时控制触发）；
   - `cors_blocked`：浏览器因 CORS 无法读取响应（以 `TypeError` 网络错误 + 预检失败等可判定信号归类；无法判定时归 `error`，不得臆测）；
   - `stale`：仅当返回的是约定的过期/缓存结果时使用。
   - 每个结果都必须带 `fetchedAt`（Unix 毫秒）与 `source`（官方域名/接口标识），异常时附 `errorMessage`。
3. 预测条目统一为 `EtaPrediction`：`etaTimestamp`（ISO 8601 | null）、`minutesLeft`（number | null）、`isScheduled`、`seq`、`dataClass`。官方缺失值保持 `null`，禁止用 `0` 或当前时间兜底。
4. 并发与节流在编排层（hooks / service）统一处理：单源超时、请求去重、页面不可见暂停轮询、离线停止轮询；adapter 只负责单次请求与归一化，不做跨源调度。
5. 错误分类必须有单元测试覆盖（Step 2），使用注入的 fetch 替身，不依赖真实网络；测试数据不得进入生产代码。

**后果：**
- 新增/下线某运营商只影响其 adapter 与 manifest 条目，UI 与 Store 零改动。
- 所有异常路径可被 UI 精确映射到 7 种全局状态（见 `docs/PROJECT_SCOPE.md` §5），不会出现「白屏 / 无限加载」。
- 每个 adapter 需要各自维护字段映射与测试，工作量集中在 Step 2；这是有意为之的隔离成本。

**被否决的方案：**
- 单一「万能」适配器内做 7 套 if/else：字段与错误语义互相污染，测试困难。
- 让官方异常直接抛到 React ErrorBoundary：粒度太粗，无法区分超时 / CORS / 无班次，也无法局部降级。
- 引入第三方 transit SDK：违反依赖最小化与数据溯源要求，且多为需要 API Key 的封闭服务。

---

## ADR-004：静态索引按运营商分片 + 紧凑 JSON + 原子替换

**状态：** 已采纳（Step 1 落地，Step 3 读取）

**背景：**
- 全量静态索引（路线站序 + 站点坐标 + 三语名称）若打成单个 JSON，体积与解析耗时都会拖慢低端手机首屏。
- 构建期需访问 7 大官方源（其中多个源限流/间歇超时），一次失败不应污染已上线索引。
- 站点坐标缺失时（MTR/LRT 官方 CSV 无经纬度）不能编造，必须显式标 `skipped`。

**决策：**
1. 按运营商分片：`stops-{operator}.json`、`routes-{operator}.json`；站点只输出被该运营商路线实际引用的记录，路线站序通过全局 `stopId`（`${operator}:${rawStopId}`）引用同分片站点。
2. 另出 `search-index.json`：仅含 `{ id, operator, mode, name }` 的站点与 `{ id, operator, mode, routeNumber, bound, serviceType?, origin, dest, stopCount }` 的路线，不含 `stopIds`，供搜索页一次加载后本地检索。
3. 所有 JSON 由 `JSON.stringify` 输出（零缩进、无多余空白），由 GitHub Pages 的 gzip 压缩传输；实测快照（KMB/LWB/NLB/MTR_BUS）总计约 4.9 MB 原始 / 1.1 MB gzip。
4. KMB 与 LWB 站点按各自命名空间分别输出（同一物理站可能出现两条，展示层可按坐标/名称合并）；LWB 归类规则写入 manifest `note`。
5. 请求层：全局并发上限 10，`rt.data.gov.hk` 上限 4、`data.etagmb.gov.hk` 上限 8；30s 超时；最多 3 次指数退避（429 遵守 `Retry-After`；4xx 不重试）。可用 `TRANSIT_BUILD_CACHE` 做本地断点缓存，CI 不开启。
6. 写入：全部产物先写入 `public/.data-stage-*`，自校验（合法 JSON、三语必填、坐标在 `lat 22.1~22.6 / lng 113.8~114.5`、ID 唯一、无悬空 `stopId`、无 `NaN/Infinity`、文件字节数与 manifest 一致）通过后，才 `rename` 替换 `public/data`；任何失败保留旧目录并以非 0 退出，工作流不提交。
7. MTR/LRT 在官方坐标源确认前标 `skipped`，不生成占位坐标。

**后果：**
- 首屏只按需加载附近所需运营商分片；搜索只读 `search-index.json`（当前快照 1.7 MB / gzip 322 KB）。
- 任一运营商抓取失败只影响自身状态（`partial`/`skipped`），不阻断其他运营商更新。
- 每日构建可重复运行；CI 中失败不会覆盖既有索引。

**被否决的方案：**
- 单一巨型 `index.json`：首屏解析与内存占用不可控。
- 用 `0,0` 或猜测坐标补齐 MTR/LRT：违反数据真实性红线。
- 构建脚本直接写入 `public/data`：中途失败会留下半成品。

---

## ADR-005：MTR/LRT 坐标合成、站点级增量缓存与上一版分片兜底

**状态：** 已采纳（Step 1.5 落地）

**背景：**
- MTR 官方静态 CSV（`mtr_lines_and_stations.csv`、`light_rail_routes_and_stops.csv`）只含线路/方向/站码/中英文名/次序，不含经纬度；但「附近」功能必须有真实坐标。
- CTB 无批量站点接口，GMB 需逐站取坐标，单日全量抓取数千次请求极易受官方限流/超时影响；每日重建不能从零开始，也不能因单日失败把已可用分片覆盖成空。

**决策：**
1. **MTR 坐标**：构建期查询地政总署 CSDI 三维室内地图 `Index` 图层（`Type='trainstation'`，`returnCentroid=true&outSR=4326`），用官方 CSV 的英文名（规范化后）与中文名精确匹配站码；匹配不上时该站不写入索引并在 manifest note 列出，禁止模糊猜站或编造坐标。当前 97/97 匹配，CSDI 多出的 Racecourse 不入库。
2. **LRT 坐标**：构建期调用地政总署「地理位置搜寻」API（仅接受 `LR ...` 候选、规范化英文/中文名精确匹配，先查 `<名>輕鐵站` 再查 `<名>`），拿到 HK1980 网格 `x/y` 后调用官方 Geodetic Transform API（`inSys=hkgrid&outSys=wgsgeog`）换算为 WGS84；当前 68/68 匹配，0 未匹配。绝不在本地做近似投影换算。
3. **站点级缓存**：`.cache/transit-stops/{ctb,gmb,lrt}.json` 以 `rawStopId` 为键缓存站点静态详情（坐标、CTB 站名、LRT 来源坐标），默认 TTL 7 天。构建优先复用未过期条目，只补拉缺失/过期站点；请求失败但存在旧条目时用旧条目兜底并把运营商标 `partial`。CI 用 `actions/cache@v4` 持久化该目录（key `transit-stops-v1-<os>-<run_id>`，前缀 restore-keys）。
4. **上一版分片兜底**：写入前比较本次与 `public/data/manifest.json` 的上一版统计；若本次为 `partial`/`skipped` 且路线或站点数变少，则沿用上一版 `stops-<slug>.json` / `routes-<slug>.json`，manifest 标 `partial` 并注明旧 `builtAt`。新数据 `ok` 时即使数量减少也以新数据为准（视为官方变更）。
5. 仍保持「暂存目录 → 全量自校验 → 原子替换」；全部运营商失败则非 0 退出、不触碰 `public/data`。
6. MTR/LRT 无简体字段，`zhHans` 回退 `zhHant`；MTR 多线换乘站与 LRT 多线站不写 `lineCode`，线路关系以 `routes-*.json` 为准；LRT 方向 1/2 无语义，`bound` 记 `UNKNOWN`、`serviceType` 存原始方向。

**后果：**
- MTR/LRT 进入静态索引与搜索，重铁/轻铁实时 ETA 在 Step 2 可直接复用 `stationCode`（MTR 站码 / LRT Stop ID 与 Next Train API 对应）。
- CTB/GMB 首日仍可能因沙盒或 CI 网络慢而 partial/skipped，但缓存生效后每日只补增量；旧分片兜底保证数据不退化。
- 依赖地政总署 CSDI / GeoInfo Map / Geodetic 三个官方接口；任一不可用只会影响对应运营商并触发旧分片兜底。

**被否决的方案：**
- 使用 OSM 或社区坐标：非官方来源，不符 Step 1.5 拍板。
- 用 MTR Bus 相邻站点坐标替代 LRT 站坐标：位置偏几十米且覆盖不全，属推断。
- 每次全量重抓 CTB/GMB 站点：请求量与超时率不可接受。
- 删除旧数据从空重建：单日故障会导致线上索引缺失。

---

## ADR-006：PWA 离线壳与实时 ETA 的缓存边界

**状态：** 已采纳（Step 5 落地）

**背景：**
- 香港地铁/隧道弱网场景常见，应用壳与静态站表需要离线可用；但实时到站时间若被缓存，会误导用户。

**决策：**
1. 仅生产构建注册 `public/sw.js`（`import.meta.env.PROD`），注册路径与 scope 基于 `BASE_URL`，兼容 `/repo/` 子路径。
2. 导航请求 `stale-while-revalidate`；同源静态资源 `cache-first`；`data/*.json` 静态索引 `stale-while-revalidate`。
3. 所有跨域请求不拦截；`data.etabus.gov.hk`、`rt.data.gov.hk`、`data.etagmb.gov.hk` 在任何缓存逻辑之前显式 `return`，严格 Network Only。
4. 缓存名带版本前缀，activate 时清理旧版本缓存。
5. 以 `src/pwa.test.ts` 守卫 manifest 字段、图标存在性与 Service Worker 的 ETA 跳过顺序。

**后果：**
- 断网时仍可打开缓存的应用壳与已访问过的站表/搜索索引；ETA 区域按应用层 `EtaStatus` 显示不可用，而不是旧数据。
- 升级缓存策略仅需提升 `CACHE_NAME` 版本号。

---

## ADR-007：每日构建拆分为并行 Job + 合并脚本

**状态：** 已采纳（Step 5 落地）

**背景：**
- CTB 与 GMB 需逐站抓取，耗时显著高于 core 运营商；放在同一 Job 会互相拖累并增加超时风险。

**决策：**
1. `daily-data-build.yml` 拆为 `build-core`、`build-ctb`、`build-gmb` 三个并行 Job，各自独立 `TRANSIT_OUT_DIR` 与 7 天站点缓存目录（`.cache/transit-stops-{core,ctb,gmb}`）。
2. `merge-and-commit` 以 `if: always()` 运行，但要求 `build-core` 成功；失败或缺失的 CTB/GMB 产物在合并时自动沿用仓库上一版分片并标 `partial`。
3. `scripts/merge-transit-shards.mjs` 负责校验各来源分片、处理新分片退化回退、重建 `search-index.json` 与 `manifest.json`、全量校验后原子替换 `public/data`；若与现有分片无实质差异则不写盘，CI 安静退出。

**后果：**
- 任一慢速运营商失败不会拖垮其他运营商更新，也不会把已有数据覆盖成空。
- 合并产物的字节数、引用完整性与 `static-index.test.ts` 契约保持一致。
