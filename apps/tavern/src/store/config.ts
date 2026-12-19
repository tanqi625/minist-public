/**
 * 配置 store — 后端模式 / 供应商档案 / 采样参数 / userId。
 *
 * 持久化在 IndexedDB kv(config key)。首次进入若无配置,生成默认值:
 *  - backend = 'local'(零配置即可用,聊天走 direct 透传提示填 Key)
 *  - 默认供应商 DeepSeek 官方,可在设置新建/切换
 *  - userId 自动 generateUserId 持久化
 *
 * LLM 地址跟随当前供应商/中转配置，云同步配置保持独立。
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { BackendType, ProviderProfile, TavernConfig } from '@minist/shared';
import { generateUserId } from '@minist/shared';
import { KV_CONFIG_KEY, kvGet, kvPut } from '../db/idb';
import { directUrl, isCloudBackend, relayUrl } from '../adapters/connections';

/** 默认供应商:DeepSeek 官方。 */
const DEEPSEEK_PROVIDER: ProviderProfile = {
  id: 'deepseek',
  name: 'DeepSeek',
  baseUrl: 'https://api.deepseek.com',
  apiKey: '',
  defaultModel: 'deepseek-chat',
};

/** 气泡宽度一次性迁移标记(语义由「屏宽占比」改为「占聊天区」)。 */
const BUBBLE_WIDTH_MIGRATION_KEY = 'minist_bubble_width_migrated_v2';

function freshDefault(): TavernConfig {
  return {
    backend: 'local',
    cloudBackend: 'off',
    apiBaseUrl: '',
    apiKey: '',
    model: 'deepseek-chat',
    crypto: false,
    userId: generateUserId(),
    temperature: 0.8,
    maxTokens: 1024,
    /** 历史裁剪预算的上下文窗口兜底;正常对话不会触发,仅防超长报错。 */
    contextWindow: 32768,
    stream: true,
    chatFontSize: 16,
    chatAreaWidth: 100,
    chatBubbleWidth: 100,
    markdownRender: true,
    /** 留空 = User;设置面板可填,替换卡内与开场白里的 user 宏。 */
    userName: '',
    activeThemeId: '',
    providers: [{ ...DEEPSEEK_PROVIDER }],
    activeProviderId: DEEPSEEK_PROVIDER.id,
  };
}

export const useConfigStore = defineStore('config', () => {
  const config = ref<TavernConfig>(freshDefault());
  const loaded = ref(false);

  /** 生效的后端模式:local 视为 direct(本地无中转,直连 LLM)。 */
  const effectiveBackend = computed<BackendType>(() =>
    config.value.backend === 'local' ? 'direct' : config.value.backend,
  );

  const canChat = computed(() => {
    const cfg = config.value;
    return Boolean(cfg.model) && (isCloudBackend(cfg.backend)
      ? Boolean(cfg.apiKey) && (cfg.backend === 'cloudflare' || Boolean(relayUrl(cfg, cfg.backend)))
      : Boolean(directUrl(cfg)));
  });

  const activeProvider = computed<ProviderProfile | undefined>(() =>
    config.value.providers?.find((p) => p.id === config.value.activeProviderId) ??
    config.value.providers?.[0],
  );

  /** 供应商切换只更新聊天字段，不触碰云端地址。 */
  function applyProvider(p: ProviderProfile): void {
    config.value.apiKey = p.apiKey;
    config.value.model = p.defaultModel;
  }

  async function load(): Promise<void> {
    const saved = await kvGet<TavernConfig>(KV_CONFIG_KEY);
    if (saved) {
      // 合并以兼容新增字段
      config.value = { ...freshDefault(), ...saved };
      let migrated = false;
      // 旧默认字号 15 → 新默认 16
      if (saved.chatFontSize === 15) {
        config.value.chatFontSize = 16;
        migrated = true;
      }
      // direct 与 local 是同一个适配器,设置面板已合并成一项:归一避免下拉框选中空值
      if (saved.backend === 'direct') {
        config.value.backend = 'local';
        migrated = true;
      }
      // 气泡宽度语义变更为「占聊天区」:旧值多来自主题 chat_width(49/58)被误写,重置一次为 100
      if (localStorage.getItem(BUBBLE_WIDTH_MIGRATION_KEY) !== '1') {
        config.value.chatBubbleWidth = 100;
        localStorage.setItem(BUBBLE_WIDTH_MIGRATION_KEY, '1');
        migrated = true;
      }
      if (saved.chatAreaWidth === undefined) {
        config.value.chatAreaWidth = 100;
        migrated = true;
      }
      if (isCloudBackend(saved.backend)) {
        if (saved.relayUrls === undefined) {
          config.value.relayUrls = { [saved.backend]: saved.apiBaseUrl ?? '' };
          migrated = true;
        }
        if (saved.cloudBackend === undefined) {
          config.value.cloudBackend = saved.backend;
          config.value.cloudUrls = { [saved.backend]: saved.apiBaseUrl ?? '' };
          migrated = true;
        }
      }
      if (saved.cloudBackend === undefined && !isCloudBackend(saved.backend)) {
        config.value.cloudBackend = 'off';
        migrated = true;
      }
      // 旧配置无供应商档案:DeepSeek 兜底 + 把已有 Key/模型迁成一个档案,保证升级后仍可聊
      if (!saved.providers?.length) {
        const providers: ProviderProfile[] = [{ ...DEEPSEEK_PROVIDER }];
        let activeId = DEEPSEEK_PROVIDER.id;
        if (saved.apiKey || (!isCloudBackend(saved.backend) && saved.apiBaseUrl)) {
          providers.push({
            id: 'migrated',
            name: '旧配置迁移',
            baseUrl:
              saved.backend === 'cloudflare' || saved.backend === 'tencent'
                ? ''
                : saved.apiBaseUrl,
            apiKey: saved.apiKey,
            defaultModel: saved.model,
          });
          activeId = 'migrated';
        }
        config.value.providers = providers;
        config.value.activeProviderId = activeId;
        migrated = true;
      }
      if (!config.value.providers?.some((item) => item.id === config.value.activeProviderId)) {
        const first = config.value.providers?.[0];
        if (first) {
          config.value.activeProviderId = first.id;
          applyProvider(first);
          migrated = true;
        }
      }
      if (migrated) await save();
    } else {
      // 首次进入,持久化默认 userId
      await kvPut(KV_CONFIG_KEY, config.value);
    }
    loaded.value = true;
  }

  async function save(): Promise<void> {
    await kvPut(KV_CONFIG_KEY, config.value);
  }

  /** 局部更新并持久化。 */
  async function update(patch: Partial<TavernConfig>): Promise<void> {
    config.value = { ...config.value, ...patch };
    await save();
  }

  /** 切换激活供应商并写回运行时字段。 */
  async function switchProvider(id: string): Promise<void> {
    const p = config.value.providers?.find((x) => x.id === id);
    if (!p) return;
    config.value.activeProviderId = id;
    applyProvider(p);
    await save();
  }

  /** 新建/更新供应商档案;若改的是激活档案则同步写回。 */
  async function saveProvider(profile: ProviderProfile, activate = false): Promise<void> {
    const list = config.value.providers ?? [];
    const i = list.findIndex((x) => x.id === profile.id);
    if (i >= 0) list[i] = profile;
    else list.push(profile);
    config.value.providers = list;
    if (activate) config.value.activeProviderId = profile.id;
    if (profile.id === config.value.activeProviderId) applyProvider(profile);
    await save();
  }

  /** 删除供应商档案(至少保留一个);删到激活档案时顺位切换。 */
  async function removeProvider(id: string): Promise<void> {
    const list = config.value.providers ?? [];
    if (list.length <= 1) return;
    config.value.providers = list.filter((x) => x.id !== id);
    if (config.value.activeProviderId === id) {
      const next = config.value.providers[0];
      config.value.activeProviderId = next.id;
      applyProvider(next);
    }
    await save();
  }

  /** 重置 userId(换设备/清除身份时)。 */
  async function regenerateUserId(): Promise<void> {
    config.value = { ...config.value, userId: generateUserId() };
    await save();
  }

  /**
   * 手动设置 userId —— 换设备/换浏览器时填回原设备的 ID 才能拉到那个云端分区。
   * 只允许 KV key / URL 路径安全的字符;非法返回 false,不改配置。
   */
  async function setUserId(id: string): Promise<boolean> {
    const v = id.trim();
    if (!v || v.length > 64 || !/^[A-Za-z0-9_-]+$/.test(v)) return false;
    if (v === config.value.userId) return true;
    config.value = { ...config.value, userId: v };
    await save();
    return true;
  }

  return {
    config,
    loaded,
    effectiveBackend,
    canChat,
    activeProvider,
    load,
    save,
    update,
    switchProvider,
    saveProvider,
    removeProvider,
    regenerateUserId,
    setUserId,
  };
});