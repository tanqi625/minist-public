/**
 * access.ts — 从 Cloudflare Access 身份派生同步分区 uid。
 *
 * Access 放行后 CF 会注入 `Cf-Access-Authenticated-User-Email`(URL 编码)。
 * 本部署的鉴权只有 Access(策略=仅本账号成员),所以这个邮箱就是唯一身份来源:
 * 一个账号 = 一个分区,换设备/换浏览器/清本地数据都不会再产生新的空分区。
 *
 * 头缺失时(本地 `wrangler dev`、直连模式、Access 未覆盖的路径)回退前端传来的 userId。
 * 注意:分区键只是数据隔离,**不是鉴权** —— 挡陌生人的始终是 Access 策略本身。
 */
import { HEADERS } from '@minist/shared';

/** Access 注入的邮箱头(URL 编码)。 */
export const ACCESS_EMAIL_HEADER = 'Cf-Access-Authenticated-User-Email';

/** uid 解析结果:source 说明这一分区是 Access 身份还是前端自带 ID。 */
export interface UidResolution {
  uid: string | null;
  source: 'access' | 'client';
  email: string | null;
}

/** email → 分区 uid:小写、非 [a-z0-9._-] 折成 _,前缀标明来源。 */
export function uidFromEmail(email: string): string {
  return 'access_' + email.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '_');
}

/** 取 Access 注入的邮箱(解 URL 编码);无头返回 null。 */
export function accessEmail(request: Request): string | null {
  const raw = request.headers.get(ACCESS_EMAIL_HEADER);
  if (!raw) return null;
  try {
    return decodeURIComponent(raw) || null;
  } catch {
    return raw;
  }
}

/** 统一取分区 uid:Access 身份优先,否则用前端 `X-User-Id`。 */
export function resolveUid(request: Request): UidResolution {
  const email = accessEmail(request);
  if (email) return { uid: uidFromEmail(email), source: 'access', email };
  const client = request.headers.get(HEADERS.userId)?.trim();
  return { uid: client || null, source: 'client', email: null };
}

/** 邮箱打码(仅用于回显,避免完整邮箱出现在前端/日志里)。 */
export function maskEmail(email: string): string {
  const at = email.indexOf('@');
  if (at <= 0) return email.slice(0, 2) + '***';
  return email.slice(0, Math.min(2, at)) + '***@' + email.slice(at + 1);
}
