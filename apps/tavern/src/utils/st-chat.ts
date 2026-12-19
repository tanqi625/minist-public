/**
 * ST 聊天记录互通 — 导入支持 SillyTavern `.jsonl`(默认导出/磁盘格式)与常见 `.json` 导出;导出统一走 `.jsonl`。
 *
 * ST jsonl 结构:
 *   第 1 行: { chat_metadata, user_name, character_name }
 *   之后每行: { name, is_user, is_system, send_date, mes, extra, swipe_id, swipes, swipe_info, variables }
 * 映射到本站消息: is_system→system、is_user→user、其余→assistant;mes→content;
 *   swipes/swipe_id→swipes/swipeId(内容镜像当前 swipe);send_date→timestamp(ms)。
 * 另兼容本站导出({name, messages:[{role,content}]})与 Agnai 式({messages:[{msg,userId}]})。
 * 不做: chat_metadata.variables(MVU)、extra.reasoning/token_count、swipe_info、助手 UI 状态。
 *
 * 反方向(toStJsonl)是本站聊天文件的**唯一**导出格式,依据 SillyTavern 1.12.13 源码核对:
 *  - src/endpoints/chats.js 的 .json 分支会把 {messages:[…]} 交给 importAgnaiChat,而它读
 *    message.msg/userId,与本站的 {role,content} 不匹配 → 气泡全空。jsonl 分支只校验首行有
 *    user_name/name,其余原样落盘,所以消息行必须已是 ST 的运行态形状。
 *  - public/scripts/utils.js timestampToMoment → parseTimestamp 把纯数字当 ms,故 send_date 用
 *    ms 数字最稳;create_date 用 ST 自己的 humanized 串。
 *  - swipes[]/swipe_id/swipe_info[] 三者平行,mes 镜像 swipes[swipe_id]。
 */
import type { MessageMeta, SwipeMessage } from '../store/chat';
import { normalizeUserName } from './macros';

export interface ParsedChat {
  name?: string;
  variables?: Record<string, string>;
  messages: SwipeMessage[];
}

const ROLES = new Set(['system', 'user', 'assistant']);

function nextId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** 时间戳 → ms(ST send_date 为 ISO 字符串;数字小于 1e11 视为秒)。 */
function toMs(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v < 1e11 ? v * 1000 : v;
  if (typeof v === 'string') {
    const n = Date.parse(v);
    if (Number.isFinite(n)) return n;
    const num = Number(v);
    if (Number.isFinite(num)) return num < 1e11 ? num * 1000 : num;
  }
  return undefined;
}

/** 单条原始记录 → 本站 SwipeMessage;无法识别时返回 null。 */
function mapMessage(raw: unknown, userNames: Set<string>): SwipeMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;

  const content0 = typeof m.mes === 'string' ? m.mes : typeof m.content === 'string' ? m.content : typeof m.msg === 'string' ? m.msg : null;
  if (content0 === null) return null;

  let role: SwipeMessage['role'] = 'assistant';
  if (m.is_system === true) role = 'system';
  else if (m.is_user === true) role = 'user';
  else if (typeof m.role === 'string' && ROLES.has(m.role)) role = m.role as SwipeMessage['role'];
  else if (typeof m.userId === 'string') {
    // Agnai 式:{msg, userId}
    const uid = m.userId.toLowerCase();
    if (uid.includes('sys')) role = 'system';
    else if (userNames.has(uid)) role = 'user';
  }

  const rawSwipes = Array.isArray(m.swipes) ? m.swipes.filter((s): s is string => typeof s === 'string') : [];
  const message: SwipeMessage = {
    id: nextId(),
    role,
    content: content0,
    timestamp: toMs(m.send_date ?? m.timestamp) ?? Date.now(),
  };
  if (typeof m.name === 'string' && m.name.trim()) message.name = m.name.trim();
  if (rawSwipes.length) {
    const idx = typeof m.swipe_id === 'number' && Number.isFinite(m.swipe_id) ? Math.trunc(m.swipe_id) : (typeof m.swipeId === 'number' ? Math.trunc(m.swipeId) : 0);
    const swipeId = Math.min(Math.max(idx, 0), rawSwipes.length - 1);
    message.swipes = rawSwipes;
    message.swipeId = swipeId;
    message.content = rawSwipes[swipeId];
  }
  return message;
}

/** 判断一行是否为 ST header(只有元信息、没有消息字段)。 */
function isHeader(o: Record<string, unknown>): boolean {
  return (
    o.mes === undefined &&
    o.content === undefined &&
    o.msg === undefined &&
    (o.chat_metadata !== undefined || o.user_name !== undefined || o.character_name !== undefined)
  );
}

/**
 * 解析聊天文件文本(自动识别 ST jsonl / 本站 JSON / 常见 messages 数组)。
 * @param fallbackName 文件名(去扩展名),作为会话名兜底。
 */
export function parseChatFile(text: string, fallbackName?: string): ParsedChat | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const userNames = new Set<string>();
  const raw: unknown[] = [];
  let variables: Record<string, string> | undefined;
  function readVariables(record: Record<string, unknown>) {
    const meta = record.chat_metadata as Record<string, unknown> | undefined;
    const values = meta?.variables ?? record.variables;
    if (!values || typeof values !== 'object' || Array.isArray(values)) return;
    variables = Object.fromEntries(Object.entries(values)
      .filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v))
      .map(([k, v]) => [k, String(v)]));
  }

  // ── 1) 整体是单个 JSON:本站导出 / {messages:[…]} / 消息数组 ──
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let obj: unknown = null;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      obj = null;
    }
    if (obj !== null) {
      if (Array.isArray(obj)) {
        raw.push(...obj);
      } else if (obj && typeof obj === 'object') {
        const o = obj as Record<string, unknown>;
        readVariables(o);
        for (const k of ['user_name', 'userName']) {
          if (typeof o[k] === 'string') userNames.add((o[k] as string).toLowerCase());
        }
        if (Array.isArray(o.messages)) raw.push(...o.messages);
        else raw.push(o);
      }
    }
  }

  // ── 2) JSONL:逐行解析(第 1 行可能是 header) ──
  if (!raw.length) {
    const lines = trimmed.split(/\r?\n/).filter((l) => l.trim());
    for (const line of lines) {
      let o: unknown;
      try {
        o = JSON.parse(line);
      } catch {
        return null; // 有非法行 → 不是可识别的聊天文件
      }
      if (!o || typeof o !== 'object') continue;
      const rec = o as Record<string, unknown>;
      if (typeof rec.user_name === 'string') userNames.add(rec.user_name.toLowerCase());
      if (isHeader(rec)) { readVariables(rec); continue; }
      raw.push(rec);
    }
  }

  const messages = raw
    .map((r) => mapMessage(r, userNames))
    .filter((m): m is SwipeMessage => m !== null && (m.content.trim().length > 0 || !!m.swipes?.length));
  if (!messages.length) return null;
  return { variables, name: fallbackName?.trim() || undefined, messages };
}

// ── 导出:本站会话 → ST .jsonl ──────────────────────────────────────────────

/** ST src/util.js humanizedISO8601DateTime 的同款输出(仅用于 create_date 展示)。 */
function humanized(ms: number): string {
  const d = new Date(ms);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()} @${p(d.getHours())}h ${p(d.getMinutes())}m ${p(d.getSeconds())}s ${p(d.getMilliseconds(), 3)}ms`;
}

/** 文件名安全化(ST 用同名建会话目录)。 */
export function safeFileName(s: string): string {
  return (s || 'chat').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'chat';
}

/** 生成统计 → ST 的 extra(ST 实际读 model/token_count,其余收在 minist 下备查)。 */
function toExtra(meta?: MessageMeta): Record<string, unknown> {
  if (!meta) return {};
  const extra: Record<string, unknown> = {};
  if (typeof meta.tokens === 'number') extra.token_count = meta.tokens;
  if (meta.model) extra.model = meta.model;
  const rest: Record<string, unknown> = {};
  if (meta.reasoning != null) rest.reasoning = meta.reasoning;
  if (meta.ms != null) rest.ms = meta.ms;
  if (meta.finish != null) rest.finish = meta.finish;
  if (meta.estimated != null) rest.estimated = meta.estimated;
  if (Object.keys(rest).length) extra.minist = rest;
  return extra;
}

export interface StExportInput {
  variables?: Record<string, string>;
  messages: SwipeMessage[];
}

/**
 * 会话 → 可直接被酒馆 Import chat 认得的 jsonl 文本(每行一条 JSON,末尾换行)。
 * 消息自带 name(多角色组队)优先,否则按角色/用户名回落,与气泡显示一致。
 */
export function toStJsonl(
  session: StExportInput,
  names: { charName?: string; userName?: string },
): string {
  const userName = normalizeUserName(names.userName);
  const charName = names.charName?.trim() || 'Character';
  const messages = session.messages;

  const lines = [
    JSON.stringify({
      user_name: userName,
      character_name: charName,
      create_date: humanized(messages[0]?.timestamp || Date.now()),
      chat_metadata: session.variables && Object.keys(session.variables).length
        ? { variables: session.variables }
        : {},
    }),
  ];

  let clock = 0;
  for (const m of messages) {
    const role = m.role === 'user' ? 'user' : m.role === 'system' ? 'system' : 'assistant';
    // 时间戳缺失或乱序时按上一条 +1s 兜底,保证 ST 里的楼层顺序与气泡时间正常
    let send = typeof m.timestamp === 'number' && Number.isFinite(m.timestamp) ? m.timestamp : 0;
    if (send <= clock) send = clock ? clock + 1000 : Date.now();
    clock = send;

    const swipes = (m.swipes ?? []).filter((s): s is string => typeof s === 'string');
    let swipeId = Number.isFinite(m.swipeId) ? Math.trunc(m.swipeId as number) : 0;
    swipeId = Math.min(Math.max(swipeId, 0), Math.max(swipes.length - 1, 0));
    const mes = swipes.length ? (swipes[swipeId] ?? m.content ?? '') : (m.content ?? '');
    if (!String(mes).trim() && !swipes.some((s) => s.trim())) continue;

    const metas = m.metas ?? [];
    const msg: Record<string, unknown> = {
      name: m.name?.trim() || (role === 'user' ? userName : charName),
      is_user: role === 'user',
      is_system: role === 'system',
      send_date: send,
      mes,
      extra: toExtra(metas[swipeId]),
      variables: {},
    };
    if (swipes.length) {
      msg.swipes = swipes;
      msg.swipe_id = swipeId;
      // swipe_info 与 swipes 平行:时间取消息时间,extra 取该楼层对应槽位的生成统计
      msg.swipe_info = swipes.map((_, i) => ({
        send_date: send,
        gen_started: metas[i]?.ms ? send - metas[i].ms : undefined,
        gen_finished: send,
        extra: toExtra(metas[i]),
      }));
    }
    lines.push(JSON.stringify(msg));
  }
  return lines.join('\n') + '\n';
}
