/**
 * Local / Direct 适配器。
 *
 * - backend = 'local':零配置本地模式。数据全在 IndexedDB,
 *   聊天由浏览器直连 LLM 官方(需填供应商 baseURL + apiKey)。
 * - backend = 'direct':历史别名,与 local 完全等价(设置面板已合并成一项,
 *   老配置在 store.load() 里归一成 local)。
 *
 * saveCard/sync/pull 在本地模式下走 IndexedDB(由 store 层负责),
 * 此适配器对这些方法为 no-op / 返回空,避免重复持久化。
 */
import type { BackendAdapter, AdapterArgs, ChatOptions, ChatStreamHandle, AssetUploadOpts } from './types';
import { fetchStream } from './stream';
import { buildChatPayload, normalizeChatUrl } from './payload';
import type { AssetRef, ChatMessage, SyncPayload } from '@minist/shared';
import type { CharacterCard } from '@minist/core';

export class LocalAdapter implements BackendAdapter {
  readonly name = '本地 / 直连';
  readonly backend = 'local' as const;
  readonly hasObjectStorage = false;
  protected cfg: AdapterArgs['config'];

  constructor(args: AdapterArgs) {
    this.cfg = args.config;
  }

  async health(): Promise<boolean> {
    return true; // direct/local 不依赖后端
  }

  async uploadAsset(_bytes: Uint8Array, _opts: AssetUploadOpts): Promise<AssetRef> {
    throw new Error('本地直连模式无对象存储,无法外置资源(请切换到 Cloudflare/腾讯云后端)');
  }

  async downloadAsset(
    _ref: AssetRef,
    _onProgress?: (loaded: number, total: number) => void,
  ): Promise<Blob> {
    throw new Error('本地直连模式无对象存储');
  }

  async listCards(): Promise<string[]> {
    throw new Error('本地直连模式不支持云同步');
  }
  async getCard(_id: string): Promise<string | null> {
    throw new Error('本地直连模式不支持云同步');
  }
  async putCard(_id: string, _json: string): Promise<void> {
    throw new Error('本地直连模式不支持云同步');
  }
  async deleteCard(_id: string): Promise<void> {
    throw new Error('本地直连模式不支持云同步');
  }

  async chat(messages: ChatMessage[], opts: ChatOptions = {}): Promise<ChatStreamHandle> {
    const base = (this.cfg.apiBaseUrl || '').replace(/\/$/, '');
    const apiKey = this.cfg.apiKey;
    if (!base) {
      throw new Error('直连模式未配置 LLM 地址，请编辑当前供应商');
    }
    const stream = opts.stream !== false;
    return fetchStream({
      oracleTool: !!opts.replyTool,
      url: normalizeChatUrl(base),
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify(buildChatPayload(this.cfg, messages, opts)),
      stream,
    });
  }

  // 本地模式:卡/同步由 store 直接操作 IndexedDB,这里 no-op
  async saveCard(_card: CharacterCard): Promise<void> {}
  async sync(_payload: SyncPayload): Promise<void> {}
  async pull(): Promise<SyncPayload | null> {
    return null;
  }
}
