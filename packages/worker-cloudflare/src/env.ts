export interface Env {
  ACCESS_READY?: string;
  // ─── 绑定资源 ───────────────────────────────────────────────────
  /** KV:角色卡/世界书/预设索引等读多写少数据(写入仅 1000/天)。 */
  SillyKV: KVNamespace;
  /** D1:聊天历史等频繁追加数据(10 万写/天)。 */
  SillyDB: D1Database;
  /** R2:人物卡 PNG 图片(无出流量费)。 */
  SillyR2: R2Bucket;
  /** 静态资产:酒馆前端 SPA(与 API 同源,Access 一并保护)。 */
  ASSETS: Fetcher;

  // ─── Secrets(均为可选,未配置时对应功能返回清晰错误) ───────────
  /** 默认 LLM 上游地址(completions 中转)。 */
  DEFAULT_LLM_URL?: string;
}
