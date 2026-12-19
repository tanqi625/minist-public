/**
 * 适配器工厂 — 按 config.backend 返回对应 BackendAdapter 实例。
 *
 * 上层组件/composable 通过 getAdapter(config) 拿到适配器,
 * 不关心是 local / cloudflare / tencent / direct。
 */
import type { TavernConfig } from '@minist/shared';
import type { BackendAdapter } from './types';
import { LocalAdapter } from './local';
import { CloudflareAdapter } from './cloudflare';
import { TencentAdapter } from './tencent';
import { cloudConnection, directUrl, relayUrl } from './connections';

export { LocalAdapter, CloudflareAdapter, TencentAdapter };
export type { BackendAdapter, ChatStreamHandle, ChatOptions, StreamMeta } from './types';

/** 按 backend 模式构造适配器。local / direct 都走 LocalAdapter(直连 LLM)。 */
export function getAdapter(config: TavernConfig): BackendAdapter {
  switch (config.backend) {
    case 'cloudflare':
      return new CloudflareAdapter({ config: { ...config, apiBaseUrl: relayUrl(config, 'cloudflare') } });
    case 'tencent':
      return new TencentAdapter({ config: { ...config, apiBaseUrl: relayUrl(config, 'tencent') } });
    case 'direct':
    case 'local':
    default:
      return new LocalAdapter({ config: { ...config, apiBaseUrl: directUrl(config) } });
  }
}

/** 云端数据/头像操作不使用、也不会发送当前 LLM 密钥。 */
export function getCloudAdapter(config: TavernConfig): BackendAdapter | null {
  const target = cloudConnection(config);
  if (!target) return null;
  const storageConfig = { ...config, backend: target.backend, apiBaseUrl: target.url, apiKey: '', crypto: false };
  return target.backend === 'cloudflare'
    ? new CloudflareAdapter({ config: storageConfig })
    : new TencentAdapter({ config: storageConfig });
}
