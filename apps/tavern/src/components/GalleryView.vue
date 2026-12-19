<script setup lang="ts">
/**
 * GalleryView.vue — 图鉴:当前角色卡内置图片网格 + 点击放大。
 * 图片来自卡内嵌 base64(helper bundle 注释映射/裸 data:image),不依赖 Helper 运行时。
 */
import { ref, watch } from 'vue';
import { useCharactersStore } from '../store/characters';
import { useGalleryStore } from '../store/gallery';

const characters = useCharactersStore();
const gallery = useGalleryStore();
const lightbox = ref<{ name: string; url: string } | null>(null);

watch(
  () => characters.currentId,
  (id) => {
    lightbox.value = null;
    if (id) void gallery.load(id);
    else gallery.images = [];
  },
  { immediate: true },
);
</script>

<template>
  <div class="tavern-gallery">
    <p v-if="!characters.currentId" class="tavern-gallery__hint">请先在「角色」中选择一张人物卡。</p>
    <p v-else-if="gallery.loading" class="tavern-gallery__hint">正在提取卡内内置图片…</p>
    <p v-else-if="!gallery.images.length" class="tavern-gallery__hint">
      该角色卡没有可提取的内置图片(支持 helper bundle 的 src/assets 注释映射与裸 data:image)。
    </p>
    <div v-else class="tavern-gallery__grid">
      <button
        v-for="im in gallery.images"
        :key="im.sha256"
        type="button"
        class="tavern-gallery__cell"
        @click="lightbox = im"
      >
        <img :src="im.url" :alt="im.name" loading="lazy" />
        <span class="tavern-gallery__name">{{ im.name }}</span>
      </button>
    </div>

    <div v-if="lightbox" class="tavern-gallery__lightbox" @click="lightbox = null">
      <img :src="lightbox.url" :alt="lightbox.name" @click.stop />
      <span class="tavern-gallery__lightbox-name">{{ lightbox.name }}</span>
      <button type="button" class="tavern-gallery__close" aria-label="关闭" @click="lightbox = null">×</button>
    </div>
  </div>
</template>

<style scoped>
.tavern-gallery {
  position: relative;
  height: 100%;
  overflow-y: auto;
  padding: 14px;
}
.tavern-gallery__hint {
  color: var(--c-text-faint);
  font-size: 13px;
  line-height: 1.6;
}
.tavern-gallery__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
  gap: 12px;
}
.tavern-gallery__cell {
  display: flex;
  flex-direction: column;
  gap: 6px;
  background: var(--c-surface);
  border: 1px solid var(--c-line-1);
  border-radius: 10px;
  padding: 8px;
  cursor: pointer;
  color: var(--c-text-soft);
}
.tavern-gallery__cell:hover {
  border-color: rgba(var(--c-primary-rgb), 0.6);
}
.tavern-gallery__cell img {
  width: 100%;
  aspect-ratio: 3 / 4;
  object-fit: cover;
  border-radius: 6px;
  background: var(--c-bg-0);
}
.tavern-gallery__name {
  font-size: 12px;
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tavern-gallery__lightbox {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(10, 10, 16, 0.88);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 24px;
}
.tavern-gallery__lightbox img {
  max-width: 92vw;
  max-height: 82vh;
  object-fit: contain;
  border-radius: 8px;
}
.tavern-gallery__lightbox-name {
  color: var(--c-text);
  font-size: 14px;
}
.tavern-gallery__close {
  position: absolute;
  top: calc(12px + env(safe-area-inset-top));
  right: 14px;
  background: transparent;
  border: none;
  color: var(--c-text);
  font-size: 26px;
  cursor: pointer;
}
</style>