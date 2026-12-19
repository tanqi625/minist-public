<script setup lang="ts">
/**
 * ChatMenu.vue — 左下角聊天管理菜单(复现 ST 对话交互)。
 *
 * 开始新聊天 / 重新生成 / 续写 / 楼层跳转 / 管理聊天文件(新建·切换·导出·导入·删除分支)。
 * 非模态弹出,点外部关闭。
 */
import { ref, onMounted, onBeforeUnmount } from 'vue';
import { useChatStore } from '../store/chat';
import { useStreaming } from '../composables/useStreaming';
import { useChatScroll } from '../composables/chatScroll';
import { parseChatFile } from '../utils/st-chat';

const chat = useChatStore();
const { regenerate, continueLast, generating } = useStreaming();
const { goTop, goBottom } = useChatScroll();

const open = ref(false);
const manage = ref(false);
const importInput = ref<HTMLInputElement | null>(null);

function escapeMenu(event: KeyboardEvent) {
  if (open.value && event.key === 'Escape') close();
}
onMounted(() => window.addEventListener('keydown', escapeMenu));
onBeforeUnmount(() => window.removeEventListener('keydown', escapeMenu));
function toggle(): void {
  open.value = !open.value;
  if (!open.value) manage.value = false;
}
function close(): void {
  open.value = false;
  manage.value = false;
}

async function newChat(): Promise<void> {
  await chat.newSession();
  close();
}
async function doRegenerate(): Promise<void> {
  close();
  await regenerate();
}
async function doContinue(): Promise<void> {
  close();
  await continueLast();
}
function jumpTop(): void {
  close();
  goTop();
}
function jumpBottom(): void {
  close();
  goBottom();
}
async function switchTo(id: string): Promise<void> {
  await chat.switchSession(id);
  close();
}
async function removeSession(id: string): Promise<void> {
  if (!confirm('删除该聊天/分支?不可恢复(建议先导出)。')) return;
  await chat.deleteSession(id);
}
function exportCurrent(): void {
  const out = chat.exportSessionJsonl();
  if (!out) return;
  const blob = new Blob([out.text], { type: 'application/x-ndjson' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = out.filename;
  a.click();
  URL.revokeObjectURL(url);
}
async function onImport(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  const fallback = file.name.replace(/\.(jsonl|json)$/i, '');
  try {
    const parsed = parseChatFile(await file.text(), fallback);
    if (!parsed?.messages.length) {
      alert('导入失败:未识别到消息(支持 ST .jsonl / .json 与本站旧版导出的 JSON)');
      return;
    }
    await chat.importSession(parsed);
    close();
    alert(`已导入 ${parsed.messages.length} 条(会话名:${parsed.name ?? '导入'})。\n注:支持简单会话变量，未导入 MVU 对象和推理内容;请确保导入的是当前选中角色的记录。`);
  } catch {
    alert('导入失败:文件读取或解析出错');
  }
}
</script>

<template>
  <div class="chatmenu">
    <button type="button" class="chatmenu__fab" aria-label="聊天管理" title="聊天管理" @click="toggle" :aria-expanded="open"><svg viewBox="0 0 24 24" width="23" height="23" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none" aria-hidden="true"><path d="M5 12h14M12 5v14"/></svg></button>
    <div v-if="open" class="chatmenu__mask" @click="close"></div>

    <div v-if="open" class="chatmenu__pop" role="dialog" aria-label="聊天管理">
      <div class="chatmenu__mobile-title"><strong>{{ manage ? '聊天文件' : '聊天管理' }}</strong><button aria-label="关闭聊天管理" @click="close">×</button></div>
      <template v-if="!manage">
        <button type="button" class="chatmenu__item" :disabled="generating" @click="newChat">＋ 开始新聊天</button>
        <button type="button" class="chatmenu__item" :disabled="generating" @click="doRegenerate">↻ 重新生成</button>
        <button
          type="button"
          class="chatmenu__item"
          :disabled="generating"
          title="保留已有内容,让模型接着写完最后一条回复(适合被上游掐断的半截回复)"
          @click="doContinue"
        >✎ 续写最后回复</button>
        <button type="button" class="chatmenu__item" @click="jumpTop">⤒ 回到首楼(#0)</button>
        <button type="button" class="chatmenu__item" @click="jumpBottom">⤓ 回到最新楼</button>
        <button type="button" class="chatmenu__item" @click="manage = true">🗂 管理聊天文件</button>
      </template>
      <template v-else>
        <div class="chatmenu__head">
          <button type="button" class="chatmenu__back" @click="manage = false">‹ 返回</button>
          <span class="chatmenu__title">聊天文件</span>
        </div>
        <div class="chatmenu__list">
          <div v-for="s in chat.sessions" :key="s.id" class="chatmenu__row" :class="{ 'is-active': s.id === chat.activeSessionId }">
            <button type="button" class="chatmenu__name" @click="switchTo(s.id)">
              {{ s.name }}<span class="chatmenu__count">{{ s.messages.length }} 条</span>
            </button>
            <button type="button" class="chatmenu__del" aria-label="删除" @click="removeSession(s.id)">×</button>
          </div>
        </div>
        <div class="chatmenu__foot">
          <button type="button" class="chatmenu__item" :disabled="generating" @click="newChat">＋ 新建</button>
          <button type="button" class="chatmenu__item" title="导出为 SillyTavern 可直接 Import chat 的 .jsonl" @click="exportCurrent">⤓ 导出当前 (.jsonl)</button>
          <button type="button" class="chatmenu__item" @click="importInput?.click()">⤒ 导入(ST .jsonl / JSON)</button>
          <input ref="importInput" type="file" accept=".jsonl,.json,application/json,text/plain" class="chatmenu__hidden" @change="onImport" />
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.chatmenu {
  position: relative;
  flex: none;
}
.chatmenu__fab {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  border: 1px solid var(--c-line-2);
  background: var(--c-surface);
  color: var(--c-primary-2);
  font-size: 17px;
  cursor: pointer;
}
.chatmenu__fab:hover {
  border-color: rgba(var(--c-primary-rgb), 0.6);
}
.chatmenu__pop {
  position: absolute;
  bottom: calc(100% + 8px);
  left: 0;
  z-index: 40;
  min-width: 220px;
  max-width: 280px;
  background: var(--c-bg-2);
  border: 1px solid var(--c-line-2);
  border-radius: 12px;
  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.5);
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.chatmenu__item {
  display: block;
  width: 100%;
  text-align: left;
  background: transparent;
  border: none;
  color: var(--c-text);
  font-size: 13px;
  padding: 8px 10px;
  border-radius: 8px;
  cursor: pointer;
}
.chatmenu__item:hover {
  background: rgba(var(--c-primary-rgb), 0.16);
}
.chatmenu__item:disabled {
  color: var(--c-text-faint);
  cursor: default;
}
.chatmenu__head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 6px;
}
.chatmenu__back {
  background: transparent;
  border: none;
  color: var(--c-text-muted);
  cursor: pointer;
  font-size: 13px;
}
.chatmenu__title {
  font-size: 12px;
  color: var(--c-text-faint);
}
.chatmenu__list {
  max-height: 200px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.chatmenu__row {
  display: flex;
  align-items: center;
  gap: 4px;
  border-radius: 8px;
}
.chatmenu__row.is-active {
  background: rgba(var(--c-primary-rgb), 0.16);
}
.chatmenu__name {
  flex: 1;
  display: flex;
  justify-content: space-between;
  gap: 8px;
  background: transparent;
  border: none;
  color: var(--c-text);
  font-size: 13px;
  padding: 7px 10px;
  cursor: pointer;
  text-align: left;
}
.chatmenu__count {
  color: var(--c-text-faint);
  font-size: 11px;
}
.chatmenu__del {
  background: transparent;
  border: none;
  color: var(--c-text-faint);
  font-size: 15px;
  cursor: pointer;
  padding: 0 8px;
}
.chatmenu__del:hover {
  color: #f87171;
}
.chatmenu__foot {
  border-top: 1px solid var(--c-line-1);
  margin-top: 4px;
  padding-top: 4px;
}
.chatmenu__hidden {
  display: none;
}
.chatmenu__mobile-title { display:none; }
.chatmenu__fab { display:grid; place-items:center; }
.chatmenu__fab[aria-expanded=true] svg { transform:rotate(45deg); }
.chatmenu__mask { position:fixed; inset:0; z-index:39; }
.chatmenu__pop { overflow:auto; max-height:calc(var(--view-height,100dvh) - 110px); overscroll-behavior:contain; }
@media(max-width:768px), (max-height:500px) and (pointer:coarse) {
  .chatmenu__mobile-title { display:flex; align-items:center; justify-content:space-between; padding-left:10px; }
  .chatmenu__mobile-title button { border:0; background:none; color:var(--c-text-muted); font-size:24px; height:44px; width:44px; }
  .chatmenu__title { display:none; }
  .chatmenu__mask { background:rgba(15,18,22,.32); z-index:900; }
  .chatmenu__fab { width:44px; height:44px; }
  .chatmenu__pop { position:fixed; z-index:901; top:calc(var(--view-top,0px) + var(--view-height,100dvh)); bottom:auto; left:50%; transform:translate(-50%,-100%); width:100%; max-width:520px; padding:10px max(14px,env(safe-area-inset-left)) calc(12px + env(safe-area-inset-bottom)) max(14px,env(safe-area-inset-right)); border-radius:22px 22px 0 0; background:var(--c-surface); max-height:calc(var(--view-height,100dvh) - 30px); }
  .chatmenu__item,.chatmenu__back,.chatmenu__name,.chatmenu__del { min-height:44px; flex-shrink:0; font-size:15px; }
  .chatmenu__list { flex:none; }
  .chatmenu__del { min-width:44px; font-size:22px; }
  .chatmenu__pop::before { content:''; width:36px; height:4px; flex:none; margin:0 auto 6px; border-radius:4px; background:var(--c-line-2); }
}
</style>