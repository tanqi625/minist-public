/**
 * 输入草稿 — 跨组件共享的消息输入框内容。
 * 剧情选项点击「注入到输入框」(原版 append-input 行为)通过它写入 MessageInput。
 */
import { ref } from 'vue';

const draft = ref('');

export function useInputDraft() {
  /** 追加注入(保留已输入内容),并请求聚焦输入框。 */
  function inject(text: string): void {
    const t = text.trim();
    if (!t) return;
    draft.value = draft.value.trim() ? `${draft.value}\n${t}` : t;
    window.dispatchEvent(new CustomEvent('minist-focus-input'));
  }
  return { draft, inject };
}