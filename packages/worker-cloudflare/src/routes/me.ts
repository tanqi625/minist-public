/**
 * routes/me.ts — GET /api/me:回显当前请求的云端身份与分区。
 *
 * 前端用它确认「数据到底落在哪个分区」以及该分区有没有数据,
 * 避免出现「云端无数据可恢复」却看不出是分区键对不上还是真的没数据。
 */
import { ok } from '@minist/shared';
import type { Env } from '../env';
import { jsonCors } from '../cors';
import { maskEmail, resolveUid } from '../access';
import { hasSyncData } from './sync';

export async function handleMe(request: Request, env: Env): Promise<Response> {
  const { uid, source, email } = resolveUid(request);
  return jsonCors(
    ok({
      uid,
      source,
      email: email ? maskEmail(email) : null,
      hasData: uid ? await hasSyncData(env, uid) : false,
    }),
    200,
  );
}
