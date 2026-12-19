/**
 * useStreaming — 封装流式发送:调 adapter.chat,逐 token 更新 store 最后一条 assistant 消息(打字机)。
 *
 * 重要:状态(generating/error/interrupted)为模块级单例,所有组件共享同一份。
 * 多个组件调用 useStreaming() 会拿到同一组 ref,保证 ChatView / MessageInput / Sidebar 状态同步。
 *
 * 微信专项:
 *  - AbortController 中断:用户点"停止"立即 abort fetch。
 *  - visibilitychange:微信切后台会冻结网络,fetch 可能无限挂起;恢复可见时若仍在生成,
 *    模块级监听主动 abort,避免 generating 永远为 true(已生成内容保留,可重取)。
 */
import { ref } from 'vue';
import { prepareHelpers } from '../helper/bridge';
import type { ChatMessage } from '@minist/shared';
import { getAdapter, type ChatStreamHandle } from '../adapters';
import { useConfigStore } from '../store/config';
import { useChatStore, metaOf } from '../store/chat';
import { useCharactersStore } from '../store/characters';
import { useWorldInfoStore } from '../store/worldinfo';
import { usePresetsStore, type StPresetRecord } from '../store/presets';
import { parseRegexScripts, runRegexChain, type RegexScript } from '../utils/regex';
import { replyTool, cleanReply, compileOracle, stripComments } from '../utils/meow';
import { normalizeUserName, substituteMacros, historyMacros } from '../utils/macros';
import { arrangeMessages, fitMessages, chatVariables, expandVariables } from '../utils/presetRequest';
import { buildMessages, estimateTokens } from '@minist/core';

// ── 模块级共享状态(所有 useStreaming() 调用共用)─────────────────────
const generating = ref(false);
const error = ref('');
const interrupted = ref(false);
let handle: ChatStreamHandle | null = null;
let preparing = false;

// 微信 iOS 后台冻结网络时,流式 fetch 可能无限挂起。模块级单监听:后台时记录时间戳,
// 恢复可见时若已后台较久(≥5s,典型为微信冻结;桌面快速切 tab 不受影响)且仍在生成则主动 abort,
// 避免 generating 永远为 true。已生成内容保留,用户可重取。
let hiddenAt = 0;
function onVisibility(): void {
  if (document.hidden) {
    if (generating.value) hiddenAt = Date.now();
  } else if (hiddenAt && Date.now() - hiddenAt >= 5000) {
    hiddenAt = 0;
    handle?.abort();
  } else {
    hiddenAt = 0;
  }
}
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', onVisibility);
  // dev HMR:卸载旧模块时移除监听,避免叠加注册(生产构建无 import.meta.hot)
  if (import.meta.hot) {
    import.meta.hot.dispose(() => document.removeEventListener('visibilitychange', onVisibility));
  }
}

export function useStreaming() {
  const configStore = useConfigStore();
  const chatStore = useChatStore();
  const charactersStore = useCharactersStore();
  const worldInfoStore = useWorldInfoStore();
  const presetsStore = usePresetsStore();

  /** 正则来源链:global → 卡内 scoped → 激活预设。 */
  function collectScripts(): RegexScript[] {
    const ext = charactersStore.current?.card?.data?.extensions as
      | Record<string, unknown>
      | undefined;
    return [
      ...presetsStore.globalRegex,
      ...parseRegexScripts(ext?.regex_scripts ?? []),
      ...(presetsStore.activePreset?.regexScripts ?? []),
    ];
  }

  function generationOptions(ap: StPresetRecord | null, continuation = false) {
    const cfg = configStore.config;
    const sampling = ap?.sampling;
    return {
      replyTool: !continuation && ap?.settings?.tool && ap.settings.mode === 'theater'
        ? replyTool([...ap.pre, ...ap.post]) : undefined,
      top_p: sampling?.top_p,
      frequency_penalty: sampling?.frequency_penalty,
      presence_penalty: sampling?.presence_penalty,
      temperature: sampling?.temperature ?? cfg.temperature,
      maxTokens: (ap?.settings?.localLimits ? undefined : sampling?.max_tokens) ?? cfg.maxTokens,
      stream: cfg.stream !== false,
    };
  }

  /** 构造发给 LLM 的 messages(人物卡 + 历史 + 世界书 + 预设注入 + 提示词侧正则)。
   *  continuation=true 用于「续写」:把末尾那条未写完的 assistant 留在整个 messages 最后,
   *  否则预设的 post 注入会插到它后面,prefill 就失效了。 */
  async function buildRequestMessages(
    history: ChatMessage[],
    opts: { continuation?: boolean } = {},
  ): Promise<ChatMessage[]> {
    const session = chatStore.activeSessionId;
    const helperVars = await prepareHelpers();
    if (session !== chatStore.activeSessionId) throw new Error('会话已切换，请重新发送');
    const card = charactersStore.current?.card;
    if (!card) {
      throw new Error('未选中人物卡,请先导入或选择一个角色');
    }
    // 世界书 = 自建全局书 + 角色卡内嵌 character_book(store.book 已合并)
    const ap = presetsStore.activePreset;
    const sections = new Map([['dialogueExamples', card.data.mes_example ?? '']]);
    const base = buildMessages({
      card, history, worldInfo: worldInfoStore.book,
      takeSection: ap?.sections?.length ? (id, text) => {
        if (!ap.sections?.includes(id)) return false;
        sections.set(id, text);
        return true;
      } : undefined,
    });
    const preset = ap?.settings?.mode === 'chat'
      ? { ...ap, pre: ap.pre.filter(x => x.section), post: ap.post.filter(x => x.section), depth: [] }
      : ap;
    const lines = arrangeMessages(base, preset, opts.continuation, sections);
    if (ap?.settings) compileOracle(lines, ap.settings, opts.continuation);
    const vars = chatVariables(history, chatStore.activeSession?.variables);
    for (const [k, v] of helperVars) vars.set(k, v);
    const macros = { char: card.data.name, user: normalizeUserName(configStore.config.userName) };
    const scripts = collectScripts();
    for (const line of lines) {
      const m = line.message;
      const fixed = line.history === undefined;
      const source = fixed ? stripComments(m.content) : m.content;
      let content = expandVariables(substituteMacros(source, macros), vars, fixed, ap?.adapterValues);
      if (fixed) content = historyMacros(content, history);
      if (scripts.length && (m.role === 'user' || m.role === 'assistant')) {
        content = runRegexChain(content, scripts, {
          placement: m.role === 'user' ? 1 : 2,
          isMarkdown: false, isPrompt: true, depth: line.history ?? 0, macros,
        });
      }
      line.message = { ...m, content };
    }
    // 历史裁剪:总 token 超(上下文窗口 − 生成预算)才裁剪,正常对话走快路径零成本;
    // system 段(人物卡 + 世界书)实际大小动态计入预算,不再用拍脑袋的 reserve 常数。
    const limits = ap?.settings?.localLimits ? undefined : ap?.sampling;
    const rawCw = limits?.context_window ?? configStore.config.contextWindow;
    const ctxWindow = typeof rawCw === 'number' && Number.isFinite(rawCw) && rawCw > 0 ? rawCw : 32768;
    const genBudget = limits?.max_tokens ?? configStore.config.maxTokens ?? 1024;
    const limit = Math.max(0, ctxWindow - genBudget);
    return fitMessages(lines, limit, estimateTokens);
  }

  /** 把原始错误转成对用户友好的提示(重点:CORS/网络失败时给可操作建议)。 */
  function friendlyError(e: unknown): string {
    const raw = e instanceof Error ? e.message : String(e);
    const looksLikeNetwork =
      e instanceof TypeError || /failed to fetch|network|load failed|\bcors\b/i.test(raw);
    if (looksLikeNetwork) {
      if (configStore.effectiveBackend === 'direct') {
        return (
          `网络请求失败(很可能是浏览器跨域 CORS 被拦):${raw}\n` +
          `直连模式下部分厂商(如 OpenAI)不允许浏览器直接调用。建议:\n` +
          `① 换用支持跨域的厂商(DeepSeek / SiliconFlow / 智谱 等);\n` +
          `② 或在「设置」切换到 Cloudflare / 腾讯云 中转后端。`
        );
      }
      return `网络请求失败:${raw}\n请检查后端地址是否正确、后端是否在线。`;
    }
    return raw;
  }

  /**
   * 发送一条用户消息并流式生成回复。
   */
  async function send(text: string): Promise<void> {
    if (generating.value || preparing) return;
    error.value = '';
    interrupted.value = false;

    if (!configStore.canChat) {
      error.value =
        configStore.effectiveBackend === 'direct'
          ? '请在设置中填写当前供应商的 LLM 地址与模型'
          : '请在"设置"配置后端地址与密钥';
      return;
    }

    try {
      preparing = true;
      await chatStore.pushUser(text);
      const messagesForApi = await buildRequestMessages(chatStore.messages);
      const adapter = getAdapter(configStore.config);
      const ap = presetsStore.activePreset;
      handle = await adapter.chat(messagesForApi, generationOptions(ap));

      preparing = false;
      generating.value = true;
      chatStore.generating = true;
      const assistantIdx = chatStore.beginAssistant();
      await runStream(assistantIdx, ap);
    } catch (e) {
      preparing = false;
      generating.value = false;
      chatStore.generating = false;
      error.value = friendlyError(e);
    }
  }

  /** 把本次生成的统计写到消息上(气泡信息栏)。accumulate=true 时与已有统计累加(续写)。 */
  function recordMeta(assistantIdx: number, baseLen: number, ms: number, accumulate?: boolean): void {
    const m = chatStore.messages[assistantIdx];
    if (!m || m.role !== 'assistant') return;
    const sm = handle?.meta();
    const added = m.content.slice(baseLen);
    const prev = accumulate ? metaOf(m) : undefined;
    const real = sm?.completionTokens ?? null;
    chatStore.setMessageMeta(assistantIdx, {
      tokens: (prev?.tokens ?? 0) + (real ?? estimateTokens(added)),
      estimated: real == null || (prev?.estimated ?? false),
      reasoning: sm?.reasoningTokens ?? prev?.reasoning,
      model: configStore.config.model,
      ms: (prev?.ms ?? 0) + ms,
      finish: sm ? sm.finishReason : null,
    });
  }

  /** 公共流式循环:把 token 写入指定 assistant index,处理中断/断连。 */
  async function runStream(
    assistantIdx: number,
    snapshot: StPresetRecord | null,
    opts: { baseLen?: number; accumulate?: boolean } = {},
  ): Promise<void> {
    const baseLen = opts.baseLen ?? 0;
    const t0 = Date.now();
    try {
      for await (const tok of handle!.stream) {
        chatStore.appendAssistantToken(assistantIdx, tok);
      }
      const msg = chatStore.messages[assistantIdx];
      const meta = handle!.meta();
      const complete = !handle!.aborted() && (meta.finishReason === 'stop' || meta.finishReason === 'tool_calls' || (!meta.finishReason && meta.sawDone));
      if (snapshot?.settings && complete && msg) {
        msg.content = cleanReply(msg.content);
        if (msg.swipes && msg.swipeId !== undefined) msg.swipes[msg.swipeId] = msg.content;
      }
      recordMeta(assistantIdx, baseLen, Date.now() - t0, opts.accumulate);
      await chatStore.endAssistant();
      if (snapshot?.settings && complete && msg?.content.slice(baseLen).trim()) {
        try { await presetsStore.finishOracle(snapshot); }
        catch { error.value = '回复已保存，猫神菜单自动复位失败'; }
      }
    } catch (e) {
      recordMeta(assistantIdx, baseLen, Date.now() - t0, opts.accumulate);
      if (handle!.aborted()) {
        await chatStore.endAssistant();
      } else {
        interrupted.value = true;
        error.value = friendlyError(e);
        await chatStore.removeLastIfEmptyAssistant();
      }
    } finally {
      preparing = false;
      generating.value = false;
      chatStore.generating = false;
      handle = null;
    }
  }

  function stop(): void {
    handle?.abort();
  }

  /** 重取最后一条回复:在末尾 assistant 上新增 swipe(保留旧回复),流式写入新槽。 */
  async function regenerate(): Promise<void> {
    if (generating.value || preparing) return;
    error.value = '';
    interrupted.value = false;
    if (!configStore.canChat) {
      error.value = '请在"设置"配置后端地址与密钥';
      return;
    }
    // 末尾不是 assistant(中断后空消息被清掉 / 恢复出的会话以 user 结尾)时没有可挂 swipe 的旧回复,
    // 直接开一条新 assistant 消息;否则按钮会静默无反应,看起来像坏了。
    const swipeIdx = chatStore.beginAssistantSwipe();
    const idx = swipeIdx >= 0 ? swipeIdx : chatStore.beginAssistant();
    try {
      preparing = true;
      const messagesForApi = await buildRequestMessages(chatStore.messages);
      const adapter = getAdapter(configStore.config);
      const ap = presetsStore.activePreset;
      handle = await adapter.chat(messagesForApi, generationOptions(ap));
      preparing = false;
      generating.value = true;
      chatStore.generating = true;
      await runStream(idx, ap);
    } catch (e) {
      preparing = false;
      generating.value = false;
      chatStore.generating = false;
      error.value = friendlyError(e);
    }
  }

  /**
   * 续写:保留最后一条回复的已有内容,把它当作未写完的 assistant 前缀发回去,
   * 让模型接着往下写,新增内容直接追加到同一条(不新开 swipe)。
   * 用于回复被上游中途掐断的情况——重取是整条重来,续写是补完。
   */
  async function continueLast(): Promise<void> {
    if (generating.value || preparing) return;
    error.value = '';
    interrupted.value = false;
    if (!configStore.canChat) {
      error.value = '请在"设置"配置后端地址与密钥';
      return;
    }
    const idx = chatStore.messages.length - 1;
    const last = chatStore.messages[idx];
    if (!last || last.role !== 'assistant' || !last.content.trim()) {
      error.value = '最后一条不是可续写的回复(需要一条已有内容的 AI 消息)';
      return;
    }
    const baseLen = last.content.length;
    try {
      preparing = true;
      const messagesForApi = await buildRequestMessages(chatStore.messages, { continuation: true });
      const adapter = getAdapter(configStore.config);
      const ap = presetsStore.activePreset;
      handle = await adapter.chat(messagesForApi, generationOptions(ap, true));
      preparing = false;
      generating.value = true;
      chatStore.generating = true;
      await runStream(idx, ap, { baseLen, accumulate: true });
    } catch (e) {
      preparing = false;
      generating.value = false;
      chatStore.generating = false;
      error.value = friendlyError(e);
    }
  }

  function clearError(): void {
    error.value = '';
    interrupted.value = false;
  }

  return {
    generating,
    error,
    interrupted,
    send,
    stop,
    regenerate,
    continueLast,
    clearError,
  };
}
