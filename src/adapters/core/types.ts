/** 适配器拉取函数的公共选项 */
export interface AdapterFetchOptions {
  /** 注入当前时间（毫秒），用于单测与统一时钟；缺省使用 Date.now() */
  nowMs?: number;
  /** true 时跳过已完成缓存（仍复用进行中的同一请求） */
  bypassCache?: boolean;
  /** 可选：取消排队与在途请求 */
  signal?: AbortSignal;
}
