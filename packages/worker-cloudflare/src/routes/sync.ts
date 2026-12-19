/**
 * worker-cloudflare/src/routes/sync.ts — 分片同步路由
 *
 * 路由:
 *   POST   /api/sync                     → 上传非角色数据(worldinfo/presets/config/chats)
 *   GET    /api/sync/:userId             → 拉取非角色数据(characters=[],角色走粒度路由)
 *   GET    /api/sync/cards/:uid          → 角色卡 id 列表(KV prefix 枚举)
 *   GET    /api/sync/card/:uid/:cardId   → 取单卡
 *   PUT    /api/sync/card/:uid/:cardId   → upsert 单卡
 *   DELETE /api/sync/card/:uid/:cardId   → 删单卡
 *
 * 分片策略(Phase S3):角色卡 per-card(`sync:<uid>:char:<id>`),避免全库
 * 单值超 KV 25MB;worldinfo/presets/config/chats 各占一个 KV 单值,其中 chats 是前端
 * ChatRecord[](按角色分组、含多会话/分支)整体序列化 —— 不拆成扁平消息行。
 * 增量同步由前端驱动(仅 PUT/DELETE 变更卡),省 KV 1000 写/天额度。
 *
 * 同一用户的数据用统一前缀 sync:${userId}:* 隔离。
 */
import {
  HEADERS,
  SYNC_VERSION,
  decodeBase64,
  ok,
  err,
} from '@minist/shared';
import type { SyncPayload } from '@minist/shared';
import type { Env } from '../env';
import { jsonCors } from '../cors';
import { resolveUid, type UidResolution } from '../access';

/** KV key 前缀。 */
const KV_WORLDINFO = (uid: string) => `sync:${uid}:worldinfo`;
const KV_PRESETS = (uid: string) => `sync:${uid}:presets`;
const KV_CONFIG = (uid: string) => `sync:${uid}:config`;
const KV_META = (uid: string) => `sync:${uid}:meta`;
const KV_CHATS = (uid: string) => `sync:${uid}:chats`;
const KV_CARD = (uid: string, cardId: string) => `sync:${uid}:char:${cardId}`;
const KV_CARD_PREFIX = (uid: string) => `sync:${uid}:char:`;

const PATH_SYNC = '/api/sync';
const PATH_CARDS = '/api/sync/cards/';
const PATH_CARD = '/api/sync/card/';

/** 安全 decode 路径段。 */
function decodeSeg(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** 同步路由分发(角色卡粒度路由优先,避免被 /:userId 吃掉)。 */
export async function handleSync(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  // Access 身份优先:同一 CF 账号在任何设备/浏览器都落到同一分区;
  // 路径里的 uid 只在拿不到 Access 头时(本地 dev / 直连)才生效。
  const auth = resolveUid(request);
  const pick = (fromPath: string): string => (auth.source === 'access' ? (auth.uid ?? '') : fromPath);

  // 角色卡 id 列表
  if (path.startsWith(PATH_CARDS) && method === 'GET') {
    const uid = pick(decodeSeg(path.slice(PATH_CARDS.length)));
    if (!uid) return jsonCors(err('missing uid', 'BAD_REQUEST'), 400);
    return listCards(env, uid);
  }

  // 单卡 CRUD
  if (path.startsWith(PATH_CARD)) {
    const rest = path.slice(PATH_CARD.length);
    const sep = rest.indexOf('/');
    if (sep < 0) return jsonCors(err('missing cardId', 'BAD_REQUEST'), 400);
    const uid = pick(decodeSeg(rest.slice(0, sep)));
    const cardId = decodeSeg(rest.slice(sep + 1));
    if (!uid || !cardId) return jsonCors(err('missing uid/cardId', 'BAD_REQUEST'), 400);
    if (method === 'GET') return getCard(env, uid, cardId);
    if (method === 'PUT') return putCard(request, env, uid, cardId);
    if (method === 'DELETE') return deleteCard(env, uid, cardId);
    return jsonCors(err(`method not allowed: ${method}`, 'METHOD_NOT_ALLOWED'), 405);
  }

  // 非角色数据全量
  if (path === PATH_SYNC && method === 'POST') {
    return uploadSync(request, env, auth);
  }
  if (path.startsWith(PATH_SYNC + '/') && method === 'GET') {
    const uid = pick(decodeSeg(path.slice(PATH_SYNC.length + 1)));
    if (uid) return downloadSync(env, uid);
  }

  return jsonCors(err(`method/path not allowed: ${method} ${path}`, 'METHOD_NOT_ALLOWED'), 405);
}

/** 该分区是否已有同步数据(任一 `sync:<uid>:` 键存在即算)。 */
export async function hasSyncData(env: Env, uid: string): Promise<boolean> {
  const res = await env.SillyKV.list({ prefix: `sync:${uid}:`, limit: 1 });
  return res.keys.length > 0;
}

/** POST /api/sync — 非角色数据(worldinfo/presets/config/chats)。characters 不在此同步。 */
async function uploadSync(
  request: Request,
  env: Env,
  auth: UidResolution,
): Promise<Response> {
  let bodyText = await request.text();
  if (request.headers.get(HEADERS.cryptoData) === 'true') {
    try {
      bodyText = decodeBase64(bodyText);
    } catch {
      return jsonCors(err('invalid base64 body', 'BAD_REQUEST'), 400);
    }
  }
  let payload: SyncPayload;
  try {
    payload = JSON.parse(bodyText) as SyncPayload;
  } catch {
    return jsonCors(err('invalid JSON body', 'BAD_REQUEST'), 400);
  }
  if (!payload.userId && auth.source !== 'access') {
    return jsonCors(err('missing userId in payload', 'BAD_REQUEST'), 400);
  }

  const uid = (auth.source === 'access' ? auth.uid : payload.userId) as string;
  const ts = payload.exportedAt ?? Date.now();

  // KV:worldinfo / presets / config / chats / meta(角色卡不在此,走粒度路由)
  await env.SillyKV.put(KV_WORLDINFO(uid), JSON.stringify(payload.worldinfo ?? []));
  await env.SillyKV.put(KV_PRESETS(uid), JSON.stringify(payload.presets ?? []));
  if (payload.config !== undefined) {
    await env.SillyKV.put(KV_CONFIG(uid), JSON.stringify(payload.config));
  }
  // chats 为前端 ChatRecord[](按角色分组、含多会话/分支),整存整取不拆结构:
  // 拆成扁平行会丢掉 characterId/sessions,恢复端按 keyPath 写入时直接失败并清空本地对话。
  const chats = Array.isArray(payload.chats) ? payload.chats : [];
  await env.SillyKV.put(KV_CHATS(uid), JSON.stringify(chats));
  await env.SillyKV.put(
    KV_META(uid),
    JSON.stringify({ version: payload.version ?? SYNC_VERSION, exportedAt: ts }),
  );

  return jsonCors(
    ok({ synced: true, userId: uid, uidSource: auth.source, chatCount: chats.length, ts }),
    200,
  );
}

/** GET /api/sync/:userId — 非角色数据(characters=[],由前端粒度拉取)。云端全无数据时 404。 */
async function downloadSync(env: Env, userId: string): Promise<Response> {
  const [worldinfoRaw, presetsRaw, configRaw, metaRaw, chatsRaw] = await Promise.all([
    env.SillyKV.get(KV_WORLDINFO(userId)),
    env.SillyKV.get(KV_PRESETS(userId)),
    env.SillyKV.get(KV_CONFIG(userId)),
    env.SillyKV.get(KV_META(userId)),
    env.SillyKV.get(KV_CHATS(userId)),
  ]);

  const parse = (s: string | null, fallback: unknown) => {
    if (s === null) return fallback;
    try {
      return JSON.parse(s);
    } catch {
      return fallback;
    }
  };

  // 该 userId 从未同步过 → 404,前端据此提示「云端无数据」而不是清空本地
  if (
    worldinfoRaw === null &&
    presetsRaw === null &&
    configRaw === null &&
    metaRaw === null &&
    chatsRaw === null
  ) {
    return jsonCors(err(`no sync data for user: ${userId}`, 'NOT_FOUND'), 404);
  }

  const meta = parse(metaRaw, {}) as { version?: number; exportedAt?: number };
  const payload: SyncPayload = {
    version: meta.version ?? SYNC_VERSION,
    exportedAt: meta.exportedAt ?? Date.now(),
    userId,
    characters: [], // 角色卡走粒度路由 GET /api/sync/cards + /card
    // 缺 key 的节返回 undefined(而非 []):恢复端只替换云端确实存在的节
    worldinfo: worldinfoRaw === null ? undefined : (parse(worldinfoRaw, []) as unknown[]),
    chats: chatsRaw === null ? undefined : (parse(chatsRaw, []) as unknown[]),
    presets: presetsRaw === null ? undefined : (parse(presetsRaw, []) as unknown[]),
    config: configRaw !== null ? (parse(configRaw, undefined) as SyncPayload['config']) : undefined,
  };

  return jsonCors(ok(payload), 200);
}

/** GET /api/sync/cards/:uid — 角色卡 id 列表(KV prefix 枚举,自动翻页)。 */
async function listCards(env: Env, uid: string): Promise<Response> {
  const prefix = KV_CARD_PREFIX(uid);
  const ids: string[] = [];
  let cursor: string | undefined;
  do {
    const res = await env.SillyKV.list({ prefix, limit: 1000, cursor });
    for (const k of res.keys) {
      if (k.name.startsWith(prefix)) ids.push(k.name.slice(prefix.length));
    }
    cursor = res.list_complete ? undefined : res.cursor;
  } while (cursor);
  return jsonCors(ok({ ids }), 200);
}

/** GET /api/sync/card/:uid/:cardId — 取单卡(返回原始 JSON 字符串)。 */
async function getCard(env: Env, uid: string, cardId: string): Promise<Response> {
  const raw = await env.SillyKV.get(KV_CARD(uid, cardId));
  if (raw === null) {
    return jsonCors(err(`card not found: ${cardId}`, 'NOT_FOUND'), 404);
  }
  return jsonCors(ok({ id: cardId, data: raw }), 200);
}

/** PUT /api/sync/card/:uid/:cardId — upsert 单卡(body=卡片 JSON 字符串)。 */
async function putCard(request: Request, env: Env, uid: string, cardId: string): Promise<Response> {
  const body = await request.text();
  if (!body) {
    return jsonCors(err('empty body', 'BAD_REQUEST'), 400);
  }
  await env.SillyKV.put(KV_CARD(uid, cardId), body);
  return jsonCors(ok({ id: cardId }), 200);
}

/** DELETE /api/sync/card/:uid/:cardId — 删单卡。 */
async function deleteCard(env: Env, uid: string, cardId: string): Promise<Response> {
  await env.SillyKV.delete(KV_CARD(uid, cardId));
  return jsonCors(ok({ id: cardId, deleted: true }), 200);
}
