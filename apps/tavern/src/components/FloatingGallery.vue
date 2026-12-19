<script setup lang="ts">
/**
 * FloatingGallery.vue — 图鉴悬浮窗(复现原版 ewg 交互契约,自实现不跑 helper JS)。
 *
 *  - 非模态:根层 pointer-events:none,不遮聊天输入与点击;
 *  - 悬浮按钮(FAB)可拖拽,拖拽后抑制误触点击;
 *  - 面板标题栏可拖拽,双击切换宽/窄;
 *  - 图片复用 gallery store(卡内内置图片提取缓存)。
 */
import { ref, watch, computed } from 'vue';
import { useCharactersStore } from '../store/characters';
import { useGalleryStore } from '../store/gallery';

const characters = useCharactersStore();
const gallery = useGalleryStore();

const open = ref(false);
const wide = ref(false);
const lightbox = ref<{ name: string; url: string } | null>(null);
const fabPos = ref<{ x: number; y: number } | null>(null);
const panelPos = ref<{ x: number; y: number } | null>(null);
const fabRef = ref<HTMLElement | null>(null);
const panelRef = ref<HTMLElement | null>(null);
let suppressClickUntil = 0;

watch(
  () => characters.currentId,
  (id) => {
    open.value = false;
    lightbox.value = null;
    if (id) void gallery.load(id);
    else gallery.images = [];
  },
  { immediate: true },
);

const showFab = computed(() => gallery.images.length > 0);
const charName = computed(() => characters.current?.card?.data?.name ?? '');

function clamp(x: number, y: number, w: number, h: number): { x: number; y: number } {
  return {
    x: Math.min(Math.max(4, x), window.innerWidth - w - 4),
    y: Math.min(Math.max(4, y), window.innerHeight - h - 4),
  };
}

/** pointerdown 起拖拽;位移>5px 视为拖拽,结束后抑制 FAB 的 click 误触。 */
function startDrag(e: PointerEvent, kind: 'fab' | 'head'): void {
  const el = kind === 'fab' ? fabRef.value : panelRef.value;
  if (!el) return;
  e.preventDefault();
  const rect = el.getBoundingClientRect();
  const sx = e.clientX;
  const sy = e.clientY;
  const ox = rect.left;
  const oy = rect.top;
  let moved = false;
  const move = (ev: PointerEvent): void => {
    const dx = ev.clientX - sx;
    const dy = ev.clientY - sy;
    if (!moved && Math.abs(dx) + Math.abs(dy) <= 5) return;
    moved = true;
    const p = clamp(ox + dx, oy + dy, rect.width, rect.height);
    if (kind === 'fab') fabPos.value = p;
    else panelPos.value = p;
  };
  const up = (): void => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    if (moved) suppressClickUntil = Date.now() + 250;
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

function onFabClick(): void {
  if (Date.now() < suppressClickUntil) return;
  open.value = !open.value;
  if (open.value) panelPos.value = null;
}

const fabStyle = computed(() =>
  fabPos.value
    ? { left: `${fabPos.value.x}px`, top: `${fabPos.value.y}px`, right: 'auto', bottom: 'auto' }
    : {},
);
const panelStyle = computed(() =>
  panelPos.value
    ? { left: `${panelPos.value.x}px`, top: `${panelPos.value.y}px`, right: 'auto', bottom: 'auto' }
    : {},
);
</script>

<template>
  <div v-if="showFab" class="fg-root">
    <button
      ref="fabRef"
      type="button"
      class="fg-fab"
      :style="fabStyle"
      aria-label="图鉴悬浮窗"
      title="图鉴(可拖拽)"
      @pointerdown="startDrag($event, 'fab')"
      @click="onFabClick"
    >🖼</button>

    <section
      v-if="open"
      ref="panelRef"
      class="fg-panel"
      :class="{ 'is-wide': wide }"
      :style="panelStyle"
    >
      <header
        class="fg-head"
        title="拖拽移动 · 双击切换宽窄"
        @pointerdown="startDrag($event, 'head')"
        @dblclick="wide = !wide"
      >
        <span class="fg-title">图鉴 · {{ charName }}</span>
        <button type="button" class="fg-close" aria-label="关闭" @click="open = false">×</button>
      </header>
      <div class="fg-grid">
        <button
          v-for="im in gallery.images"
          :key="im.sha256"
          type="button"
          class="fg-cell"
          @click="lightbox = im"
        >
          <img :src="im.url" :alt="im.name" loading="lazy" />
          <span class="fg-name">{{ im.name }}</span>
        </button>
      </div>
      <p class="fg-hint">标题栏拖拽移动 · 双击切宽窄 · 点图放大</p>
    </section>

    <div v-if="lightbox" class="fg-lightbox" @click="lightbox = null">
      <img :src="lightbox.url" :alt="lightbox.name" @click.stop />
      <span class="fg-lightbox-name">{{ lightbox.name }}</span>
    </div>
  </div>
</template>

<style scoped>
.fg-root {
  position: fixed;
  inset: 0;
  z-index: 50;
  pointer-events: none;
}
.fg-fab {
  pointer-events: auto;
  position: absolute;
  right: 14px;
  bottom: calc(96px + env(safe-area-inset-bottom));
  width: 46px;
  height: 46px;
  border-radius: 50%;
  border: 1px solid rgba(217, 168, 106, 0.55);
  background: linear-gradient(180deg, #2a2a3e, var(--c-bg-1));
  color: #d9a86a;
  font-size: 20px;
  cursor: grab;
  touch-action: none;
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.45);
}
.fg-fab:active {
  cursor: grabbing;
}
.fg-panel {
  pointer-events: auto;
  position: absolute;
  right: 12px;
  bottom: calc(150px + env(safe-area-inset-bottom));
  width: min(320px, calc(100vw - 16px));
  max-height: min(60vh, 480px);
  display: flex;
  flex-direction: column;
  background: linear-gradient(180deg, var(--c-bg-2), var(--c-bg-1));
  border: 1px solid rgba(217, 168, 106, 0.35);
  border-radius: 12px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
  overflow: hidden;
}
.fg-panel.is-wide {
  width: min(456px, calc(100vw - 16px));
}
.fg-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 12px;
  border-bottom: 1px solid var(--c-line-1);
  cursor: grab;
  touch-action: none;
  user-select: none;
}
.fg-head:active {
  cursor: grabbing;
}
.fg-title {
  font-size: 13px;
  color: #ece7df;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fg-close {
  background: transparent;
  border: none;
  color: var(--c-text-muted);
  font-size: 18px;
  cursor: pointer;
  padding: 0 2px;
}
.fg-grid {
  overflow-y: auto;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(84px, 1fr));
  gap: 8px;
  padding: 10px;
}
.fg-cell {
  display: flex;
  flex-direction: column;
  gap: 4px;
  background: var(--c-surface);
  border: 1px solid var(--c-line-1);
  border-radius: 8px;
  padding: 5px;
  cursor: pointer;
  color: var(--c-text-soft);
}
.fg-cell:hover {
  border-color: rgba(217, 168, 106, 0.7);
}
.fg-cell img {
  width: 100%;
  aspect-ratio: 3 / 4;
  object-fit: cover;
  border-radius: 5px;
  background: var(--c-bg-0);
}
.fg-name {
  font-size: 11px;
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fg-hint {
  flex: none;
  margin: 0;
  padding: 6px 12px 9px;
  font-size: 11px;
  color: var(--c-text-faint);
}
.fg-lightbox {
  pointer-events: auto;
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
.fg-lightbox img {
  max-width: 92vw;
  max-height: 82vh;
  object-fit: contain;
  border-radius: 8px;
}
.fg-lightbox-name {
  color: var(--c-text);
  font-size: 14px;
}
</style>