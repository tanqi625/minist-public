/**
 * 后端适配层契约。
 *
 * 把 local / cloudflare / tencent / direct 四种后端模式抽象为统一接口,
 * 上层组件只依赖 BackendAdapter,不感知具体后端。
 *
 * chat() 返回一个支持中断的流式句柄:stream 是 async generator,abort 可中断。
 */
import type { AssetRef, ChatMessage, MeInfo, SyncPayload, TavernConfig } from '@minist/shared';
import type { CharacterCard } from '@minist/core';

/** chat() 调用选项。 */
export interface ChatOptions {
  replyTool?: ReturnType<typeof import('../utils/meow').replyTool>;
  /** 采样温度(覆盖 config)。 */
  temperature?: number;
  /** 最大 token(覆盖 config)。 */
  top_p?: number;
  frequency_penalty?: number;
  presence_penalty?: number;
  maxTokens?: number;
  /** 是否流式(默认 true)。 */
  stream?: boolean;
}

/** 一次流式生成的元信息(上游给了多少算多少)。 */
export interface StreamMeta {
  /** 上游 finish_reason;null = 流结束都没有结束帧(被掐断)。 */
  finishReason: string | null;
  /** 上游报告的输出 token 数;多数中转站不返回,为 null。 */
  completionTokens: number | null;
  /** 思考 token(Gemini thinking / reasoning),不计入可见输出。 */
  reasoningTokens: number | null;
  /** 是否收到 [DONE]。 */
  sawDone: boolean;
}

/** 流式 chat 句柄。 */
export interface ChatStreamHandle {
  /** AsyncGenerator,逐 token yield;迭代结束表示流式完成。 */
  stream: AsyncGenerator<string, void, unknown>;
  /** 中断生成(用户点"停止")。 */
  abort: () => void;
  /** 当前是否已中断。 */
  aborted: () => boolean;
  /** 读取本次生成的上游元信息(流结束后才有完整值)。 */
  meta: () => StreamMeta;
}

/** uploadAsset 调用选项。 */
export interface AssetUploadOpts {
  /** 内容寻址 sha256(已由调用方算好)。 */
  sha256: string;
  /** 扩展名(无点),如 `png`。 */
  ext: string;
  /** MIME(默认按 ext 推断)。 */
  contentType?: string;
  /** 上传进度回调(Phase S5,大文件用)。 */
  onProgress?: (loaded: number, total: number) => void;
}

/** 统一后端适配器。 */
export interface BackendAdapter {
  /** 适配器名(展示用)。 */
  readonly name: string;
  /** 后端模式。 */
  readonly backend: TavernConfig['backend'];
  /** 该后端是否有对象存储(local/direct 无,cloudflare/tencent 有)。 */
  readonly hasObjectStorage: boolean;

  /** 健康检查(后端可达返回 true)。 */
  health(): Promise<boolean>;

  /**
   * 发起流式聊天。
   * @param messages OpenAI 兼容消息数组
   * @param opts 选项
   * @returns 流式句柄(可中断)
   */
  chat(messages: ChatMessage[], opts?: ChatOptions): Promise<ChatStreamHandle>;

  /** 保存人物卡到云端(后端为 local/direct 时为 no-op)。 */
  saveCard(card: CharacterCard): Promise<void>;

  /**
   * 上传二进制资源(头像/图片)到对象存储,内容寻址,返回引用。
   * 仅 cloudflare/tencent 实现;local/direct 无对象存储,调用方应先查 hasObjectStorage。
   */
  uploadAsset(bytes: Uint8Array, opts: AssetUploadOpts): Promise<AssetRef>;

  /** 下载二进制资源为 Blob(可选下载进度回调,Phase S5)。 */
  downloadAsset(ref: AssetRef, onProgress?: (loaded: number, total: number) => void): Promise<Blob>;

  /** 列出云端角色卡 id(Phase S3 粒度同步)。 */
  listCards(): Promise<string[]>;
  /** 取单卡(原始 JSON 字符串;不存在返回 null)。 */
  getCard(id: string): Promise<string | null>;
  /** upsert 单卡(body=卡片 JSON 字符串)。 */
  putCard(id: string, json: string): Promise<void>;
  /** 删单卡(不存在视为成功)。 */
  deleteCard(id: string): Promise<void>;

  /** 上传全量同步负载到云端。 */
  sync(payload: SyncPayload): Promise<void>;

  /** 从云端拉取全量同步负载(若无数据返回 null)。 */
  pull(): Promise<SyncPayload | null>;

  /** 当前请求在云端对应的身份/分区(不支持的后端可省略)。 */
  me?(): Promise<MeInfo | null>;
}

/** 所有适配器共享的构造入参:配置引用。 */
export interface AdapterArgs {
  config: TavernConfig;
}
