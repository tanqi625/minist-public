<script setup lang="ts">
/**
 * App.vue — minist 酒馆主壳(仿 SillyTavern 布局)。
 *
 * 布局:顶部导航条(品牌 + 面板标签 + 角色卡)+ 下方居中聊天外壳。
 * 聊天外壳宽度由「聊天区宽度」控制(ST chat_width 语义),默认全宽并居中(桌面最大 1080px);
 * 面板(角色/世界书/预设/图鉴/同步/设置)同样居中成列渲染。
 */
import { ref, computed, watch } from 'vue';
import Sidebar from './components/Sidebar.vue';
import HelperFrame from './components/HelperFrame.vue';
import { scriptsFor } from './helper/bridge';
import { usePresetsStore } from './store/presets';
import OracleMenu from './components/OracleMenu.vue';
import ChatView from './components/ChatView.vue';
import MessageInput from './components/MessageInput.vue';
import CharacterCard from './components/CharacterCard.vue';
import OnboardingOverlay from './components/OnboardingOverlay.vue';
import FloatingGallery from './components/FloatingGallery.vue';
import { useCharactersStore } from './store/characters';
import { useChatStore } from './store/chat';
import { useConfigStore } from './store/config';
import { useThemeStore } from './store/theme';

const characters = useCharactersStore();
const chat = useChatStore();
const config = useConfigStore();
const theme = useThemeStore();
const presets = usePresetsStore();
const helpers = computed(() => [
  ...scriptsFor(characters.current?.card.data.extensions, 'card:' + characters.currentId, false),
  ...scriptsFor(presets.activePreset?.st?.extensions, 'preset:' + presets.activePreset?.name, true),
]);

// 主题切换(含导入/删除)→ 重写 CSS 变量
watch(() => theme.active?.name ?? '', () => theme.applyActive());

type Panel = 'chat' | 'characters' | 'gallery' | 'presets' | 'worldinfo' | 'settings' | 'sync';
const activePanel = ref<Panel>('chat');

// 切换角色时加载该角色会话
watch(
  () => characters.currentId,
  async (id) => {
    if (id) await chat.loadSession(id);
  },
);

const toolsOpen = ref(false);
watch(() => chat.activeSessionId, () => { toolsOpen.value = false; });
function selectPanel(p: Panel): void {
  toolsOpen.value = false;
  activePanel.value = p;
}

// GitHub Pages 在线 demo 标识 + 引导横幅
const isDemo = computed(() => location.hostname.endsWith('github.io'));
const demoBannerDismissed = ref(localStorage.getItem('minist_demo_banner_dismissed') === '1');
function dismissBanner(): void {
  localStorage.setItem('minist_demo_banner_dismissed', '1');
  demoBannerDismissed.value = true;
}
/** 引导浮层"去设置"按钮。 */
function onSetup(): void {
  selectPanel('settings');
}

/** 聊天外壳宽度(占视口 %);配置即时生效。 */
const chatAreaStyle = computed(() => ({
  '--c-chat-area': (config.config.chatAreaWidth ?? 100) + '%',
}));
</script>

<template>
  <div class="tavern-app">
    <!-- GitHub Pages 在线 demo 横幅(仅 *.github.io 显示) -->
    <div v-if="isDemo && !demoBannerDismissed" class="tavern-demobanner">
      <span class="tavern-demobanner__text">🌐 在线 demo · 数据只存你的浏览器 · 填自己的 LLM Key 即可聊天</span>
      <a href="./platform/" target="_blank" rel="noopener" class="tavern-demobanner__link">部署到自己云 →</a>
      <button class="tavern-demobanner__close" aria-label="关闭" @click="dismissBanner">×</button>
    </div>

    <!-- 顶部导航条 -->
    <header class="tavern-topnav">
      <div class="tavern-topnav__brand" title="minist 酒馆">🍻</div>
      <Sidebar mode="nav" :active-panel="activePanel" @select-panel="selectPanel" />
    </header>

    <!-- 主区 -->
    <main class="tavern-main">
      <!-- 聊天:居中外壳(角色头 + 消息 + 输入) -->
      <div v-if="activePanel === 'chat'" class="tavern-shell" :style="chatAreaStyle">
        <header class="tavern-shell__head">
          <button class="switch-char" aria-label="切换角色" @click="selectPanel('characters')"><CharacterCard /></button>
          <OracleMenu />
          <button v-if="helpers.length && chat.activeSession" class="assist-toggle" aria-controls="helpers" :aria-expanded="toolsOpen" @click="toolsOpen = !toolsOpen">
            助手 <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m3 6 5 5 5-5"/></svg>
          </button>
        </header>
        <div v-if="helpers.length && chat.activeSession" id="helpers" class="assistant-tools" :class="{ expanded: toolsOpen }">
          <HelperFrame v-for="item in helpers" :key="chat.activeSession.id + ':' + item.key" :script="item" />
        </div>
        <ChatView @characters="selectPanel('characters')" />
        <MessageInput @settings="selectPanel('settings')" />
      </div>

      <!-- 其余面板:居中列 -->
      <div v-else :key="activePanel" class="tavern-panel">
        <Sidebar mode="full" :active-panel="activePanel" @select-panel="selectPanel" />
      </div>
    </main>

    <!-- 图鉴悬浮窗(仅聊天页显示,非模态可拖拽) -->
    <FloatingGallery v-if="activePanel === 'chat'" />

    <!-- 首次访问引导浮层 -->
    <OnboardingOverlay @setup="onSetup" />
  </div>
</template>

<style scoped>
.tavern-app {
  display: flex;
  flex-direction: column;
  height: 100vh;
  height: calc(var(--vh, 1vh) * 100);
  width: 100vw;
  background: var(--c-page);
  color: var(--c-text);
  overflow: hidden;
}
/* 顶部导航条(ST 式一排图标) */
.tavern-topnav {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  padding-top: calc(6px + env(safe-area-inset-top));
  background: var(--c-surface);
  border-bottom: 1px solid var(--c-line-1);
  flex-shrink: 0;
}
.tavern-topnav__brand {
  font-size: 17px;
  padding: 0 4px 0 2px;
  flex-shrink: 0;
}
/* 主区:内容居中 */
.tavern-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  padding: 10px 12px 0;
}
/* 聊天外壳:居中窄栏(桌面最大 1024px),圆角卡片 */
.assistant-tools { display:flex; flex-wrap:wrap; gap:6px; align-items:center; padding:4px 10px; max-height:18vh; overflow:auto; flex:none; }
.tavern-shell {
  width: min(var(--c-chat-area, 100%), 1024px);
  margin: 0 auto;
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--c-bg-0);
  border: 1px solid var(--c-line-1);
  border-bottom: none;
  border-radius: 14px 14px 0 0;
  overflow: hidden;
}
.tavern-shell__head {
  flex-shrink: 0;
  border-bottom: 1px solid var(--c-line-1);
  padding: 2px 6px;
}
/* 面板:同样居中成列 */
.tavern-panel {
  width: min(100%, 1024px);
  margin: 0 auto;
  flex: 1;
  overflow-y: auto;
  background: var(--c-surface);
  border: 1px solid var(--c-line-1);
  border-bottom: none;
  border-radius: 14px 14px 0 0;
  padding: 16px;
}
/* 移动端:全宽、去圆角,顶部导航横向滚动 */
@media (max-width: 768px) {
  .tavern-main {
    padding: 8px 8px 0;
  }
  .tavern-shell,
  .tavern-panel {
    width: 100%;
    border-radius: 12px 12px 0 0;
  }
  .tavern-panel {
    padding: 12px;
  }
}
/* 在线 demo 横幅 */
.tavern-demobanner {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 14px;
  background: linear-gradient(90deg, rgba(var(--c-primary-rgb), 0.18), rgba(var(--c-primary-rgb), 0.12));
  border-bottom: 1px solid rgba(var(--c-primary-rgb), 0.25);
  font-size: 12px;
  color: var(--c-text);
  flex-shrink: 0;
}
.tavern-demobanner__text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tavern-demobanner__link {
  color: var(--c-primary-2);
  text-decoration: none;
  white-space: nowrap;
  font-weight: 500;
}
.tavern-demobanner__link:hover {
  text-decoration: underline;
}
.tavern-demobanner__close {
  background: transparent;
  border: none;
  color: var(--c-text-muted);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 6px;
}
.tavern-demobanner__close:hover {
  background: var(--c-fill-2);
  color: var(--c-text);
}
.tavern-shell__head { display:flex; align-items:center; gap:6px; }
.switch-char { flex:1; min-width:0; text-align:left; background:none; border:0; padding:4px; cursor:pointer; }
.assist-toggle { display:none; }
@media (max-width:768px), (max-height:500px) and (pointer:coarse) {
  .tavern-app { position:fixed; inset:var(--view-top,0px) 0 auto; height:var(--view-height,100dvh); width:100%; padding-inline:env(safe-area-inset-left) env(safe-area-inset-right); }
  .tavern-topnav { padding:calc(3px + env(safe-area-inset-top)) 4px 3px; }
  .tavern-topnav__brand { display:none; }
  .tavern-main { padding:0; }
  .tavern-shell,.tavern-panel { width:100%; border:0; border-radius:0; }
  .tavern-panel { padding:12px 12px 0; min-height:0; overflow:hidden; }
  .tavern-shell__head { padding:4px 10px; background:var(--c-surface); }
  .switch-char { padding:4px 0; }
  .assist-toggle { display:flex; gap:3px; align-items:center; justify-content:center; background:var(--c-fill-1); color:var(--c-text); border:0; border-radius:12px; min-height:44px; font-size:13px; padding:0 10px; }
  .tavern-shell:has(.helper.running) .assist-toggle { box-shadow:inset 0 0 0 1px var(--c-primary); }
  .assist-toggle[aria-expanded=true] svg { transform:rotate(180deg); }
  .assistant-tools { background:var(--c-surface); padding:8px 12px; border-bottom:1px solid var(--c-line-1); max-height:32%; }
  .assistant-tools:not(.expanded) { display:none; }
  html.keyboard-up .tavern-app:has(.tavern-shell) .tavern-topnav { display:none; }
  html.keyboard-up .tavern-shell__head { padding-top:env(safe-area-inset-top); }
}
@media (max-height:430px) and (pointer:coarse) {
  .tavern-shell__head { padding-block:0; }
  html.keyboard-up .tavern-shell__head { display:none; }
}
</style>
