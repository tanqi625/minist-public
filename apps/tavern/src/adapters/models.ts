import type { ProviderProfile } from '@minist/shared';

/** OpenAI-compatible GET /models at the same API version as the configured chat URL. */
export function modelListUrl(base: string): string {
  let url: URL;
  try {
    url = new URL(base.trim());
  } catch {
    throw new Error('请填写有效的 LLM 服务地址');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('请填写不含账号密码的 HTTP(S) 服务地址');
  }
  const path = url.pathname.replace(/\/+$/, '');
  url.pathname = path.endsWith('/models') ? path
    : path.endsWith('/chat/completions') ? path.replace(/\/chat\/completions$/, '/models')
    : /\/v\d+$/.test(path) ? path + '/models'
    : path + '/v1/models';
  url.hash = '';
  return url.href;
}

export async function getProviderModels(
  provider: Pick<ProviderProfile, 'baseUrl' | 'apiKey'>,
  signal?: AbortSignal,
): Promise<string[]> {
  const url = modelListUrl(provider.baseUrl);
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'GET',
      headers: provider.apiKey.trim() ? { Authorization: 'Bearer ' + provider.apiKey.trim() } : {},
      credentials: 'omit',
      redirect: 'error',
      signal,
    });
  } catch {
    throw new Error('无法连接模型列表（可能是网络或跨域限制），仍可手动填写模型名');
  }
  if (!res.ok) throw new Error(
    res.status === 401 || res.status === 403
      ? '无法读取模型列表，请检查 API Key 或供应商权限'
      : '模型列表请求失败（HTTP ' + res.status + '），仍可手动填写模型名',
  );
  const body = (await res.json().catch(() => null)) as { data?: { id?: unknown }[] } | null;
  if (!Array.isArray(body?.data)) throw new Error('供应商没有返回 OpenAI 兼容的模型列表，可手动填写模型名');
  return [...new Set(body.data.flatMap((row) => typeof row?.id === 'string' && row.id.trim() ? [row.id.trim()] : []))]
    .sort((a, b) => a.localeCompare(b));
}
