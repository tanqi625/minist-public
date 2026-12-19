import type { CloudBackend, TavernConfig } from '@minist/shared';

export function isCloudBackend(value: unknown): value is CloudBackend {
  return value === 'cloudflare' || value === 'tencent';
}

export function relayUrl(config: TavernConfig, backend: CloudBackend): string {
  return (config.relayUrls?.[backend] ?? (config.backend === backend ? config.apiBaseUrl : '')).trim();
}

export function cloudConnection(config: TavernConfig): { backend: CloudBackend; url: string } | null {
  const backend = config.cloudBackend ?? (isCloudBackend(config.backend) ? config.backend : 'off');
  if (!isCloudBackend(backend)) return null;
  const url = (config.cloudUrls?.[backend] ?? (config.backend === backend ? config.apiBaseUrl : '')).trim();
  if (backend === 'tencent' && !url) return null;
  return { backend, url };
}

export function cloudflareRequestBase(configured: string, pageOrigin: string): string {
  const base = configured.trim().replace(/\/+$/, '');
  if (!base) return pageOrigin;
  return base;
}

export function activeProvider(config: TavernConfig) {
  return config.providers?.find((p) => p.id === config.activeProviderId) ?? config.providers?.[0];
}

export function directUrl(config: TavernConfig): string {
  const provider = activeProvider(config);
  return (provider?.baseUrl ?? config.apiBaseUrl).trim();
}

/** 云端备份不含本机的供应商凭据、连接设定或分区标识。 */
export function syncPreferences(config: Partial<TavernConfig>): Partial<TavernConfig> {
  const keys = [
    'activePresetId', 'activeThemeId', 'temperature', 'maxTokens', 'contextWindow', 'stream',
    'chatFontSize', 'chatAreaWidth', 'chatBubbleWidth', 'markdownRender', 'userName',
  ] as const satisfies readonly (keyof TavernConfig)[];
  return Object.fromEntries(keys.filter((key) => config[key] !== undefined).map((key) => [key, config[key]]));
}
