/**
 * @minist/shared — 跨端共享类型契约
 *
 * 这些类型是 minist 全栈(前端酒馆 / CF Worker / 腾讯云 SCF / 部署平台)的"普通话"。
 * 修改此处 = 修改全栈契约,务必同步各端。
 */

/** 后端运行模式。决定前端适配层走哪条数据通路。 */
export type BackendType = 'local' | 'cloudflare' | 'tencent' | 'direct';
export type CloudBackend = Extract<BackendType, 'cloudflare' | 'tencent'>;

/** OpenAI 兼容的对话角色。 */
export type ChatRole = 'system' | 'user' | 'assistant';

/** 单条对话消息(OpenAI 兼容格式)。 */
export interface ChatMessage {
  role: ChatRole;
  content: string;
  /** 前端列表稳定 key / 去重用(生成于前端,后端透传忽略)。 */
  id?: string;
  /** 角色名(多角色组队时用)。 */
  name?: string;
  /** 前端展示用的时间戳(ms)。 */
  timestamp?: number;
}

/**
 * 二进制资源(角色卡头像/图片等)的对象存储引用。
 *
 * 大资源不内嵌 base64 进卡片 JSON(会撑爆 KV 25MB / IndexedDB 配额),
 * 而是上传到对象存储(R2/COS),卡里只存本引用。
 * sha256 内容寻址:跨卡/跨用户同图只存一份,天然去重。
 */
export interface AssetRef {
  /** 可直接 GET 的 URI(`<apiBaseUrl>/api/r2/cards/<sha256>.<ext>`)。 */
  uri: string;
  /** 内容寻址 sha256(对象 key 的一部分,去重/缓存键)。 */
  sha256: string;
  /** 字节大小。 */
  size: number;
  /** 扩展名(无点),如 `png`。 */
  ext: string;
}

/** 酒馆核心配置。前端设置面板编辑,持久化在 IndexedDB。 */
/** 供应商配置档案:独立地址/Key/默认模型,设置内手动切换。 */
export interface ProviderProfile {
  id: string;
  name: string;
  /** OpenAI 兼容 base(裸域名/带版本段/完整 endpoint 均可,发送前规范化)。 */
  baseUrl: string;
  apiKey: string;
  defaultModel: string;
}

/**
 * 外观主题(ST 主题 JSON 的派生子集,只取影响本前端渲染的字段)。
 * 颜色均为 CSS 颜色字符串(rgba()/#hex)。
 */
export interface ThemeProfile {
  /** 主题名(唯一,内置两个 + 用户导入)。 */
  name: string;
  /** 是否内置(内置不可删除)。 */
  builtin?: boolean;
  /** 主体文字色(main_text_color)。 */
  mainText: string;
  /** 次要/斜体文字色(italics_text_color)。 */
  mutedText: string;
  /** 弱化文字色(quote_text_color)。 */
  faintText: string;
  /** 强调色(underline_text_color),映射为按钮/高亮主色。 */
  accent: string;
  /** 页面底色(chat_tint_color)。 */
  chatTint: string;
  /** 面板/侧栏底色(blur_tint_color)。 */
  panelTint: string;
  /** 用户气泡底色(user_mes_blur_tint_color)。 */
  userBubble: string;
  /** 角色气泡底色(bot_mes_blur_tint_color)。 */
  botBubble: string;
  /** 边框色(border_color)。 */
  border: string;
  /** 阴影色(shadow_color)。 */
  shadow: string;
  /** 阴影宽度(shadow_width,px)。 */
  shadowWidth: number;
  /** 毛玻璃强度(blur_strength,px)。 */
  blurStrength: number;
  /** 气泡宽度占聊天区比例(ST chat_width,%)。 */
  chatWidth?: number;
  /** 额外/覆盖的 CSS 变量(如 --c-radius、--c-font、--c-bg-1)。 */
  extras?: Record<string, string>;
}

export interface TavernConfig {
  /** 后端模式。 */
  backend: BackendType;
  /** 旧配置兼容字段；聊天和云同步分别使用下列地址。 */
  apiBaseUrl: string;
  /** LLM 中转地址，每种中转保留各自的地址。 */
  relayUrls?: Partial<Record<CloudBackend, string>>;
  /** 云同步与对象存储，不依赖 LLM 请求方式。 */
  cloudBackend?: CloudBackend | 'off';
  cloudUrls?: Partial<Record<CloudBackend, string>>;
  /** LLM API Key(仅存本地,通过 Authorization 头透传给后端中转)。 */
  apiKey: string;
  /** 模型名,如 deepseek-chat、gpt-4o-mini、hunyuan-pro。 */
  model: string;
  /** 供应商档案列表;apiKey/model 运行时跟随当前激活档案。 */
  providers?: ProviderProfile[];
  /** 当前激活供应商 id。 */
  activeProviderId?: string;
  /** 当前激活的 ST 导入预设 id(预设 store 记录 name)。 */
  activePresetId?: string;
  /** 当前激活主题名;空/未设为默认暗色。 */
  activeThemeId?: string;
  /** 是否启用 Base64 混淆(X-Crypto-Data 协议)。 */
  crypto: boolean;
  /** 用户/设备标识,用作云端同步分区键。 */
  userId: string;
  temperature?: number;
  maxTokens?: number;
  /** 模型上下文窗口(token),用于历史裁剪预算,避免长对话超限报错。默认见 config store。 */
  contextWindow?: number;
  /** 流式输出开关。 */
  stream?: boolean;
  /** 聊天气泡字号(px),用户可调;默认 16。 */
  chatFontSize?: number;
  /** 聊天区宽度(占视口 %,ST chat_width 语义):居中窄栏,桌面最大 1080px;默认 100。 */
  chatAreaWidth?: number;
  /** 气泡最大宽度(占聊天区 %),默认 100(填满外壳,ST 式)。 */
  chatBubbleWidth?: number;
  /** 正文 Markdown 段落渲染(ST 式:空行分段/--- 分隔线/行内强调),默认开。 */
  markdownRender?: boolean;
  /** 用户名:替换卡内文本与开场白里的 {{user}} 宏(ST 的 persona 名)。留空按 User 处理。 */
  userName?: string;
}

/** 云端同步负载:把本地 IndexedDB 全量打包上传到 KV/D1/COS。 */
export interface SyncPayload {
  /** 负载结构版本,便于后续迁移。 */
  version: number;
  /** 导出时间戳(ms)。 */
  exportedAt: number;
  userId: string;
  characters: unknown[];
  /** 以下为「节」:字段缺省(undefined)表示云端没有这一节,恢复时不得清空本地对应 store。 */
  chats?: unknown[];
  worldinfo?: unknown[];
  presets?: unknown[];
  config?: Partial<TavernConfig>;
}

/** GET /api/me 回显:当前请求对应的云端身份与同步分区。 */
export interface MeInfo {
  /** 云端实际使用的分区 uid;拿不到身份时为 null。 */
  uid: string | null;
  /** uid 来源:access = Cloudflare Access 身份,client = 前端传的 userId。 */
  source: 'access' | 'client';
  /** 脱敏后的 Access 邮箱,仅用于确认「是不是我这个账号」。 */
  email: string | null;
  /** 该分区下是否已有同步数据。 */
  hasData: boolean;
}

/** 统一 API 成功信封。 */
export interface ApiSuccess<T = unknown> {
  success: true;
  data?: T;
}

/** 统一 API 错误信封。 */
export interface ApiError {
  success: false;
  error: string;
  code?: string;
}

export type ApiEnvelope<T = unknown> = ApiSuccess<T> | ApiError;

/** LLM 流式 chunk(OpenAI 兼容 SSE data 行解析后)。 */
export interface ChatCompletionChunk {
  delta?: { content?: string; role?: ChatRole };
  finish_reason?: string | null;
  /** OpenAI 标准格式:content 在 choices[0].delta 里;顶层 delta 仅部分后端使用。 */
  choices?: Array<{
    delta?: { content?: string; role?: ChatRole;
      tool_calls?: Array<{ index?: number; function?: { name?: string; arguments?: string } }>;
    };
    finish_reason?: string | null;
  }>;
  /** 结束帧携带的用量统计(部分中转站不返回)。 */
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    completion_tokens_details?: { reasoning_tokens?: number };
  };
}

/** 一键配置授权方式(腾讯云)。 */
export type GrantMode = 'cam' | 'token';

/** 部署平台向用户呈现的平台选项。 */
export type DeployTarget = 'cloudflare' | 'tencent';
