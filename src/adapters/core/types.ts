/** 适配器拉取函数的公共选项 */
export interface AdapterFetchOptions {
  /** 注入当前时间（毫秒），用于单测与统一时钟；缺省使用 Date.now() */
  nowMs?: number;
}
