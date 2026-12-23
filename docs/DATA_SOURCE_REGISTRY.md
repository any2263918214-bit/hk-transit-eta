# DATA SOURCE REGISTRY — 官方数据源登记表（Step 1 实测结果）

> **实测时间：** 2026-12-23 22:05–22:07 HKT（UTC 14:05–14:07），脚本 `scripts/probe-apis.mjs`，原始记录 `docs/probe-results.json`。
> **探测条件：** Node.js 原生 `fetch`，单请求 15s 超时，所有请求携带 `Origin: https://example.github.io`；POST 接口额外执行 `OPTIONS` 预检。
> **状态定义：** `DIRECT_OK`＝2xx 且带 `Access-Control-Allow-Origin`；`CORS_BLOCKED`＝2xx 但无 ACAO（浏览器不可直连，构建期可用）；`PREFLIGHT_OK`＝预检通过；`HTTP_ERROR`＝非 2xx；`TIMEOUT`＝15s 超时；`PARTIAL`＝同一数据源部分端点超时/失败。
> **网络事实：** 本构建沙盒访问 `rt.data.gov.hk` 与 `data.etagmb.gov.hk` 存在间歇性超时（同一 URL 重试可成功，见 `probe-results.json` 与下方备注）。因此探针中出现 `TIMEOUT` 不等于接口永久不可用；构建脚本已加入并发上限、超时与指数退避重试，并按实际结果标 `partial` / `skipped`。本节结论不包含任何对接口稳定性的臆测。

## 1. 实测矩阵（7 大数据源 / 8 个运营商编码）

| 数据源 | 运营商编码 | 静态目录 | 实时 ETA | `Access-Control-Allow-Origin` | `OPTIONS` 预检 | 关键字段实测摘要 | 备注 / 异常 |
|---|---|---|---|---|---|---|---|
| 九巴 / 龙运开放数据平台 `https://data.etabus.gov.hk` | `KMB`、`LWB` | **DIRECT_OK**（`/kmb/route/`、`/kmb/stop`、`/kmb/route-stop/1/outbound/1` 均 200） | **DIRECT_OK**（`/kmb/eta/{stop}/1/1` 200） | `*`（全部 KMB 端点） | 无（仅 GET） | 路线列表 `data[].{route,bound,service_type,orig_tc,orig_sc,orig_en,dest_tc,dest_sc,dest_en}`；站点 `data[].{stop,name_tc,name_sc,name_en,lat,long}`（经纬度为字符串）；站序 `data[].{route,bound,service_type,seq,stop}`；ETA `data[].{co,route,dir,service_type,seq,dest_tc,dest_sc,dest_en,eta_seq,eta,rmk_tc,rmk_sc,rmk_en,data_timestamp}`（`eta` 为 ISO 8601 `+08:00`） | 官方数据字典明确 `co` 恒为 `"KMB"`，路线列表**同时包含 LWB 路线**（已核对 A31/A41/E33 等）；`/lwb/*` 命名空间实测返回 422，不可用 |
| 同上（LWB 路径探测） | `LWB` | **HTTP_ERROR**（`GET /v1/transport/lwb/route/` → 422 `{"code":422,"message":"Invalid/Missing parameter(s)."}`） | 与 KMB 共用 `/kmb/eta/*` | `*`（422 响应也带 ACAO） | 无 | 同 KMB | 无独立 LWB API；构建脚本按路线编号规则归类（详见 `build-transit-index.mjs` 的 `isLwbRoute` 与 manifest note） |
| 城巴 `https://rt.data.gov.hk/v2/transport/citybus` | `CTB` | **PARTIAL**：`/route/CTB` **TIMEOUT**（15s）；`/stop` **TIMEOUT**（15s）；`/route-stop/CTB/1/outbound` 200；`/stop/001027` 200 | **DIRECT_OK**（`/eta/CTB/001027/1` 200，244ms） | `*`（所有成功响应） | 无（仅 GET） | 路线 `data[].{co,route,orig_tc,orig_sc,orig_en,dest_tc,dest_sc,dest_en}`（**无 bound 字段**，方向需分别请求 `outbound`/`inbound`）；站序 `data[].{co,route,dir,seq,stop}`；站点 `data.{stop,name_tc,name_sc,name_en,lat,long}`；ETA `data[].{co,route,dir,seq,stop,dest_tc,dest_sc,dest_en,eta_seq,eta,rmk_*,data_timestamp}` | **`GET /stop` 不存在**：直接实测返回 422 `MissingAuthenticationTokenException`；官方只有 `/stop/{stop_id}` 单站接口，全量站点需按站码逐个拉取。`/route/CTB` 在探针中 15s 超时，但同一 URL 在探索阶段与旧版 `/v1/transport/citybus-nwfb/route/ctb` 均正常返回 200 |
| 新大屿山巴士 v2 `https://rt.data.gov.hk/v2/transport/nlb` | `NLB` | **DIRECT_OK**：`route.php?action=list` 200；`stop.php?action=list&routeId=2` 200 | **DIRECT_OK**：`stop.php?action=estimatedArrivals&routeId=2&stopId=221&language=zh` 200 | `*` | 无（仅 GET） | 路线 `routes[].{routeId,routeNo,routeName_c,routeName_s,routeName_e,overnightRoute,specialRoute}`（**无方向枚举**，`routeId` 即方向/变体，成对出现如 routeNo 1 的 routeId 1/2）；站点 `stops[].{stopId,stopName_c,stopName_s,stopName_e,stopLocation_*,latitude,longitude,fare,fareHoliday}`（按站序返回）；ETA `estimatedArrivals[].{estimatedArrivalTime,routeVariantName,departed,noGPS,wheelChair,generateTime}` | 静态站点列表已含经纬度（字符串）；ETA 时间为 `YYYY-MM-DD HH:mm:ss`（香港时间，无时区后缀） |
| 港铁重铁 Next Train `https://rt.data.gov.hk/v1/transport/mtr/getSchedule.php` | `MTR` | **CORS_BLOCKED**（官方 CSV `https://opendata.mtr.com.hk/data/mtr_lines_and_stations.csv` 200，14,161 bytes，**无 ACAO**，仅适合构建期拉取） | **DIRECT_OK**（`?line=TWL&sta=TSW` 200） | ETA：`*`；CSV：无 | 无 | CSV 表头：`Line Code,Direction,Station Code,Station ID,Chinese Name,English Name,Sequence`（**无经纬度**）；ETA `data["{line}-{sta}"].DOWN/UP[] = {seq,dest,plat,time,ttnt,valid,source}`，顶层 `{sys_time,curr_time,data,isdelay,status,message}` | CSV 无简体文本、无坐标（坐标源见 §3.1）；Direction 为 `DT`/`UT`（含 `LMC-*`/`TKS-*` 支线）；`ttnt` 为分钟数字符串 |
| 轻铁 Next Train `https://rt.data.gov.hk/v1/transport/mtr/lrt/getSchedule` | `LRT` | **CORS_BLOCKED**（官方 CSV `https://opendata.mtr.com.hk/data/light_rail_routes_and_stops.csv` 200，14,204 bytes，**无 ACAO**） | **DIRECT_OK**（`?station_id=100` 200） | ETA：`*`；CSV：无 | 无 | CSV 表头：`Line Code,Direction,Stop Code,Stop ID,Chinese Name,English Name,Sequence`（**无经纬度**）；ETA `platform_list[].{platform_id,route_list[]}`，`route_list[]` 含 `{route_no,dest_ch,dest_en,time_ch,time_en,arrival_departure,platform/special/stop...}` | CSV 无简体文本、无坐标（坐标源见 §3.2）；首请求冷启动可能 >20s（探索阶段 20s 超时，60s 重试 0.8s 成功） |
| 港铁巴士 `https://rt.data.gov.hk/v1/transport/mtr/bus/getSchedule` | `MTR_BUS` | **CORS_BLOCKED**（`mtr_bus_routes.csv` 4,083 bytes、`mtr_bus_stops.csv` 70,777 bytes，均 200 无 ACAO） | **DIRECT_OK**（POST 200） | POST 响应：`*`；CSV：无 | **PREFLIGHT_OK**（`OPTIONS` 200；`access-control-allow-origin: *`；`access-control-allow-methods: POST`；`access-control-allow-headers: content-type`） | CSV 路线：`ROUTE_ID,ROUTE_NAME_CHI,ROUTE_NAME_ENG,IS_CIRCULAR,LINE_UP,LINE_DOWN,REFERENCE_ID`（含引号内逗号，需标准 CSV 解析）；CSV 站点：`ROUTE_ID,DIRECTION,STATION_SEQNO,STATION_ID,STATION_LATITUDE,STATION_LONGITUDE,STATION_NAME_CHI,STATION_NAME_ENG,REFERENCE_ID`（含经纬度）；ETA 请求 `POST {"language":"zh","routeName":"K51"}`，响应 `{appRefreshTimeInSecond,busStop[].{busStopId,bus[].{arrivalTimeInSecond,arrivalTimeText,busId,busRemark,departureTimeInSecond,departureTimeText,isDelayed,isScheduled,lineRef}}}` | 实际 `REFERENCE_ID` 为路线变体键（42 条），站点表用同一 `REFERENCE_ID` 关联；CSV 无简体字段 |
| 专线小巴 `https://data.etagmb.gov.hk` | `GMB` | **PARTIAL**：`/route/NT` **TIMEOUT**、`/route/HKI` **TIMEOUT**（15s）；`/route/KLN` 200；`/route/NT/1` 首次 30s 超时、后续 200；`/route/NT/101M` 200；`/route-stop/2003240/1` 200；`/stop/20002597` 200 | **DIRECT_OK**（`/eta/route-stop/2003240/1/1` 200） | `*`（所有成功响应） | 无（GET） | 区域路线码 `data.routes[]`（HKI 107 / KLN 133 / NT 333 条）；路线详情 `data[].{route_id,region,route_code,description_*,directions[].{route_seq,orig_tc,orig_sc,orig_en,dest_tc,dest_sc,dest_en,headways}}`；站序 `data.route_stops[].{stop_seq,stop_id,name_tc,name_sc,name_en}`（**无坐标**）；站点坐标 `data.coordinates.wgs84.{latitude,longitude}`；ETA `data.eta[].{eta_seq,diff,timestamp,remarks_tc,remarks_sc,remarks_en}` | 无批量站点接口，坐标必须逐站 `GET /stop/{stop_id}`；沙盒内高并发时超时率明显（见 `probe-results.json`），构建脚本对 `data.etagmb.gov.hk` 单独限流为 8 并发并重试 |

## 2. CORS 结论（供 Step 2 浏览器直连使用）

| 数据源 | 浏览器是否可直连实时 ETA | 依据 |
|---|---|---|
| KMB / LWB | ✅ 可 | GET 200 且 `Access-Control-Allow-Origin: *` |
| CTB | ✅ 可（成功响应均带 ACAO `*`） | `/route-stop`、`/stop/{id}`、`/eta` 均 200 + `*`；但接口偶发超时需前端超时重试 |
| NLB | ✅ 可 | 全部 200 + `*` |
| MTR（重铁） | ✅ 可 | `getSchedule.php` 200 + `*` |
| LRT（轻铁） | ✅ 可 | `getSchedule` 200 + `*` |
| MTR Bus | ✅ 可 | `OPTIONS` 200（allow POST）+ POST 200 + `*`；仅 `content-type` 需要预检 |
| GMB | ✅ 可 | 成功响应均带 `*` |

**静态 CSV（`opendata.mtr.com.hk`）不参与浏览器直连**：无 ACAO（`CORS_BLOCKED`），只由 Step 1 的 GitHub Actions / 构建脚本在 Node 端拉取；客户端只读 `public/data/` 下的同源静态文件。GMB 站点坐标虽然在设计上可由浏览器逐站获取，但实际由构建脚本收敛进静态索引，避免运行时数千次请求。

## 3. MTR / LRT 官方坐标源实测（Step 1.5，2026-12-23 HKT）

### 3.1 MTR 重铁：官方 CSV 站表 + 地政总署 CSDI 三维室内地图车站质心（WGS84）

| 项 | 实测结果 |
|---|---|
| 站表 | `https://opendata.mtr.com.hk/data/mtr_lines_and_stations.csv` → 200，14,161 B，273 行；97 个唯一 `Station Code`；24 个 `Line Code × Direction` 分组（含 EAL `LMC-*` 落马洲支线、TKL `TKS-*` 支线）；无经纬度 |
| 坐标源 | 地政总署 CSDI 三维室内地图（3D Indoor Map）`Index` 图层 FeatureServer：`https://portal.csdi.gov.hk/server/rest/services/common/landsd_rcd_1671437329821_60808/FeatureServer/0/query?where=Type%3D%27trainstation%27&outFields=OBJECTID,Venue_ID,Venue_Eng_name,Venue_Chi_name,Type&returnGeometry=false&returnCentroid=true&outSR=4326&resultRecordCount=200&f=json` → **200**，`application/json`，`access-control-allow-origin: https://example.github.io`（回显 Origin） |
| 返回内容 | 98 条 `Type=trainstation` 场地；字段 `Venue_ID / Venue_Eng_name / Venue_Chi_name / Type`；每条带 `centroid {x, y}`（`outSR=4326`，即 WGS84 经纬度；`y`=lat，`x`=lng） |
| 匹配方式 | 英文名规范化（转小写、去尾部 `Station`、去括号/标点、去 `MTR` 前缀）→ 中文名规范化（去 `鐵路站/站`、去 `港鐵`）兜底；**精确相等才匹配，不做模糊猜站** |
| 匹配率 | **97 / 97** 港铁 CSV 车站全部匹配；未匹配 **0** |
| 未使用条目 | CSDI 多出的 1 条 `Racecourse Station / 馬場鐵路站`（MTR 官方 CSV 无此站码）未写入索引，不编造站码 |
| 抽查 | `TSW 荃灣` → 22.373624573, 114.117828872；`ADM 金鐘` → 22.278735187, 114.165783082；`TUM 屯門` → 22.395104107, 113.973179488 |
| 其它 | 官方 CSV 无简体 → `zhHans` 回退 `zhHant`；多线换乘站（如 ADM）不写 `lineCode`（线路关系见 `routes-mtr.json`）；`Direction` 含 `DT`→`DOWN`、`UT`→`UP`（含 `LMC-DT` / `TKS-UT` 支线） |

### 3.2 LRT 轻铁：官方 CSV 站表 + 地政总署「地理位置搜寻」API + 官方 Geodetic 坐标转换

| 项 | 实测结果 |
|---|---|
| 站表 | `https://opendata.mtr.com.hk/data/light_rail_routes_and_stops.csv` → 200，14,204 B，382 行；**68 个唯一 `Stop ID`**；22 个 `Line Code × Direction` 分组（11 条线，Direction 为 `1`/`2`）；无经纬度 |
| 位置源 | 地政总署「地理位置搜寻」API：`https://www.map.gov.hk/gs/api/v1.0.0/locationSearch?q=<站名>輕鐵站` → 200，`access-control-allow-origin: *`，返回 `{nameZH,nameEN,addressZH,addressEN,districtZH,districtEN,x,y}`，`x/y` 为 **HK1980 网格（EPSG:2326）** 米制坐标 |
| WGS84 转换 | 官方 Geodetic Transform API：`https://www.geodetic.gov.hk/transform/v2/?inSys=hkgrid&outSys=wgsgeog&e=<x>&n=<y>` → 200，`access-control-allow-origin: *`，返回 `{wgsLat,wgsLong}` |
| 匹配方式 | 仅接受 `nameEN` 以 `LR ` 开头的候选；英文名（去 `LR ` 前缀与 `Light Rail Stop` 后缀）或中文名（去 `輕鐵` 前缀 / `輕鐵站` 后缀）精确相等；先查 `<中文名>輕鐵站`，无结果再查 `<中文名>`（`輕鐵車廠` 需此兜底） |
| 匹配率 | **68 / 68** 全部匹配；未匹配 **0** |
| 抽查 | Stop ID `1` 屯門碼頭：HK80 814665,825962 → 22.372707101, 113.967116923；Stop ID `920` 三聖 → 22.384556207, 113.975090856；坐标范围 lat 22.3727–22.4697、lng 113.9611–114.0344 |
| 其它 | 官方 CSV Direction 仅 `1`/`2`、无上下行语义 → `bound` 记 `UNKNOWN`，原始方向存 `serviceType`；官方 CSV 无简体 → `zhHans` 回退 `zhHant`；单线站写 `lineCode`，多线站不写 |

> 两个坐标源均为香港特区政府地政总署官方开放接口（CSDI / DATA.GOV.HK / GeoInfo Map / Geodetic Office），不使用任何第三方或 OSM 数据。LRT 的 HK1980→WGS84 转换由地政总署官方转换 API 完成，不在本地近似计算。

### 3.3 GMB 专线小巴：运输署官方批量 GeoJSON（Step 6.5 实测，首选）

| 项 | 实测结果 |
|---|---|
| 403 现象 | 2026-12-23 `Daily Transit Index Build` 两次运行中，GitHub Actions 运行器在约 13 秒内完成 573 次 `route/{region}/{code}` 详情请求后，后续 `route-stop/{routeId}/{routeSeq}` 与 `stop/{stopId}` 全部返回 **HTTP 403**，响应为 `<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.01 Transitional//E…`（CloudFront/WAF 错误页） |
| 低频诊断（Actions 运行器 `52.148.2.122`，`x-amz-cf-pop: DFW57-P2`） | `GET /route-stop/2010005/1` 默认请求 → **200**，`content-type: application/json`，`x-cache: Miss from cloudfront`；追加 `Accept: application/json` + 浏览器 UA → **200**；`GET /stop/20001477` 默认与带请求头 → **200**；`GET /route/NT/101M` → **200**。本地（`x-amz-cf-pop: HKG1-P2`）复测同为 200，说明并非 IP 地区封锁或缺少 UA，而是高频突发触发边缘网关限流 |
| 批量数据源 | 运输署 DATA.GOV.HK 数据集「Routes and fares of public transport (GeoJSON)」→ `https://static.data.gov.hk/td/routes-fares-geojson/JSON_GMB.json` → **200**，**20,018,994 B**，`application/json`，WGS84 Point |
| 字段 | `routeId`、`routeSeq`、`routeNameC/S/E`、`district`、`locStartNameC/S/E`、`locEndNameC/S/E`、`stopSeq`、`stopId`、`stopNameC/S/E`、`geometry.coordinates [lng, lat]` |
| 覆盖与规模 | 13,176 个 Point；781 个唯一 `routeId`；1,167 个 `routeId × routeSeq`（`routeSeq` 仅 `1`/`2`，对应 `O`/`I`）；4,796 个唯一 `stopId`；481 个唯一路线号，与 GMB API 三区路线列表（HKI 107 + KLN 133 + NT 333，去重 481）**100% 对应（缺失 0 / 多余 0）**；坐标越界 0；字段空值 0；每个 `routeId × routeSeq` 的 `stopSeq` 连续从 1 开始（0 断档） |
| 与 GMB API 一致性 | `routeId=2003240, routeSeq=1`（101M）批量源 8 站与 `GET /route-stop/2003240/1` 的 `stop_seq/stop_id/name_tc` **逐项完全一致**；`stopId=20002597` 批量源坐标 `[114.264245, 22.315846]` 与 `GET /stop/20002597` 的 `wgs84`（`114.26424525693855, 22.315845573505552`）一致 |
| 采用方案 | `scripts/build-transit-index.mjs` 的 `buildGmbFromTdBulk()` 优先使用该单文件批量源（**1 次 HTTP 请求** 完成全部 GMB 路线/站序/站点坐标），失败时回退既有 GMB API 逐站逻辑。本地单源试构建：`GMB ok / 1,167 路线 / 4,796 站点 / 1 次请求 / 0 重试` |
| 未被采用的替代源 | 运输署 `STOP_GMB.csv` 仅为「Delta change on coordination of GMB terminus location」增量表（无完整站点与站序）；CSDI 仅提供 GMB 总站/路线几何；均不能提供 ETA 所需的 `route_id/route_seq/stop_seq/stop_id` 全量映射 |

## 4. Step 1.5 构建结论（`public/data/` 快照）

**2026-12-23 22:42 HKT 本地快照：** `KMB` ok / `LWB` ok / `NLB` ok / `MTR_BUS` ok / `MTR` ok / `LRT` ok。后续 Actions 已补齐 **CTB（690 路线 / 2,593 站点，ok）**；**GMB 自 Step 6.5 起改用 §3.3 运输署批量 GeoJSON（试构建 1,167 路线 / 4,796 站点，ok）**，在线统计以 `public/data/manifest.json` 为准。

| 运营商 | 快照状态 | 路线 | 站点 | 说明 |
|---|---|---:|---:|---|
| `KMB` | ok | 1434 | 6242 | 未退化；1586 个 route variant 的 KMB 部分全部成功 |
| `LWB` | ok | 152 | 868 | 未退化；归类规则见 `isLwbRoute` |
| `CTB` | skipped（沙盒网络） | 0 | 0 | 无批量站点接口；已接入 `.cache/transit-stops/ctb.json`（TTL 7 天），Actions 恢复缓存后增量补齐 |
| `NLB` | ok | 66 | 332 | 未退化 |
| `MTR_BUS` | ok | 58 | 719 | 未退化 |
| `GMB` | skipped（沙盒网络） | 0 | 0 | 已接入 `.cache/transit-stops/gmb.json`（TTL 7 天），Actions 恢复缓存后增量补齐 |
| `MTR` | **ok** | 24 | 97 | 官方 CSV 站表 + CSDI 三维室内地图质心；匹配 97/97 |
| `LRT` | **ok** | 22 | 68 | 官方 CSV 站表 + 位置搜寻 API + Geodetic 转换；匹配 68/68；缓存命中 68 |

**站点级增量缓存与分片兜底（Step 1.5 新增）：**
- 缓存目录 `.cache/transit-stops/{ctb,gmb,lrt}.json`，结构 `{schemaVersion, operator, updatedAt, entries:{ [rawStopId]: {fetchedAt, ...} }}`。
- 每次构建：命中未过期（默认 7 天，`TRANSIT_STOPS_CACHE_TTL_DAYS`）条目直接复用；仅对缺失/过期站点发起真实请求；请求失败但存在旧条目时用旧条目兜底并标 `partial`（note 记录「过期兜底 N」）。`TRANSIT_STOPS_CACHE_DIR=off` 可关闭。
- GitHub Actions 使用 `actions/cache@v4` 缓存 `.cache/transit-stops`（key `transit-stops-v1-<os>-<run_id>`，restore-keys 前缀命中最近一次成功构建），每日仅增量补拉。
- 上一版分片兜底：若某运营商本次 `partial`/`skipped` 且路线或站点数少于 `public/data/manifest.json` 中的上一版，则沿用上一版 `stops-*.json` / `routes-*.json`，manifest 标 `partial` 并在 note 注明「沿用上一版可用分片（builtAt …）」；已在副本目录实测通过（NLB 单独构建时 KMB/LWB/MTR_BUS/MTR/LRT 全部按旧分片保留）。
- 写盘仍为「暂存目录 → 全量自校验 → 原子替换」；若全部运营商失败则非 0 退出且不触碰 `public/data`。

## 5. 归一化落位（Step 1 / 1.5 已执行）

- 站点 ID：`${operator}:${rawStopId}`（如 `KMB:18492910339410B1`、`CTB:001027`、`GMB:20002597`、`MTR:TSW`、`LRT:920`）。
- 路线 ID：
  - `KMB/LWB`：`${operator}:${routeNumber}:${bound}:${serviceType}`；
  - `CTB`：`CTB:${routeNumber}:${O|I}`；
  - `NLB`：`NLB:${routeNo}:UNKNOWN:${routeId}`（`routeId` 为方向/班次变体）；
  - `MTR_BUS`：`MTR_BUS:${REFERENCE_ID}:${O|I}`；
  - `GMB`：`GMB:${route_id}:${O|I}`；
  - `MTR`：`MTR:${lineCode}:${DOWN|UP}:${directionCode}`（如 `MTR:EAL:DOWN:LMC-DT`）；
  - `LRT`：`LRT:${lineCode}:UNKNOWN:${1|2}`。
- `MTR` 站点 `stationCode` 为 3 字母站码；`LRT` 站点 `stationCode` 为 `Stop Code`；单线站才写 `lineCode`。
- KMB 与 LWB 站点按各自命名空间分别输出（同一物理站会在两个运营商下各有一条），Step 3/4 在附近页按坐标/名称聚类合并（已拍板不在索引层合并）。
- 坐标过滤阈值：`lat ∈ [22.1, 22.6]`、`lng ∈ [113.8, 114.5]`；过滤数量逐运营商写入 manifest note。
- `StaticIndexManifest.operators` 固定覆盖全部 8 个 `OperatorCode`；`builtAt` 为 UTC ISO 8601。
- 静态产物全部为紧凑 JSON（`JSON.stringify` 无缩进）；`search-index.json` 当前 1,756,168 B / gzip 326,555 B（6 个运营商），保持既有 schema 未改动。

## 6. 复现命令

```bash
# 1) 探针（15s 超时 + Origin 头 + OPTIONS 预检），输出 docs/probe-results.json
node scripts/probe-apis.mjs

# 2) 全量构建（GitHub Actions 使用；先写临时目录 → 校验 → 原子替换 public/data）
node scripts/build-transit-index.mjs

# 站点级缓存（默认开启，路径 .cache/transit-stops，TTL 7 天；CI 由 actions/cache 持久化）
TRANSIT_STOPS_CACHE_DIR=.cache/transit-stops TRANSIT_STOPS_CACHE_TTL_DAYS=7 node scripts/build-transit-index.mjs

# 请求级断点缓存（本地调试用，已 gitignore）
TRANSIT_BUILD_CACHE=.cache/transit-index node scripts/build-transit-index.mjs

# 仅构建指定运营商 / 小样本验证逻辑（产物标记 partial）
TRANSIT_OPERATORS=MTR,LRT node scripts/build-transit-index.mjs
TRANSIT_OPERATORS=CTB TRANSIT_MAX_ROUTES=4 node scripts/build-transit-index.mjs
```

工作流：`.github/workflows/daily-data-build.yml`，每日 UTC 21:30（HKT 05:30）定时 + 手动触发；`actions/cache@v4` 恢复/保存 `.cache/transit-stops`；任一步失败即不提交，保留既有 `public/data`。
