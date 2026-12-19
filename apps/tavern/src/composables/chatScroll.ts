/**
 * chatScroll — 消息滚动容器的跨组件句柄。
 *
 * 滚动容器在 ChatView 里,但「回到首楼 / 回到最新楼」的按钮在 ChatMenu(兄弟组件),
 * 用模块级 ref 共享元素,与 useStreaming 的模块级状态同一套路,避免层层 provide/inject。
 */
import { ref } from 'vue';

const scroller = ref<HTMLElement | null>(null);

export function useChatScroll() {
  /** 回到首楼(开场白)。 */
  function goTop(): void {
    scroller.value?.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /** 回到最新楼。流式追加 token 时不要 smooth,否则每帧排队动画会发飘。 */
  function goBottom(smooth = true): void {
    const el = scroller.value;
    if (!el) return;
    if (smooth) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    else el.scrollTop = el.scrollHeight;
  }

  return { scroller, goTop, goBottom };
}
