/**
 * 图鉴 store — 角色卡内置图片的提取索引与显示。
 *
 * 提取契约(不依赖 Tavern Helper 运行时):
 *  - helper bundle 格式:`// src/assets/<名字>.webp` 注释后跟 `var x = "data:image/..."`;
 *  - 兜底:任意字符串字段里的裸 data:image URL,命名 image-N。
 * 图片 Blob 走 assets 内容寻址缓存(sha256 + LRU 预算),索引存 gallery store。
 * 懒提取:首次打开某角色图鉴时才解析,兼容已导入的旧卡。
 */
import { defineStore } from 'pinia';
import { ref } from 'vue';
import { STORES, get, put, getAsset, putAsset } from '../db/idb';
import { sha256Hex, useCharactersStore } from './characters';

export interface GalleryImage {
  name: string;
  sha256: string;
}

interface GalleryRecord {
  characterId: string;
  images: GalleryImage[];
}

/** 从整卡 JSON 的字符串字段中提取内置图片(名字优先取 assets 注释)。 */
export function extractEmbeddedImages(card: unknown): Array<{ name: string; dataUrl: string }> {
  const out: Array<{ name: string; dataUrl: string }> = [];
  const seen = new Set<string>();
  const push = (name: string, dataUrl: string): void => {
    if (seen.has(dataUrl)) return;
    seen.add(dataUrl);
    out.push({ name, dataUrl });
  };
  const reNamed =
    /\/\/\s*src\/assets\/([^\r\n]+?)\.(?:webp|png|jpe?g|gif)\s*[\r\n]+\s*var\s+\w+\s*=\s*"(data:image\/[^"]+)"/g;
  const reBare = /data:image\/[a-z+]+;base64,[A-Za-z0-9+/=]+/g;
  (function scan(node: unknown): void {
    if (!node || typeof node !== 'object') return;
    for (const value of Object.values(node as Record<string, unknown>)) {
      if (typeof value === 'string') {
        let m: RegExpExecArray | null;
        reNamed.lastIndex = 0;
        while ((m = reNamed.exec(value))) push(m[1].trim(), m[2]);
        let i = 0;
        reBare.lastIndex = 0;
        while ((m = reBare.exec(value))) {
          if (!seen.has(m[0])) push(`image-${++i}`, m[0]);
        }
      } else if (typeof value === 'object') {
        scan(value);
      }
    }
  })(card);
  return out;
}

export const useGalleryStore = defineStore('gallery', () => {
  const images = ref<Array<GalleryImage & { url: string }>>([]);
  const loading = ref(false);
  const currentId = ref<string | null>(null);

  async function load(characterId: string): Promise<void> {
    // 侧栏图鉴页与悬浮窗共用本 store:同角色已加载时不重复解析/换 URL
    if (currentId.value === characterId && images.value.length && !loading.value) return;
    currentId.value = characterId;
    loading.value = true;
    try {
      let rec = await get<GalleryRecord>(STORES.gallery, characterId);
      if (!rec) {
        const characters = useCharactersStore();
        const card = characters.list.find((c) => c.id === characterId)?.card;
        const extracted = card ? extractEmbeddedImages(card) : [];
        const indexed: GalleryImage[] = [];
        for (const e of extracted) {
          const blob = await (await fetch(e.dataUrl)).blob();
          const sha = await sha256Hex(new Uint8Array(await blob.arrayBuffer()));
          await putAsset({ sha256: sha, blob, size: blob.size });
          indexed.push({ name: e.name, sha256: sha });
        }
        rec = { characterId, images: indexed };
        await put(STORES.gallery, rec);
      }
      const withUrls: Array<GalleryImage & { url: string }> = [];
      for (const im of rec.images) {
        const blob = await getAsset(im.sha256);
        if (blob) withUrls.push({ ...im, url: URL.createObjectURL(blob) });
      }
      for (const old of images.value) URL.revokeObjectURL(old.url);
      images.value = withUrls;
    } finally {
      loading.value = false;
    }
  }

  return { images, loading, currentId, load };
});