<script setup lang="ts">
/**
 * ChatView.vue — 消息列表(气泡)+ 流式光标 + 自动滚动到底。
 *
 * assistant 流式生成时,末尾显示闪烁光标,生成完消失。
 * 中断后若 interrupted=true,显示"重取"按钮。
 */
import { ref, watch, nextTick, computed } from 'vue';
import { useChatStore, metaOf, type SwipeMessage } from '../store/chat';
import { useStreaming } from '../composables/useStreaming';
import { useCharactersStore } from '../store/characters';
import { usePresetsStore } from '../store/presets';
import { useConfigStore } from '../store/config';
import { useInputDraft } from '../composables/inputDraft';
import { useChatScroll } from '../composables/chatScroll';
import { useTts } from '../composables/useTts';
import { nativeScripts } from '../utils/meow';
import { parseRegexScripts } from '../utils/regex';
import { renderDisplay, type DisplayResult } from '../utils/display';
import { normalizeUserName } from '../utils/macros';

const chat = useChatStore();
const { generating, interrupted, error, regenerate, continueLast, send } = useStreaming();
const characters = useCharactersStore();
const presets = usePresetsStore();
const config = useConfigStore();

const { scroller, goBottom } = useChatScroll();

const messages = computed(() => chat.messages);

/** 显示管线缓存:流式期间只重算末条,历史命中缓存。 */
const displayCache = new Map<string, DisplayResult>();
const rendered = computed<DisplayResult[]>(() => {
  const ext = characters.current?.card?.data?.extensions as Record<string, unknown> | undefined;
  const oracle = !!presets.activePreset?.oracle;
  const bound = presets.activePreset?.regexScripts ?? [];
  const scripts = [
    ...presets.globalRegex,
    ...parseRegexScripts(ext?.regex_scripts ?? []),
    ...(oracle ? nativeScripts(bound) : bound),
  ];
  const userName = normalizeUserName(config.config.userName);
  const sig = scripts.map((s) => (s.id || s.scriptName) + (s.disabled ? '0' : '1')).join('|')
    + '|md' + (config.config.markdownRender !== false ? '1' : '0')
    + '|u' + userName + '|oracle' + oracle;
  const macros = { char: characters.current?.card?.data?.name ?? '', user: userName };
  const n = messages.value.length;
  return messages.value.map((m, i) => {
    if (m.role === 'system') {
      return { html: m.content.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>'), options: [], groups: [] };
    }
    const depth = n - 1 - i;
    const key = `${m.id}:${m.content.length}:${depth}:${sig}`;
    const hit = displayCache.get(key);
    if (hit) return hit;
    const res = renderDisplay(m.content, m.role, scripts, macros, depth, {
      oracle,
      markdown: config.config.markdownRender !== false,
    });
    if (displayCache.size > 300) displayCache.clear();
    displayCache.set(key, res);
    return res;
  });
});

/** 剧情选项:点击注入输入框(原版 append-input),不直接发送。 */
const { inject } = useInputDraft();
const customText = ref<Record<number, string>>({});
function injectOption(text: string | undefined, i?: number): void {
  if (!text || !text.trim()) return;
  inject(text);
  if (i !== undefined) customText.value = { ...customText.value, [i]: '' };
}

/** 原文/渲染切换:诊断「API 掉格式」还是「渲染问题」。 */
const rawView = ref<Record<string, boolean>>({});
const rawKey = (m: { id?: string }, i: number): string => m.id ?? `idx${i}`;
function toggleRaw(m: { id?: string }, i: number): void {
  const k = rawKey(m, i);
  rawView.value = { ...rawView.value, [k]: !rawView.value[k] };
}
function rawHtml(content: string): string {
  return content
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n/g, '<br>');
}

/** 语音朗读:念气泡原文(先清洗掉 Markdown/HTML),同一条再点则停。 */
const { supported: ttsSupported, speakingKey, errorKey, errorText, voiceLabel, speak, stop: stopTts } =
  useTts();
function toggleSpeak(m: { id?: string; content: string }, i: number): void {
  speak(rawKey(m, i), m.content);
}
/** 只在失败的那条气泡下显示原因(错误码 + 当时音色),便于分辨引擎问题还是选音问题。 */
function ttsErr(m: { id?: string }, i: number): string {
  return errorKey.value === rawKey(m, i) ? errorText.value : '';
}
// 切会话/分支后旧消息已不在屏幕上,别继续念
watch(() => chat.activeSessionId, stopTts);

/** 用户消息编辑。 */
const editingIndex = ref<number>(-1);
const editText = ref('');
function startEdit(i: number): void {
  editingIndex.value = i;
  editText.value = messages.value[i]?.content ?? '';
}
function cancelEdit(): void {
  editingIndex.value = -1;
}
async function saveEdit(i: number): Promise<void> {
  await chat.editUser(i, editText.value);
  editingIndex.value = -1;
}
function branch(i: number): void {
  void chat.branchFrom(i);
}
function swipeMsg(i: number, dir: -1 | 1): void {
  void chat.swipe(i, dir);
}

// 阅读旧消息时暂停自动跟随，输入区或键盘改变高度时保持底部锚点。
const following = ref(true);
function trackScroll() {
  const el = scroller.value;
  if (el) following.value = el.scrollHeight - el.scrollTop - el.clientHeight < 56;
}
function followLatest() {
  following.value = true;
  nextTick(() => goBottom(false));
}
watch(scroller, (el, _, cleanup) => {
  if (!el) return;
  followLatest();
  if (typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(() => { if (following.value) goBottom(false); });
  observer.observe(el);
  cleanup(() => observer.disconnect());
});
watch(() => chat.activeSessionId, followLatest);
watch(() => messages.value[messages.value.length - 1]?.content.length ?? 0, () => {
  if (following.value) nextTick(() => goBottom(false));
});
watch(() => messages.value.length, followLatest);

function onRegenerate(): void {
  void regenerate();
}
function onContinue(): void {
  void continueLast();
}

/** 气泡信息栏:token / 模型 / 用时。token 带 ~ 表示上游没给用量、按文本估算。 */
function tokLabel(m: SwipeMessage): string {
  const meta = metaOf(m);
  if (!meta || meta.tokens == null) return '';
  const think = meta.reasoning ? ` +${meta.reasoning}思考` : '';
  return `${meta.estimated ? '~' : ''}${meta.tokens}t${think}`;
}
function timeLabel(m: SwipeMessage): string {
  const ms = metaOf(m)?.ms;
  if (!ms) return '';
  if (ms < 1000) return `${ms}ms`;
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1)}s` : `${Math.floor(s / 60)}m${Math.round(s % 60)}s`;
}
/** 上游没有正常收尾(掐流 / 撞 max_tokens / 安全拦截 / 用户中断)→ 这条回复是不完整的。 */
function incomplete(m: SwipeMessage): boolean {
  const meta = metaOf(m);
  if (!meta) return false;
  const f = meta.finish;
  return f == null || f === 'length' || /safety|content_filter|moderation|flagged/i.test(f);
}
function incompleteHint(m: SwipeMessage): string {
  const f = metaOf(m)?.finish;
  if (f == null) return '上游没发结束帧就断了(内容安全拦截 / 链路中断 / 手动停止),回复不完整';
  if (f === 'length') return '撞到 max_tokens 上限被截断';
  return `上游以 ${f} 收尾,回复被安全策略拦断`;
}

/** 无角色时引导。 */
const emit = defineEmits<{ (event: 'characters'): void }>();
function goImport(): void { emit('characters'); }
</script>

<template>
  <div
    class="tavern-chat"
    :style="{
      '--chat-font': (config.config.chatFontSize ?? 16) + 'px',
      '--c-chat-width': (config.config.chatBubbleWidth ?? 49) + '%',
    }"
  >
    <div v-if="!characters.current" class="tavern-chat__empty">
      <div class="tavern-chat__empty-icon">🎭</div>
      <p class="tavern-chat__empty-text">尚未选择角色</p>
      <button class="tavern-chat__empty-btn" @click="goImport">导入人物卡</button>
    </div>

    <div v-else ref="scroller" class="tavern-chat__scroller" @scroll.passive="trackScroll">
      <div
        v-for="(m, i) in messages"
        :key="m.id"
        class="tavern-bubble"
        :class="`is-${m.role}`"
      >
        <div class="tavern-bubble__role">
          <span class="speaker">{{ m.role === 'user' ? '我' : m.role === 'assistant' ? (characters.current?.card.data?.name || 'AI') : '系统' }}</span>
          <span class="tavern-bubble__floor" :title="`第 ${i} 楼`">#{{ i }}</span>
          <span v-if="m.role === 'assistant' && metaOf(m)" class="tavern-bubble__meta">
            <span v-if="tokLabel(m)" class="tavern-bubble__meta-i" title="输出 token(~ 为估算;思考 token 不计入可见正文)">{{ tokLabel(m) }}</span>
            <span v-if="metaOf(m)?.model" class="tavern-bubble__meta-i tavern-bubble__meta-model" title="生成时使用的模型">{{ metaOf(m)?.model }}</span>
            <span v-if="timeLabel(m)" class="tavern-bubble__meta-i" title="本次生成耗时">{{ timeLabel(m) }}</span>
            <span
              v-if="incomplete(m)"
              class="tavern-bubble__meta-warn"
              :title="incompleteHint(m)"
            >⚠ 未收尾</span>
          </span>
          <button
            v-if="m.role !== 'system'"
            type="button"
            class="tavern-bubble__rawtoggle"
            @click="toggleRaw(m, i)"
          >{{ rawView[rawKey(m, i)] ? '渲染' : '原文' }}</button>
        </div>
        <div v-if="editingIndex === i" class="tavern-bubble__edit">
          <textarea v-model="editText" class="tavern-bubble__edit-ta" rows="4"></textarea>
          <div class="tavern-bubble__edit-row">
            <button type="button" class="tavern-bubble__act" @click="saveEdit(i)">保存</button>
            <button type="button" class="tavern-bubble__act" @click="cancelEdit">取消</button>
          </div>
        </div>
        <div v-else class="tavern-bubble__content">
          <div
            v-if="rawView[rawKey(m, i)]"
            class="tavern-bubble__rawtext"
            v-html="rawHtml(m.content)"
          ></div>
          <div v-else class="tavern-bubble__rendered" v-html="rendered[i].html"></div>
          <span
            v-if="generating && i === messages.length - 1 && m.role === 'assistant'"
            class="tavern-bubble__cursor"
          >▋</span>
        </div>
        <div v-if="!rawView[rawKey(m, i)] && rendered[i].groups.length" class="tavern-options">
          <div v-for="(g, gi) in rendered[i].groups" :key="gi" class="tavern-options__group">
            <div class="tavern-options__title">{{ g.question }}</div>
            <button
              v-for="(a, ai) in g.answers"
              :key="ai"
              type="button"
              class="tavern-options__item"
              @click="injectOption(a)"
            >
              <span class="tavern-options__num">{{ ai + 1 }}</span>
              <span class="tavern-options__text">{{ a }}</span>
              <span class="tavern-options__arrow">›</span>
            </button>
          </div>
        </div>
        <div v-if="!rawView[rawKey(m, i)] && rendered[i].options.length" class="tavern-options">
          <div class="tavern-options__title">剧情选项 · 点选填入草稿</div>
          <button
            v-for="(opt, oi) in rendered[i].options"
            :key="opt"
            type="button"
            class="tavern-options__item"
            @click="injectOption(opt)"
          >
            <span class="tavern-options__num">{{ oi + 1 }}</span>
            <span class="tavern-options__text">{{ opt }}</span>
            <span class="tavern-options__arrow">›</span>
          </button>
          <div class="tavern-options__custom">
            <input
              v-model="customText[i]"
              class="tavern-options__input"
              placeholder="自定义回答"
              @keyup.enter="injectOption(customText[i], i)"
            />
            <button type="button" class="tavern-options__confirm" @click="injectOption(customText[i], i)">确认</button>
          </div>
        </div>
        <div v-if="m.role !== 'system' && editingIndex !== i" class="tavern-bubble__actions">
          <template v-if="m.role === 'user'">
            <button type="button" class="tavern-bubble__act" @click="startEdit(i)">编辑</button>
            <button type="button" class="tavern-bubble__act" @click="branch(i)">分支</button>
          </template>
          <template v-else>
            <template v-if="m.swipes && m.swipes.length > 1">
              <button type="button" class="tavern-bubble__act" aria-label="上一个" @click="swipeMsg(i, -1)">‹</button>
              <span class="tavern-bubble__swipecount">{{ (m.swipeId ?? 0) + 1 }}/{{ m.swipes.length }}</span>
              <button type="button" class="tavern-bubble__act" aria-label="下一个" @click="swipeMsg(i, 1)">›</button>
            </template>
            <button type="button" class="tavern-bubble__act" @click="branch(i)">分支</button>
          </template>
          <button
            v-if="ttsSupported"
            type="button"
            class="tavern-bubble__act"
            :class="{ 'is-on': speakingKey === rawKey(m, i) }"
            :title="voiceLabel"
            @click="toggleSpeak(m, i)"
          >{{ speakingKey === rawKey(m, i) ? '■ 停止' : '🔊 朗读' }}</button>
        </div>
        <div v-if="ttsErr(m, i)" class="tavern-tts__err">朗读失败:{{ ttsErr(m, i) }}</div>
      </div>

      <!-- 中断提示 -->
      <div v-if="interrupted || error" class="tavern-chat__notice">
        <span>{{ error }}</span>
        <div class="tavern-chat__notice-acts">
          <button class="tavern-chat__retry" @click="onContinue">续写最后回复</button>
          <button class="tavern-chat__retry" @click="onRegenerate">重取最后回复</button>
        </div>
      </div>
    </div>
    <button v-if="!following && characters.current" class="jump-latest" @click="followLatest">↓ 最新消息</button>
  </div>
</template>

<style scoped>
.jump-latest {
  position:absolute; bottom:12px; left:50%; transform:translateX(-50%); min-height:42px;
  padding:0 16px; color:var(--c-text); border:1px solid var(--c-line-2); border-radius:24px;
  background:var(--c-surface); box-shadow:0 4px 16px #0002; cursor:pointer; z-index:3;
}
.tavern-chat {
  position:relative;
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: transparent;
}
.tavern-chat__empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  color: var(--c-text-faint);
}
.tavern-chat__empty-icon {
  font-size: 48px;
}
.tavern-chat__empty-text {
  margin: 0;
  font-size: 15px;
}
.tavern-chat__empty-btn {
  background: var(--c-primary);
  color: var(--c-on-primary);
  border: none;
  padding: 10px 20px;
  border-radius: 10px;
  font-size: 14px;
  cursor: pointer;
}
.tavern-chat__scroller {
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 16px 18px;
  padding-bottom: calc(20px + env(safe-area-inset-bottom));
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.tavern-bubble {
  /* 定宽(占满外壳,上限=气泡宽度):保证内部卡片 HTML 的百分比宽度/最大宽度有确定参照;
     内容用 fit-content 保持「气泡」外观,短消息自动收紧(卡内 width:max-content 不再撑破) */
  width: 100%;
  max-width: var(--c-chat-width, 100%);
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.tavern-bubble.is-user {
  align-self: flex-end;
  align-items: flex-end;
}
.tavern-bubble.is-assistant,
.tavern-bubble.is-system {
  align-self: flex-start;
  align-items: flex-start;
}
.tavern-bubble__role {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--c-text-faint);
  padding: 0 6px;
}
.tavern-bubble__floor {
  font-size: 11px;
  opacity: 0.8;
  font-variant-numeric: tabular-nums;
}
/* 楼层后的信息栏:token / 模型 / 用时 */
.tavern-bubble__meta {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  font-size: 10px;
  line-height: 15px;
  color: var(--c-text-faint);
  font-variant-numeric: tabular-nums;
}
.tavern-bubble__meta-i {
  background: var(--c-fill-1);
  border: 1px solid var(--c-line-1);
  border-radius: 999px;
  padding: 0 6px;
  white-space: nowrap;
}
.tavern-bubble__meta-model {
  max-width: 132px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.tavern-bubble__meta-warn {
  background: var(--c-warn-soft);
  border: 1px solid rgba(245, 158, 11, 0.35);
  color: var(--c-warn);
  border-radius: 999px;
  padding: 0 6px;
  white-space: nowrap;
  cursor: help;
}
.tavern-bubble__content {
  width: fit-content;
  max-width: 100%;
  padding: 12px 16px;
  border-radius: var(--c-radius, 14px);
  font-size: var(--chat-font, 16px);
  line-height: 1.75;
  word-break: break-word;
  overflow-wrap: anywhere;
  border: 1px solid var(--c-bubble-border);
  box-shadow: var(--c-bubble-shadow);
  backdrop-filter: blur(var(--c-blur));
  -webkit-backdrop-filter: blur(var(--c-blur));
}
/* 内容不得横向撑破气泡:媒体/表格/代码限宽,长串可断行 */
.tavern-bubble__content :deep(*:not(pre):not(.mv-code)) {
  max-width: 100%;
  /* 卡内/模型 HTML 常带 inline white-space:nowrap 或固定宽度,会把一行顶出屏幕 → 强制换行 */
  white-space: normal !important;
  overflow-wrap: anywhere;
}
.tavern-bubble__content :deep(img),
.tavern-bubble__content :deep(svg),
.tavern-bubble__content :deep(video),
.tavern-bubble__content :deep(canvas),
.tavern-bubble__content :deep(iframe) {
  max-width: 100%;
  height: auto;
}
.tavern-bubble__content :deep(table) {
  display: block;
  max-width: 100%;
  overflow-x: auto;
}
/* 预格式/代码块:保留换行与局部横向滚动(不撑破气泡) */
.tavern-bubble__content :deep(pre) {
  max-width: 100%;
  white-space: pre-wrap !important;
  overflow-wrap: anywhere;
  overflow-x: auto;
}
.tavern-options {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
  background: var(--c-fill-1);
  border: 1px solid rgba(var(--c-primary-rgb), 0.25);
  border-radius: 10px;
  padding: 8px;
}
.tavern-options__title {
  font-size: 12px;
  color: var(--c-primary-2);
  font-weight: 600;
}
.tavern-options__group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.tavern-options__group + .tavern-options__group {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--c-line-1);
}
.tavern-options__item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  text-align: left;
  background: var(--c-surface);
  border: 1px solid var(--c-line-2);
  border-radius: 8px;
  padding: 8px 10px;
  color: var(--c-text);
  font-size: calc(var(--chat-font, 16px) * 0.85);
  cursor: pointer;
}
.tavern-options__item:hover {
  border-color: rgba(var(--c-primary-rgb), 0.6);
}
.tavern-options__num {
  flex: none;
  width: 18px;
  height: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: rgba(var(--c-primary-rgb), 0.2);
  color: var(--c-primary-2);
  border-radius: 4px;
  font-size: 11px;
}
.tavern-options__text {
  flex: 1;
  min-width: 0;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.tavern-options__arrow {
  color: var(--c-text-faint);
}
.tavern-options__custom {
  display: flex;
  gap: 6px;
}
.tavern-options__input {
  flex: 1;
  background: var(--c-bg-1);
  border: 1px solid var(--c-line-2);
  color: var(--c-text);
  border-radius: 8px;
  padding: 7px 10px;
  font-size: 13px;
  outline: none;
}
.tavern-options__confirm {
  flex: none;
  background: var(--c-primary);
  color: var(--c-on-primary);
  border: none;
  border-radius: 8px;
  padding: 7px 14px;
  font-size: 13px;
  cursor: pointer;
}
.tavern-bubble__rawtoggle {
  background: transparent;
  border: 1px solid var(--c-line-2);
  color: var(--c-text-faint);
  font-size: 10px;
  padding: 1px 7px;
  border-radius: 999px;
  cursor: pointer;
}
.tavern-bubble__rawtoggle:hover {
  color: var(--c-text-soft);
}
.tavern-bubble__rendered {
  display: block;
  min-width: 0;
}
.tavern-bubble__rawtext {
  display: block;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  color: var(--c-text-muted);
  word-break: break-all;
}
.tavern-bubble__content :deep(.mv-panel) {
  margin: 0.6em 0;
  border: 1px solid var(--c-line-2);
  border-radius: 8px;
  padding: 6px 10px;
  background: var(--c-fill-1);
}
/* Markdown(ST 式):段落段距 10px,末段清零;分隔线/代码/强调 */
.tavern-bubble__content :deep(p) {
  margin: 0 0 10px;
}
.tavern-bubble__content :deep(p:last-child) {
  margin-bottom: 0;
}
.tavern-bubble__content :deep(hr) {
  border: none;
  border-top: 1px solid var(--c-line-2);
  margin: 14px 0;
}
.tavern-bubble__content :deep(code) {
  background: var(--c-fill-2);
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 0.92em;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
.tavern-bubble__content :deep(.mv-code) {
  background: var(--c-fill-1);
  border: 1px solid var(--c-line-1);
  border-radius: 8px;
  padding: 8px 10px;
  margin: 0 0 10px;
  overflow-x: auto;
  white-space: pre-wrap;
  font-size: 0.92em;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
.tavern-bubble__content :deep(ul),
.tavern-bubble__content :deep(ol) {
  margin: 0 0 10px;
  padding-left: 1.4em;
}
.tavern-bubble__content :deep(strong) {
  font-weight: 600;
}
.tavern-bubble__content :deep(em) {
  font-style: italic;
}
.tavern-bubble__content :deep(u) {
  text-decoration: underline;
}
.tavern-bubble__content :deep(del) {
  opacity: 0.7;
}
.tavern-bubble__content :deep(.mv-panel summary) {
  cursor: pointer;
  font-size: 13px;
  color: var(--c-primary-2);
}
.tavern-bubble__content :deep(.mv-panel__body) {
  margin-top: 6px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--c-text-soft);
}
.tavern-bubble__actions {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 4px;
  opacity: 0.55;
  transition: opacity 0.15s;
}
.tavern-bubble:hover .tavern-bubble__actions {
  opacity: 1;
}
.tavern-bubble__act {
  background: transparent;
  border: 1px solid var(--c-line-2);
  color: var(--c-text-muted);
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 999px;
  cursor: pointer;
}
.tavern-bubble__act:hover {
  color: var(--c-on-primary);
  border-color: rgba(var(--c-primary-rgb), 0.6);
}
.tavern-bubble__act.is-on {
  color: var(--c-primary-2);
  border-color: rgba(var(--c-primary-rgb), 0.7);
}
.tavern-tts__err {
  padding: 0 6px;
  font-size: 11px;
  line-height: 1.5;
  color: var(--c-warn);
  word-break: break-all;
}
.tavern-bubble__swipecount {
  font-size: 11px;
  color: var(--c-text-faint);
}
.tavern-bubble__edit {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
}
.tavern-bubble__edit-ta {
  background: var(--c-surface);
  border: 1px solid rgba(var(--c-primary-rgb), 0.5);
  color: var(--c-text);
  border-radius: 8px;
  padding: 8px 10px;
  font-size: 14px;
  font-family: inherit;
  resize: vertical;
  outline: none;
}
.tavern-bubble__edit-row {
  display: flex;
  gap: 6px;
}

/* 移动端:留白收紧但行高保持;气泡宽度设下限,避免竖屏被「桌面阅读宽度」压窄 */
@media (max-width: 768px) {
  .tavern-chat__scroller {
    padding: 12px 13px;
    gap: 14px;
  }
  .tavern-bubble {
    max-width: max(var(--c-chat-width, 100%), 94%);
  }
  .tavern-bubble__content {
    font-size: var(--chat-font, 16px);
    padding: 11px 14px;
    line-height: 1.75;
  }
  .tavern-bubble__role {
    font-size: 11px;
  }
}
.is-user .tavern-bubble__content {
  background: var(--c-bubble-user);
  color: var(--c-bubble-user-text);
  border-bottom-right-radius: 4px;
}
.is-assistant .tavern-bubble__content {
  background: var(--c-bubble-bot);
  color: var(--c-bubble-bot-text);
  border-bottom-left-radius: 4px;
}
.is-system .tavern-bubble__content {
  background: var(--c-fill-1);
  color: var(--c-text-muted);
  font-size: 13px;
  font-style: italic;
}
.tavern-bubble__cursor {
  display: inline-block;
  animation: tavern-blink 1s steps(2, start) infinite;
  color: var(--c-primary);
  margin-left: 1px;
}
@keyframes tavern-blink {
  to {
    visibility: hidden;
  }
}
.tavern-chat__notice {
  align-self: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--c-warn);
  padding: 10px;
  text-align: center;
}
.tavern-chat__notice-acts {
  display: flex;
  gap: 8px;
}
.tavern-chat__retry {
  background: var(--c-warn-soft);
  color: var(--c-warn);
  border: 1px solid rgba(245, 158, 11, 0.3);
  padding: 6px 14px;
  border-radius: 8px;
  font-size: 13px;
  cursor: pointer;
}
@media(max-width:768px), (max-height:500px) and (pointer:coarse) {
  .tavern-chat__scroller { padding:8px 12px 12px; gap:12px; overscroll-behavior:contain; }
  .tavern-bubble { flex:none; gap:3px; min-width:0; max-width:max(94%,var(--c-chat-width)); }
  .tavern-bubble__role { max-width:100%; color:var(--c-text-muted); padding:0 2px; font-size:12px; }
  .speaker { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; min-width:32px; }
  .tavern-bubble__meta { min-width:0; gap:3px; }
  .tavern-bubble__meta-model { max-width:23vw; }
  .tavern-bubble__rawtoggle { min-height:34px; min-width:44px; font-size:12px; border:0; color:var(--c-text-muted); flex:none; }
  .tavern-bubble__actions { max-width:100%; flex-wrap:wrap; opacity:1; gap:4px; padding:0; }
  .tavern-bubble__act { padding:0 9px; min-height:36px; min-width:44px; border:0; font-size:13px; border-radius:10px; }
  .tavern-bubble__act:active { background:var(--c-fill-2); }
  .tavern-options__item,.tavern-options__confirm,.tavern-chat__retry { min-height:44px; }
  .tavern-chat__empty { overflow:auto; min-height:0; gap:8px; }
  .tavern-chat__empty-btn { min-height:44px; }
  .tavern-chat__notice { overflow-wrap:anywhere; }
}
@media(max-height:420px) { .tavern-chat__empty-icon { display:none; } }
</style>
