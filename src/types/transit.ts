/**
 * 香港全港公共交通统一领域模型（Step 0 契约）
 *
 * 硬性约定：
 * - 本文件是整个项目的唯一领域类型来源，Step 1–5 的适配器、索引、页面与 Store 均从此处引用。
 * - 禁止出现 `any`；所有实时数据必须能追溯到 `DataClass` 与采集时间戳（`fetchedAt` / `builtAt`）。
 * - 所有 ID 均为“运营商前缀 + 原始 ID”的全局唯一标识，避免 7 大运营商之间站码/路线号碰撞。
 * - 不包含任何地图、换乘、路径规划或导航相关字段（见 docs/PROJECT_SCOPE.md）。
 */

/* -------------------------------------------------------------------------- */
/* 语言与本地化文本                                                            */
/* -------------------------------------------------------------------------- */

/** 界面语言：zh-HK 为默认语言 */
export type Locale = 'zh-HK' | 'zh-CN' | 'en';

/**
 * 三语文本。
 * 官方数据源只提供繁体/英文时，简体字段由构建期或适配层做繁简转换得到，
 * 不允许为缺失字段编造内容（缺失时回退为原文）。
 */
export interface LocalizedText {
  /** 繁体中文（香港） */
  zhHant: string;
  /** 简体中文 */
  zhHans: string;
  /** 英文 */
  en: string;
}

/* -------------------------------------------------------------------------- */
/* 运营商、交通模式、方向                                                      */
/* -------------------------------------------------------------------------- */

/** 8 个运营商编码（KMB 与 LWB 共用九巴开放数据平台，但编码保持独立） */
export const OPERATOR_CODES = [
  'KMB',
  'LWB',
  'CTB',
  'NLB',
  'MTR_BUS',
  'GMB',
  'MTR',
  'LRT',
] as const;

/** 运营商编码 */
export type OperatorCode = (typeof OPERATOR_CODES)[number];

/** 交通模式 */
export type TransportMode = 'bus' | 'minibus' | 'mtr' | 'lrt';

/**
 * 路线方向。
 * - O / I：去程 / 回程（巴士、小巴常用）
 * - CIRCULAR：循环线
 * - UP / DOWN：上行 / 下行（港铁、轻铁常用）
 * - UNKNOWN：运营商未提供或无法判定，禁止臆测
 */
export type RouteBound = 'O' | 'I' | 'CIRCULAR' | 'UP' | 'DOWN' | 'UNKNOWN';

/* -------------------------------------------------------------------------- */
/* 数据来源类别                                                                */
/* -------------------------------------------------------------------------- */

/**
 * 数据来源类别（强制字段）：
 * - A_REALTIME：来自运营商官方实时接口（可能随时间变化，UI 需按 fetchedAt 判断是否过期）
 * - B_STATIC：来自 Step 1 预构建的静态索引（路线、站序、坐标、名称等）
 */
export type DataClass = 'A_REALTIME' | 'B_STATIC';

/* -------------------------------------------------------------------------- */
/* 静态索引实体                                                                */
/* -------------------------------------------------------------------------- */

/**
 * 标准化站点。
 * `id` 全局唯一，格式固定为 `${operator}:${rawStopId}`，
 * 例如 KMB 原始站码为 `123456` 时，id 为 `KMB:123456`。
 */
export interface NormalizedStop {
  /** 全局唯一 ID：`${operator}:${rawStopId}` */
  id: string;
  operator: OperatorCode;
  mode: TransportMode;
  /** 运营商原始站点 ID/站码（不做任何改写） */
  rawStopId: string;
  name: LocalizedText;
  /** WGS84 纬度；无坐标时不得编造，索引构建阶段需记录缺失 */
  lat: number;
  /** WGS84 经度 */
  lng: number;
  /** 港铁/轻铁站码等可选标识（如 MTR 站码） */
  stationCode?: string;
  /** 港铁线路码（如 TWL、EAL）；巴士/小巴无此字段 */
  lineCode?: string;
}

/**
 * 标准化路线（含方向与服务类型）。
 * `id` 必须能区分同路线号的不同方向 / 服务类型，保证全局唯一。
 * 静态路线永远标记为 `B_STATIC`。
 */
export interface NormalizedRoute {
  /** 全局唯一路线 ID（建议结构：`${operator}:${routeNumber}:${bound}:${serviceType ?? 'default'}`） */
  id: string;
  operator: OperatorCode;
  mode: TransportMode;
  /** 路线编号（保持官方展示原样，如 1A、A11、N216） */
  routeNumber: string;
  bound: RouteBound;
  /** 服务类型（如九巴 serviceType；无则为 undefined） */
  serviceType?: string;
  /** 起点（按该 bound 的实际行车方向） */
  origin: LocalizedText;
  /** 终点（按该 bound 的实际行车方向） */
  dest: LocalizedText;
  /** 按行车顺序排列的 NormalizedStop.id 列表 */
  stopIds: string[];
  dataClass: 'B_STATIC';
}

/* -------------------------------------------------------------------------- */
/* 实时 ETA                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 一次 ETA 请求的归一化状态机：
 * - ok：成功且至少有一条预测
 * - empty：成功请求但没有班次
 * - ended：当日服务已结束
 * - error：上游返回错误或响应无法解析
 * - stale：仅能返回缓存/过期数据
 * - cors_blocked：浏览器被 CORS 拦截
 * - timeout：请求超时
 */
export type EtaStatus = 'ok' | 'empty' | 'ended' | 'error' | 'stale' | 'cors_blocked' | 'timeout';

/**
 * 单条到站预测。
 * `etaTimestamp` 与 `minutesLeft` 允许为 null（官方未给出或已过期），
 * 禁止用 0 或当前时间填充未知值。
 */
export interface EtaPrediction {
  /** 到站次序（由官方 seq 字段归一化，通常从 1 开始） */
  seq: number;
  /** 预计到站时间（ISO 8601 字符串）；未知为 null */
  etaTimestamp: string | null;
  /** 距到站剩余分钟数；未知为 null */
  minutesLeft: number | null;
  /** true = 官方仅提供计划班次（非实时车辆位置推算） */
  isScheduled: boolean;
  /** true = 官方标记该班次已开出（如 NLB `departed`），不参与实时到站预测时可忽略 */
  isDeparted?: boolean;
  /** 月台/上车位置（港铁、轻铁、部分巴士总站） */
  platform?: string;
  /** 方向描述（如“往中环”“UP”“TWL 往中環”“751 往天逸”），按官方原文归一化 */
  direction?: string;
  /**
   * 路线/线路编号（Step 2 增补可选字段）：如 KMB 1、CTB 1、LRT 751、MTR TWL。
   * 用于 LRT 一次返回多线列车时区分路线；旧数据不填不影响兼容。
   */
  routeNumber?: string;
  /**
   * 目的地三语文本（Step 2 增补可选字段）：来自官方 dest_tc / dest_sc / dest_en。
   * 无三语字段的运营商（如 MTR 仅 dest 代码）不填。
   */
  destination?: LocalizedText;
  /** 运营商备注（如“尾班车已开”），无则为 undefined */
  remark?: LocalizedText;
  dataClass: DataClass;
}

/**
 * 单个「运营商 × 站点（× 路线）」实时查询的归一化结果。
 * 所有适配器必须返回本结构，不得把原始响应直接抛给 UI。
 */
export interface EtaFetchResult {
  status: EtaStatus;
  items: EtaPrediction[];
  /** 采集时间戳（Unix 毫秒）。UI 依据此字段展示“数据过期/暂时无法取得实时到站资料” */
  fetchedAt: number;
  /** 官方接口标识或 URL 域名（如 `data.etabus.gov.hk`），用于溯源与调试 */
  source: string;
  /** 仅 status 为 error / cors_blocked / timeout 等异常时提供 */
  errorMessage?: string;
}

/* -------------------------------------------------------------------------- */
/* 收藏                                                                        */
/* -------------------------------------------------------------------------- */

/** 收藏共同字段 */
export interface FavoriteItemBase {
  /** 收藏项唯一 ID（由 route_stop / stop 组合键生成） */
  id: string;
  /** 创建时间（Unix 毫秒） */
  createdAt: number;
  /** 用户自定义简短备注，如“上班” */
  label?: string;
}

/** 收藏粒度一：路线 + 站点（用于直接看到站） */
export interface FavoriteRouteStop extends FavoriteItemBase {
  kind: 'route_stop';
  operator: OperatorCode;
  mode: TransportMode;
  routeId: string;
  routeNumber: string;
  stopId: string;
  serviceType?: string;
  bound: RouteBound;
  dest: LocalizedText;
  stopName: LocalizedText;
}

/** 收藏粒度二：仅站点（用于查看该站所有路线到站） */
export interface FavoriteStop extends FavoriteItemBase {
  kind: 'stop';
  operator: OperatorCode;
  mode: TransportMode;
  stopId: string;
  stopName: LocalizedText;
}

/** 收藏项联合类型，使用 kind 判别 */
export type FavoriteItem = FavoriteRouteStop | FavoriteStop;

/* -------------------------------------------------------------------------- */
/* 静态索引清单                                                                */
/* -------------------------------------------------------------------------- */

/** 单个运营商索引的构建状态 */
export type OperatorIndexStatus = 'ok' | 'partial' | 'skipped';

/** 运营商索引摘要 */
export interface OperatorIndexSummary {
  routes: number;
  stops: number;
  status: OperatorIndexStatus;
  note?: string;
}

/** 索引文件条目（name 为 public/data/ 下的相对文件名） */
export interface StaticIndexFileEntry {
  name: string;
  bytes: number;
}

/**
 * `public/data/manifest.json` 的结构。
 * 客户端启动时先读取本清单，再按需懒加载各运营商分片。
 */
export interface StaticIndexManifest {
  schemaVersion: number;
  /** 构建时间（ISO 8601） */
  builtAt: string;
  /** 必须覆盖全部 8 个 OperatorCode，缺失的运营商显式标记 skipped 并写明 note */
  operators: Record<OperatorCode, OperatorIndexSummary>;
  files: StaticIndexFileEntry[];
}
