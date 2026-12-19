/**
 * 角色 store — 人物卡 CRUD + 文件导入。
 *
 * 导入时调用 @minist/core.parseCardFile 在浏览器内解析 PNG(tEXt chara/ccv3)
 * 与 JSON,不经过后端。解析后存入 IndexedDB characters store。
 *
 * 卡片本地结构:带 id + image(dataURL)+ card(规范化后)。
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { CharacterCard } from '@minist/core';
import type { AssetRef } from '@minist/shared';
import { parseCardFile } from '@minist/core';
import { STORES, del, getAll, put, kvGet, kvPut } from '../db/idb';
import { useConfigStore } from './config';
import { getCloudAdapter } from '../adapters';

/** 本地存储的人物卡记录(包装规范化卡片 + 头像)。 */
export interface LocalCharacter {
  /** 本地唯一 id(用 name + 创建时间戳)。 */
  id: string;
  /** 规范化后的人物卡(V2/V3)。 */
  card: CharacterCard;
  /** 头像 dataURL(PNG 来源,≤1MB 内嵌);无图时 undefined。 */
  image?: string;
  /** 外置头像引用(image 为空且本字段存在时,头像走对象存储懒加载)。 */
  imageRef?: AssetRef;
  /** 创建时间。 */
  createdAt: number;
  /** 最后更新时间(ms),Phase S3 增量同步判定依据(> lastSyncAt 即需上传)。 */
  updatedAt: number;
  /** 来源版本(v1/v2/v3),用于 UI 提示。 */
  spec: 'v1' | 'v2' | 'v3';
}

/** 图片内嵌阈值:≤ 此值内嵌 dataURL(离线可用);> 此值外置对象存储。 */
const INLINE_IMAGE_THRESHOLD = 1 * 1024 * 1024; // 1MB

/** 计算 Uint8Array 的 sha256(hex),内容寻址用。需 secure context(https/localhost)。 */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** 当前选中角色的 id(本地持久化可选,这里仅内存)。 */
const STORAGE_CURRENT = 'tavern-current-character';

export const useCharactersStore = defineStore('characters', () => {
  const list = ref<LocalCharacter[]>([]);
  const currentId = ref<string | null>(null);
  const importing = ref(false);
  const importMessage = ref<string>('');

  /** 本地已删、待同步到云端的卡 id(Phase S3 增量同步的删除传播)。 */
  const KV_DELETED_CARDS = 'deletedCardIds';
  const deletedCardIds = ref<string[]>([]);

  /** 当前上传进度(0..1,null=空闲),Phase S5 大图上传显示。 */
  const importProgress = ref<number | null>(null);

  const current = computed<LocalCharacter | null>(
    () => list.value.find((c) => c.id === currentId.value) ?? null,
  );

  async function load(): Promise<void> {
    // 旧记录可能无 updatedAt(S3 新增字段),用 createdAt 兜底
    list.value = (await getAll<LocalCharacter>(STORES.characters)).map((c) =>
      c.updatedAt ? c : { ...c, updatedAt: c.createdAt },
    );
    deletedCardIds.value = (await kvGet<string[]>(KV_DELETED_CARDS)) ?? [];
    // 恢复上次选中
    const saved = localStorage.getItem(STORAGE_CURRENT);
    if (saved && list.value.some((c) => c.id === saved)) {
      currentId.value = saved;
    } else if (list.value.length > 0) {
      currentId.value = list.value[0].id;
    }
  }

  function select(id: string): void {
    currentId.value = id;
    localStorage.setItem(STORAGE_CURRENT, id);
  }

  async function add(
    card: CharacterCard,
    image?: string,
    spec: 'v1' | 'v2' | 'v3' = 'v2',
    imageRef?: AssetRef,
  ): Promise<LocalCharacter> {
    const name = card.data?.name || '未命名角色';
    const rec: LocalCharacter = {
      id: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      card,
      image,
      imageRef,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      spec,
    };
    await put(STORES.characters, rec);
    list.value = [...list.value, rec];
    if (!currentId.value) select(rec.id);
    return rec;
  }

  async function update(id: string, card: CharacterCard): Promise<void> {
    const idx = list.value.findIndex((c) => c.id === id);
    if (idx < 0) return;
    const updated: LocalCharacter = { ...list.value[idx], card, updatedAt: Date.now() };
    await put(STORES.characters, updated);
    list.value = list.value.map((c) => (c.id === id ? updated : c));
  }

  /** 复制角色(不改动原卡;图片与外部资源引用共用以省空间;不复制聊天)。 */
  async function duplicate(id: string): Promise<LocalCharacter | null> {
    const src = list.value.find((c) => c.id === id);
    if (!src) return null;
    const base = src.card.data?.name || '未命名角色';
    const used = new Set(list.value.map((c) => c.card.data?.name));
    let name = `${base} (副本)`;
    for (let i = 2; used.has(name); i++) name = `${base} (副本 ${i})`;
    const card = JSON.parse(JSON.stringify(src.card)) as CharacterCard;
    card.data.name = name;
    return add(card, src.image, src.spec, src.imageRef);
  }

  /** 取出并清空待删除清单(syncUp 推送到云端后调用)。 */
  async function drainDeletedCardIds(): Promise<string[]> {
    const out = [...deletedCardIds.value];
    deletedCardIds.value = [];
    await kvPut(KV_DELETED_CARDS, []);
    return out;
  }

  async function remove(id: string): Promise<void> {
    await del(STORES.characters, id);
    list.value = list.value.filter((c) => c.id !== id);
    // 记入待同步删除清单,下次 syncUp 推送到云端
    deletedCardIds.value = [...deletedCardIds.value, id];
    await kvPut(KV_DELETED_CARDS, deletedCardIds.value);
    if (currentId.value === id) {
      currentId.value = list.value[0]?.id ?? null;
      if (currentId.value) localStorage.setItem(STORAGE_CURRENT, currentId.value);
      else localStorage.removeItem(STORAGE_CURRENT);
    }
  }

  /**
   * 从文件导入人物卡(支持多选)。
   * 浏览器内解析,不经后端。
   * @returns 成功导入数量
   */
  async function importFiles(files: File[]): Promise<number> {
    importing.value = true;
    importMessage.value = '';
    let ok = 0;
    let fail = 0;
    const config = useConfigStore();
    try {
      for (const file of files) {
        try {
          const { card, spec, image, imageBytes } = await parseCardFile(file);
          let inlineImage = image;
          let imageRef: AssetRef | undefined;
          // 大图(>1MB)且后端有对象存储 → 外置,卡 JSON 不再内嵌 base64
          if (imageBytes && imageBytes.byteLength > INLINE_IMAGE_THRESHOLD) {
            const adapter = getCloudAdapter(config.config);
            if (adapter?.hasObjectStorage) {
              try {
                const sha = await sha256Hex(imageBytes);
                importProgress.value = 0;
                imageRef = await adapter.uploadAsset(imageBytes, {
                  sha256: sha,
                  ext: 'png',
                  contentType: 'image/png',
                  onProgress: (loaded, total) => {
                    importProgress.value = total > 0 ? loaded / total : 0;
                  },
                });
                inlineImage = undefined; // 外置成功,丢掉内嵌 base64
              } catch (e) {
                // 外置失败(网络/后端未配)→ 回退内嵌,保证可用
                console.warn('[minist] 资源外置失败,回退内嵌:', e);
              }
            }
          }
          await add(card, inlineImage, spec, imageRef);
          ok++;
        } catch (e) {
          fail++;
          console.error('[minist] 导入人物卡失败:', file.name, e);
        }
      }
      importMessage.value =
        fail > 0 ? `成功 ${ok} 个,失败 ${fail} 个` : `成功导入 ${ok} 张人物卡`;
    } finally {
      importing.value = false;
      importProgress.value = null;
    }
    return ok;
  }

  return {
    list,
    currentId,
    current,
    importing,
    importMessage,
    importProgress,
    deletedCardIds,
    load,
    select,
    add,
    update,
    duplicate,
    remove,
    importFiles,
    drainDeletedCardIds,
  };
});
