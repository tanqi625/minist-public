/**
 * worker-cloudflare/src/index.ts — Worker 主入口
 *
 * 职责:
 *   1. OPTIONS 预检 → CORS 204。
 *   2. 按 method + pathname 分发到各路由 handler。
 *   3. 全局 try/catch → 返回统一错误信封(注入 CORS)。
 *   4. 未匹配 → 404。
 *
 * 路由清单(与 @minist/shared ROUTES 常量一致):
 *   GET    /api/health               → health
 *   GET    /api/me                   → 当前 Access 身份与同步分区
 *   GET|POST /api/storage/:key       → KV 存储
 *   GET|POST /api/chat/:userId       → D1 聊天
 *   GET|PUT|DELETE /api/r2/:key      → R2 图片
 *   GET|POST /api/sync[/:userId]     → 全量同步
 *   POST   /v1/chat/completions      → LLM 流式中转
 */
import { ROUTES, err } from '@minist/shared';
import type { Env } from './env';
import { handleCors, jsonCors } from './cors';
import { handleHealth } from './health';
import { handleStorage } from './routes/storage';
import { handleChat } from './routes/chat';
import { handleR2 } from './routes/r2';
import { handleSync } from './routes/sync';
import { handleMe } from './routes/me';
import { handleCompletions } from './routes/completions';
import { accessEmail } from "./access";

export default {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    // ─── 1. CORS 预检 ──────────────────────────────────────────────
    const corsRes = handleCors(request);
    if (corsRes) return corsRes;

    let response: Response;
    try {
      response = await route(request, env);
    } catch (e) {
      // 全局兜底:任何未捕获异常转统一错误信封。
      response = jsonCors(
        err(`internal error: ${(e as Error).message}`, 'INTERNAL'),
        500,
      );
    }
    return response;
  },
};

/** 路由分发。 */
async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  // ─── 健康检查 ────────────────────────────────────────────────────
  if (path === ROUTES.health && method === 'GET') {
    return handleHealth();
  }

  // 先在整个域名启用 Cloudflare Access，再开放个人 API。
  if (path.startsWith('/api/') || path.startsWith('/v1/')) {
    if (env.ACCESS_READY !== 'true' || !accessEmail(request)) {
      return jsonCors(err('Cloudflare Access required', 'FORBIDDEN'), 403);
    }
    if (request.headers.has('Origin') && request.headers.get('Origin') !== url.origin) {
      return jsonCors(err('Same origin required', 'FORBIDDEN'), 403);
    }
  }

  // ─── 当前身份与同步分区:/api/me(Access 身份优先)─────────────────
  if (path === ROUTES.me && method === 'GET') {
    return handleMe(request, env);
  }

  // ─── KV 存储:/api/storage/:key ───────────────────────────────────
  if (path.startsWith(ROUTES.storage + '/') && (method === 'GET' || method === 'POST')) {
    return handleStorage(request, env);
  }

  // ─── D1 聊天:/api/chat/:userId ───────────────────────────────────
  if (path.startsWith(ROUTES.chat + '/') && (method === 'GET' || method === 'POST')) {
    return handleChat(request, env);
  }

  // ─── R2 图片:/api/r2/:key ────────────────────────────────────────
  if (
    path.startsWith(ROUTES.r2 + '/') &&
    (method === 'GET' || method === 'PUT' || method === 'DELETE' || method === 'HEAD')
  ) {
    if (!env.SillyR2) return jsonCors(err('R2 is not configured', 'R2_DISABLED'), 503);
    return handleR2(request, env);
  }

  // ─── 全量同步:/api/sync 或 /api/sync/:userId ─────────────────────
  if (path === ROUTES.sync || path.startsWith(ROUTES.sync + '/')) {
    return handleSync(request, env);
  }

  // ─── LLM 流式中转:/v1/chat/completions ───────────────────────────
  if (path === ROUTES.completions && method === 'POST') {
    return handleCompletions(request, env);
  }

  // ─── 未匹配 API → 交给静态资产(SPA 前端) ────────────────────────
  return env.ASSETS.fetch(request);
}
