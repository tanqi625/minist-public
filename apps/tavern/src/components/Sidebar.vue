<script setup lang="ts">
/**
 * Sidebar.vue — 面板导航 + 面板内容渲染。
 *
 *  - mode="nav"(默认):顶部导航条里的一排标签(横向,移动端可滚动)。
 *  - mode="full":渲染完整面板内容(主区居中列)。
 *
 * 面板:角色(characters)、世界书(worldinfo)、图鉴(gallery)、预设(presets)、同步(sync)、设置(settings)。
 * chat 面板由主区聊天外壳直接渲染,这里仅显示导航项。
 */
import { computed } from 'vue';
import CharacterList from './CharacterList.vue';
import CharacterImport from './CharacterImport.vue';
import WorldInfoManager from './WorldInfoManager.vue';
import SettingsPanel from './SettingsPanel.vue';
import SyncPanel from './SyncPanel.vue';
import GalleryView from './GalleryView.vue';
import PresetsPanel from './PresetsPanel.vue';
import { useCharactersStore } from '../store/characters';

const props = defineProps<{
  activePanel: string;
  mode?: 'nav' | 'full';
}>();
const emit = defineEmits<{
  (e: 'select-panel', p: 'chat' | 'characters' | 'gallery' | 'presets' | 'worldinfo' | 'settings' | 'sync'): void;
}>();

const characters = useCharactersStore();
const mode = computed(() => props.mode ?? 'nav');

interface NavItem {
  key: 'chat' | 'characters' | 'gallery' | 'presets' | 'worldinfo' | 'settings' | 'sync';
  label: string;
  icon: string;
}
const navItems: NavItem[] = [
  { key: 'chat', label: '对话', icon: '💬' },
  { key: 'characters', label: '角色', icon: '🎭' },
  { key: 'gallery', label: '图鉴', icon: '🖼' },
  { key: 'presets', label: '预设', icon: '🎛' },
  { key: 'worldinfo', label: '世界书', icon: '📚' },
  { key: 'sync', label: '同步', icon: '☁️' },
  { key: 'settings', label: '设置', icon: '⚙️' },
];

const paths = {
  chat: 'M5 18a8 8 0 1 1 5 2l-6 1z M8 10h8 M8 14h5',
  characters: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M4 21v-1a8 6 0 0 1 16 0v1',
  gallery: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2z M3 17l6-6 5 5 3-3 4 4 M15 9h1',
  presets: 'M3 6h4m4 0h10M3 12h10m4 0h4M3 18h3m4 0h11 M11 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M17 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M10 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  worldinfo: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  sync: 'M20 10A8 8 0 0 0 6 6L4 9m0-5v5h5 M4 14a8 8 0 0 0 14 4l2-3m0 5v-5h-5',
  settings: 'M9 4l1-2h4l1 2 2 1 2 .1 2 3.5-1 2v2.8l1 2-2 3.5-2 .1-2 1-1 2h-4l-1-2-2-1-2-.1-2-3.5 1-2v-2.8l-1-2 2-3.5L7 5z M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
};
function select(key: NavItem['key']): void {
  emit('select-panel', key);
}
</script>

<template>
  <div class="tavern-side" :class="{ 'is-full': mode === 'full' }">
    <!-- 顶部导航标签(横向) -->
    <nav v-if="mode === 'nav'" class="tavern-side__nav">
      <button
        v-for="item in navItems"
        :key="item.key"
        class="tavern-side__item"
        :class="{ 'is-active': activePanel === item.key }"
        :aria-current="activePanel === item.key ? 'page' : undefined"
        @click="select(item.key)"
      >
        <svg class="nav-line" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="paths[item.key]" /></svg>
        <span class="tavern-side__icon" aria-hidden="true">{{ item.icon }}</span>
        <span class="tavern-side__label">{{ item.label }}</span>
        <span v-if="item.key === 'characters' && characters.list.length" class="tavern-side__badge">
          {{ characters.list.length }}
        </span>
      </button>
    </nav>

    <!-- full 模式:渲染面板内容 -->
    <div v-if="mode === 'full'" class="tavern-side__panel">
      <div v-if="activePanel === 'characters'" class="tavern-side__section">
        <h3 class="tavern-side__h">角色管理</h3>
        <CharacterImport />
        <CharacterList @selected="select('chat')" />
      </div>
      <div v-else-if="activePanel === 'worldinfo'" class="tavern-side__section">
        <h3 class="tavern-side__h">世界书</h3>
        <WorldInfoManager />
      </div>
      <div v-else-if="activePanel === 'gallery'" class="tavern-side__section">
        <h3 class="tavern-side__h">图鉴</h3>
        <GalleryView />
      </div>
      <div v-else-if="activePanel === 'presets'" class="tavern-side__section">
        <h3 class="tavern-side__h">预设与正则</h3>
        <PresetsPanel />
      </div>
      <div v-else-if="activePanel === 'settings'" class="tavern-side__section">
        <h3 class="tavern-side__h">设置</h3>
        <SettingsPanel />
      </div>
      <div v-else-if="activePanel === 'sync'" class="tavern-side__section">
        <h3 class="tavern-side__h">云同步</h3>
        <SyncPanel />
      </div>
    </div>
  </div>
</template>

<style scoped>
.tavern-side {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.tavern-side.is-full {
  height: 100%;
}
/* 顶部横向导航:超出可横向滚动 */
.tavern-side__nav {
  display: flex;
  align-items: center;
  gap: 2px;
  overflow-x: auto;
  scrollbar-width: none;
  min-width: 0;
}
.tavern-side__nav::-webkit-scrollbar {
  display: none;
}
.tavern-side__item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  padding: 7px 11px;
  background: transparent;
  border: none;
  color: var(--c-text-muted);
  font-size: 13px;
  cursor: pointer;
  border-radius: 9px;
  white-space: nowrap;
}
.tavern-side__item.is-active {
  background: rgba(var(--c-primary-rgb), 0.16);
  color: var(--c-primary-2);
  font-weight: 600;
}
.tavern-side__item:active {
  background: var(--c-fill-2);
}
.tavern-side__icon {
  font-size: 16px;
  line-height: 1;
}
.tavern-side__badge {
  background: rgba(var(--c-primary-rgb), 0.3);
  color: var(--c-text);
  font-size: 11px;
  padding: 0 6px;
  border-radius: 10px;
  min-width: 16px;
  text-align: center;
}
.tavern-side__panel {
  flex: 1;
  overflow-y: auto;
}
.tavern-side__section {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.tavern-side__h {
  margin: 0;
  font-size: 16px;
  color: var(--c-text);
  font-weight: 600;
}
.nav-line { display:none; }
@media (max-width: 768px), (max-height: 500px) and (pointer:coarse) {
  .tavern-side { width:100%; }
  .tavern-side__nav { display:grid; grid-template-columns:repeat(7,minmax(44px,1fr)); gap:0; }
  .tavern-side__item { justify-content:center; flex-direction:column; gap:3px; min-height:50px; padding:4px 0; font-size:12px; line-height:1.2; }
  .tavern-side__item.is-active { background:rgba(var(--c-primary-rgb),.13); }
  .nav-line { display:block; width:20px; height:20px; }
  .tavern-side__icon,.tavern-side__badge { display:none; }
  .tavern-side__panel { overscroll-behavior:contain; padding-bottom:calc(18px + env(safe-area-inset-bottom)); }
  .tavern-side__section { min-width:0; }
}
@media (max-height:500px) and (pointer:coarse) {
  .tavern-side__item { flex-direction:row; min-height:42px; font-size:13px; }
  .nav-line { display:none; }
}
</style>
