<script setup lang="ts">
/**
 * MessageInput.vue — 输入区。
 *
 * 微信/移动专项:
 *  - 独立"发送"实体按钮(移动端禁用 Enter 发送,防误触换行)。
 *  - 桌面端:Enter 发送、Shift+Enter 换行。
 *  - 生成中:发送按钮变"停止"按钮(abort)。
 *  - "重取最后回复"按钮(删除末尾 assistant 重新生成)。
 *  - textarea 自适应高度(防输入框撑满屏幕)。
 */
import { watch, ref, nextTick, computed, onMounted, onUnmounted } from 'vue';
import { useStreaming } from '../composables/useStreaming';
import { useMobile } from '../composables/useMobile';
import { useConfigStore } from '../store/config';
import { useInputDraft } from '../composables/inputDraft';
import ChatMenu from './ChatMenu.vue';

const { generating, error, send, stop, regenerate } = useStreaming();
const { enableEnterToSend } = useMobile();
const config = useConfigStore();
const { draft: text } = useInputDraft();

const emit = defineEmits<{ (e: 'settings'): void }>();
const ta = ref<HTMLTextAreaElement | null>(null);

function focusInput(): void {
  ta.value?.focus({ preventScroll:true });
}
onMounted(() => {
  window.addEventListener('minist-focus-input', focusInput);
  autoResize();
});
watch(text, autoResize, { flush:'post' });
onUnmounted(() => window.removeEventListener('minist-focus-input', focusInput));

const canSend = computed(() => text.value.trim().length > 0 && !generating.value);
const needConfig = computed(() => !config.canChat);

async function doSend(): Promise<void> {
  if (!canSend.value) return;
  if (needConfig.value) { emit('settings'); return; }
  const t = text.value.trim();
  text.value = '';
  await nextTick();
  autoResize();
  await send(t);
}

function onKeydown(e: KeyboardEvent): void {
  if (!enableEnterToSend.value) return; // 移动端不响应 Enter 发送
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    void doSend();
  }
}

/** textarea 自适应高度(最多 5 行)。 */
function autoResize(): void {
  const el = ta.value;
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 140) + 'px';
}
</script>

<template>
  <div class="tavern-input">
    <div v-if="needConfig" class="tavern-input__warn">
      尚未连接模型 <button type="button" @click="emit('settings')">去设置 ›</button>
    </div>
    <div v-if="error && !generating" class="tavern-input__err">{{ error }}</div>

    <div class="tavern-input__row">
      <ChatMenu />
      <textarea
        ref="ta"
        v-model="text"
        class="tavern-input__ta"
        rows="1"
        aria-label="输入消息"
        :placeholder="generating ? '生成中…' : enableEnterToSend ? '输入消息，Shift + Enter 换行' : '输入消息…'"
        :disabled="generating"
        @keydown="onKeydown"
        @input="autoResize"
      />

      <button
        v-if="!generating"
        class="tavern-input__send"
        :disabled="!canSend"
        @click="doSend"
      >
        发送
      </button>
      <button v-else class="tavern-input__stop" @click="stop">停止</button>
    </div>

    <div class="tavern-input__toolbar">
      <button class="tavern-input__tool" :disabled="generating" @click="regenerate">
        ↻ 重取最后回复
      </button>
    </div>
  </div>
</template>

<style scoped>
.tavern-input {
  border-top: 1px solid var(--c-line-1);
  background: var(--c-bg-1);
  padding: 10px 12px;
  padding-bottom: calc(10px + env(safe-area-inset-bottom));
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.tavern-input__warn,
.tavern-input__err {
  font-size: 12px;
  padding: 6px 10px;
  border-radius: 8px;
}
.tavern-input__warn {
  background: var(--c-warn-soft);
  color: var(--c-warn);
}
.tavern-input__err {
  background: rgba(239, 68, 68, 0.1);
  color: var(--c-danger-text);
}
.tavern-input__row {
  display: flex;
  align-items: flex-end;
  gap: 8px;
}
.tavern-input__ta {
  flex: 1;
  resize: none;
  background: var(--c-surface);
  color: var(--c-text);
  border: 1px solid var(--c-line-1);
  border-radius: 12px;
  padding: 10px 12px;
  font-size: 15px;
  line-height: 1.5;
  font-family: inherit;
  max-height: 140px;
  outline: none;
  /* 禁用 iOS 缩放:字号 >= 16px */
}
.tavern-input__ta:focus {
  border-color: rgba(var(--c-primary-rgb), 0.5);
}
.tavern-input__send,
.tavern-input__stop {
  flex-shrink: 0;
  height: 42px;
  min-width: 64px;
  padding: 0 16px;
  border: none;
  border-radius: 12px;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
}
.tavern-input__send {
  background: var(--c-primary);
  color: var(--c-on-primary);
}
.tavern-input__send:disabled {
  background: var(--c-line-3);
  color: var(--c-text-faint);
  cursor: not-allowed;
}
.tavern-input__stop {
  background: var(--c-danger);
  color: var(--c-on-primary);
}
.tavern-input__toolbar {
  display: flex;
  gap: 8px;
}
.tavern-input__tool {
  background: transparent;
  border: 1px solid var(--c-line-2);
  color: var(--c-text-muted);
  font-size: 13px;
  padding: 5px 10px;
  border-radius: 8px;
  cursor: pointer;
}
.tavern-input__tool:disabled {
  opacity: 0.4;
}
.tavern-input__warn { display:flex; align-items:center; justify-content:space-between; }
.tavern-input__warn button { border:none; color:inherit; font-weight:600; background:none; min-height:34px; cursor:pointer; }
@media(max-width:768px), (max-height:500px) and (pointer:coarse) {
  .tavern-input { flex:none; padding:8px 10px calc(8px + env(safe-area-inset-bottom)); gap:5px; background:var(--c-surface); }
  .tavern-input__row { gap:7px; }
  .tavern-input__toolbar { display:none; }
  .tavern-input__warn { padding:0 10px; font-size:13px; }
  .tavern-input__err { max-height:15vh; overflow:auto; overflow-wrap:anywhere; }
  .tavern-input__ta { min-width:0; padding:9px 12px; min-height:44px; max-height:clamp(44px,calc(var(--view-height,100dvh) * .22),140px); border-radius:16px; background:var(--c-bg-0); }
  .tavern-input__send,.tavern-input__stop { min-width:60px; padding:0 12px; height:44px; border-radius:15px; }
  .tavern-input__send:disabled { background:var(--c-fill-2); color:var(--c-text-muted); }
  html.keyboard-up .tavern-input { padding-bottom:6px; }
}
</style>
