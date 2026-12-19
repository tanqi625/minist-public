/**
 * 聊天 store — 多聊天文件(会话/分支) + swipe(替代回复/开场白) + 持久化。
 *
 * 存储:IndexedDB chats store,以 characterId 为 key,值为 ChatRecord:
 *   { characterId, sessions: ChatSession[], activeSessionId, updatedAt }
 * 旧单会话记录({characterId,messages})与旧云端负载在读取时自动迁移。
 *
 * swipe 模型:assistant 消息可选 swipes:string[] + swipeId;content 始终镜像
 * swipes[swipeId],故提示词/显示/同步无需感知 swipe。开场白 = 首条 assistant 的
 * swipes([first_mes, ...alternate_greetings]),切换开场白即 swipe。
 * 分支 = 新建会话,复制截至某条消息(含)的历史。
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { ChatMessage } from '@minist/shared';
import { STORES, del, get, getAll, put } from '../db/idb';
import { safeFileName, toStJsonl } from '../utils/st-chat';
import { useCharactersStore } from './characters';
import { useConfigStore } from './config';

/** 一条生成回复的统计(气泡信息栏用)。 */
export interface MessageMeta {
  /** 输出 token:上游返回的真实值,或按文本估算(estimated=true)。 */
  tokens?: number;
  /** token 是否为估算值。 */
  estimated?: boolean;
  /** 思考 token(Gemini thinking 不计入可见输出)。 */
  reasoning?: number;
  /** 生成时用的模型名。 */
  model?: string;
  /** 本次生成耗时(ms)。 */
  ms?: number;
  /** 上游 finish_reason;缺失说明流被掐断。 */
  finish?: string | null;
}

/** 带 swipe 的消息。 */
export interface SwipeMessage extends ChatMessage {
  swipes?: string[];
  swipeId?: number;
  /** 每个 swipe 槽的生成统计,下标与 swipes 对齐(无 swipes 时只有 [0])。 */
  metas?: MessageMeta[];
}

/** 取消息当前 swipe 的生成统计。 */
export function metaOf(m: SwipeMessage | undefined): MessageMeta | undefined {
  if (!m?.metas?.length) return undefined;
  return m.metas[m.swipes ? (m.swipeId ?? 0) : 0];
}

/** 一个聊天文件(会话/分支)。 */
export interface ChatSession {
  helperData?: Record<string, import('../helper/bridge').Saved>;
  variables?: Record<string, string>;
  id: string;
  name: string;
  messages: SwipeMessage[];
  createdAt: number;
  updatedAt: number;
}

/** IndexedDB 中单角色的聊天工作区。 */
export interface ChatRecord {
  characterId: string;
  sessions: ChatSession[];
  activeSessionId: string;
  updatedAt: number;
}

function nextId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** 兼容旧单会话记录 / 旧云端负载。 */
function normalize(rec: ChatRecord & { messages?: SwipeMessage[] }): ChatRecord {
  if (Array.isArray(rec.sessions) && rec.sessions.length) {
    for (const s of rec.sessions) {
      s.messages = (s.messages ?? []).map((m) => (m.id ? m : { ...m, id: nextId() }));
    }
    if (!rec.sessions.some((s) => s.id === rec.activeSessionId)) {
      rec.activeSessionId = rec.sessions[0].id;
    }
    return rec;
  }
  const msgs = (rec.messages ?? []).map((m) => (m.id ? m : { ...m, id: nextId() }));
  const session: ChatSession = {
    id: nextId(),
    name: '聊天 1',
    messages: msgs,
    createdAt: rec.updatedAt ?? Date.now(),
    updatedAt: rec.updatedAt ?? Date.now(),
  };
  return {
    characterId: rec.characterId,
    sessions: [session],
    activeSessionId: session.id,
    updatedAt: rec.updatedAt ?? Date.now(),
  };
}

export const useChatStore = defineStore('chat', () => {
  /** 当前激活会话的消息列表(活引用,mutate 直接反映到 session)。 */
  const messages = ref<SwipeMessage[]>([]);
  const activeCharacterId = ref<string | null>(null);
  const allChats = ref<Map<string, ChatRecord>>(new Map());
  const generating = ref(false);
  const sessions = ref<ChatSession[]>([]);
  const activeSessionId = ref<string>('');

  const messageCount = computed(() => messages.value.length);
  const activeSession = computed(() => sessions.value.find((s) => s.id === activeSessionId.value) ?? null);

  function currentCard() {
    return useCharactersStore().list.find((c) => c.id === activeCharacterId.value)?.card;
  }

  /** 开场白消息:swipes = [first_mes, ...alternate_greetings]。 */
  function greetingMessage(): SwipeMessage | null {
    const data = currentCard()?.data;
    const first = data?.first_mes?.trim();
    if (!first) return null;
    const alts = (data?.alternate_greetings ?? []).map((g) => g.trim()).filter(Boolean);
    const swipes = [first, ...alts];
    return {
      id: nextId(),
      role: 'assistant',
      content: first,
      timestamp: Date.now(),
      swipes,
      swipeId: 0,
    };
  }

  /** 给已存在的首条开场白补 swipes(旧记录迁移)。 */
  function attachGreetings(rec: ChatRecord): void {
    const data = currentCard()?.data;
    const first = data?.first_mes?.trim();
    if (!first) return;
    for (const s of rec.sessions) {
      const m0 = s.messages[0];
      if (m0 && m0.role === 'assistant' && m0.content === first && !m0.swipes) {
        const alts = (data?.alternate_greetings ?? []).map((g) => g.trim()).filter(Boolean);
        if (alts.length) {
          m0.swipes = [first, ...alts];
          m0.swipeId = 0;
        }
      }
    }
  }

  function bind(rec: ChatRecord): void {
    sessions.value = rec.sessions;
    activeSessionId.value = rec.activeSessionId;
    const act = rec.sessions.find((s) => s.id === rec.activeSessionId) ?? rec.sessions[0];
    messages.value = act.messages;
  }

  async function load(): Promise<void> {
    const records = await getAll<ChatRecord>(STORES.chats);
    allChats.value = new Map(records.map((r) => [r.characterId, normalize(r)]));
    const characters = useCharactersStore();
    if (characters.currentId) await loadSession(characters.currentId);
  }

  async function loadSession(characterId: string): Promise<void> {
    activeCharacterId.value = characterId;
    let rec = allChats.value.get(characterId);
    if (!rec) {
      const raw = await get<ChatRecord>(STORES.chats, characterId);
      if (raw) {
        rec = normalize(raw);
        allChats.value.set(characterId, rec);
      }
    }
    if (rec) {
      attachGreetings(rec);
      bind(rec);
      return;
    }
    const greet = greetingMessage();
    const session: ChatSession = {
      id: nextId(),
      name: '聊天 1',
      messages: greet ? [greet] : [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    rec = { characterId, sessions: [session], activeSessionId: session.id, updatedAt: Date.now() };
    allChats.value.set(characterId, rec);
    bind(rec);
    await persist();
  }

  async function persist(): Promise<void> {
    const cid = activeCharacterId.value;
    if (!cid) return;
    const rec = allChats.value.get(cid);
    if (!rec) return;
    const act = rec.sessions.find((s) => s.id === activeSessionId.value);
    if (act) {
      act.messages = messages.value;
      act.updatedAt = Date.now();
    }
    rec.activeSessionId = activeSessionId.value;
    rec.updatedAt = Date.now();
    await put(STORES.chats, rec);
  }

  /** 新建聊天文件(带开场白)。 */
  async function newSession(name?: string): Promise<void> {
    const cid = activeCharacterId.value;
    if (!cid) return;
    const rec = allChats.value.get(cid);
    if (!rec) return;
    const greet = greetingMessage();
    const session: ChatSession = {
      id: nextId(),
      name: name ?? `聊天 ${rec.sessions.length + 1}`,
      messages: greet ? [greet] : [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    rec.sessions = [...rec.sessions, session];
    rec.activeSessionId = session.id;
    bind(rec);
    await persist();
  }

  async function switchSession(id: string): Promise<void> {
    const cid = activeCharacterId.value;
    const rec = cid ? allChats.value.get(cid) : undefined;
    if (!rec || !rec.sessions.some((s) => s.id === id)) return;
    rec.activeSessionId = id;
    bind(rec);
    await persist();
  }

  async function deleteSession(id: string): Promise<void> {
    const cid = activeCharacterId.value;
    const rec = cid ? allChats.value.get(cid) : undefined;
    if (!rec) return;
    rec.sessions = rec.sessions.filter((s) => s.id !== id);
    if (!rec.sessions.length) {
      const greet = greetingMessage();
      rec.sessions = [
        { id: nextId(), name: '聊天 1', messages: greet ? [greet] : [], createdAt: Date.now(), updatedAt: Date.now() },
      ];
    }
    if (!rec.sessions.some((s) => s.id === rec.activeSessionId)) {
      rec.activeSessionId = rec.sessions[0].id;
    }
    bind(rec);
    await persist();
  }

  async function renameSession(id: string, name: string): Promise<void> {
    const rec = activeCharacterId.value ? allChats.value.get(activeCharacterId.value) : undefined;
    const s = rec?.sessions.find((x) => x.id === id);
    if (!s) return;
    s.name = name;
    await persist();
  }

  /** 从第 index 条消息(含)创建分支会话。 */
  async function branchFrom(index: number): Promise<void> {
    const cid = activeCharacterId.value;
    const rec = cid ? allChats.value.get(cid) : undefined;
    if (!rec) return;
    const copied = clone(messages.value.slice(0, index + 1)).map((m) => ({ ...m, id: nextId() }));
    const session: ChatSession = {
      id: nextId(),
      name: `分支 ${rec.sessions.length + 1}`,
      variables: { ...activeSession.value?.variables },
      helperData: clone(activeSession.value?.helperData ?? {}),
      messages: copied,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    rec.sessions = [...rec.sessions, session];
    rec.activeSessionId = session.id;
    bind(rec);
    await persist();
  }

  /** 编辑用户消息。 */
  async function editUser(index: number, content: string): Promise<void> {
    const m = messages.value[index];
    if (!m || m.role !== 'user') return;
    m.content = content;
    await persist();
  }

  /** swipe 切换(dir=-1/1 或绝对 id)。开场白切换同此。 */
  async function swipe(index: number, dir: -1 | 1): Promise<void> {
    const m = messages.value[index];
    if (!m || !m.swipes || m.swipes.length < 2) return;
    const cur = m.swipeId ?? 0;
    const next = (cur + dir + m.swipes.length) % m.swipes.length;
    m.swipeId = next;
    m.content = m.swipes[next];
    await persist();
  }

  /** 导出当前会话(聊天文件)为 SillyTavern 可直接导入的 .jsonl。 */
  function exportSessionJsonl(): { filename: string; text: string } | null {
    const s = activeSession.value;
    if (!s) return null;
    const charName = currentCard()?.data?.name ?? '';
    const text = toStJsonl(
      { variables: s.variables, messages: clone(s.messages) },
      { charName, userName: useConfigStore().config.userName },
    );
    return { filename: `${safeFileName(charName || 'chat')}_${safeFileName(s.name)}.jsonl`, text };
  }

  /** 导入聊天文件为新会话。 */
  async function importSession(data: { variables?: Record<string, string>; name?: string; messages?: SwipeMessage[] }): Promise<void> {
    const cid = activeCharacterId.value;
    const rec = cid ? allChats.value.get(cid) : undefined;
    if (!rec || !Array.isArray(data.messages)) return;
    const msgs = clone(data.messages).map((m) => (m.id ? m : { ...m, id: nextId() }));
    const session: ChatSession = {
      id: nextId(),
      name: data.name ?? `导入 ${rec.sessions.length + 1}`,
      variables: data.variables && !Array.isArray(data.variables) && typeof data.variables === 'object'
        ? Object.fromEntries(Object.entries(data.variables).filter(([, v]) => typeof v === 'string')) : undefined,
      messages: msgs,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    rec.sessions = [...rec.sessions, session];
    rec.activeSessionId = session.id;
    bind(rec);
    await persist();
  }

  async function pushUser(text: string): Promise<void> {
    if (!text.trim()) return;
    messages.value = [
      ...messages.value,
      { id: nextId(), role: 'user', content: text, timestamp: Date.now() },
    ];
    await persist();
  }

  function beginAssistant(): number {
    messages.value = [
      ...messages.value,
      { id: nextId(), role: 'assistant', content: '', timestamp: Date.now(), swipes: [''], swipeId: 0 },
    ];
    return messages.value.length - 1;
  }

  /** 重取:在末尾 assistant 上新增一个 swipe 槽(保留旧回复),返回 index。 */
  function beginAssistantSwipe(): number {
    const idx = messages.value.length - 1;
    const m = messages.value[idx];
    if (!m || m.role !== 'assistant') return -1;
    if (!m.swipes) m.swipes = [m.content];
    m.swipes.push('');
    m.swipeId = m.swipes.length - 1;
    m.content = '';
    m.metas = m.swipes.map((_, i) => m.metas?.[i] ?? {});
    return idx;
  }

  function appendAssistantToken(index: number, token: string): void {
    const msg = messages.value[index];
    if (msg && msg.role === 'assistant') {
      msg.content += token;
      if (msg.swipes && msg.swipeId !== undefined) msg.swipes[msg.swipeId] = msg.content;
    }
  }

  /** 记录一条 assistant 回复的生成统计(写入当前 swipe 槽)。 */
  function setMessageMeta(index: number, meta: MessageMeta): void {
    const m = messages.value[index];
    if (!m || m.role !== 'assistant') return;
    const slot = m.swipes ? (m.swipeId ?? 0) : 0;
    const arr = m.metas ? [...m.metas] : [];
    arr[slot] = meta;
    m.metas = arr;
  }

  function setAssistantContent(index: number, content: string): void {    const arr = [...messages.value];
    if (arr[index] && arr[index].role === 'assistant') {
      const m = { ...arr[index], content };
      if (m.swipes && m.swipeId !== undefined) m.swipes = m.swipes.map((s, i) => (i === m.swipeId ? content : s));
      arr[index] = m;
      messages.value = arr;
    }
  }

  async function endAssistant(): Promise<void> {
    const m = messages.value[messages.value.length - 1];
    if (m && m.role === 'assistant' && m.swipes && m.swipes.length === 1) {
      delete m.swipes;
      delete m.swipeId;
    }
    await persist();
  }

  async function removeLastIfEmptyAssistant(): Promise<void> {
    const last = messages.value[messages.value.length - 1];
    if (last && last.role === 'assistant' && !last.content) {
      // 若该 swipe 槽为空且还有其他 swipe,回退到上一个而非删整条
      if (last.swipes && last.swipes.length > 1 && last.swipeId !== undefined) {
        last.swipes.splice(last.swipeId, 1);
        last.metas?.splice(last.swipeId, 1);
        last.swipeId = last.swipes.length - 1;
        last.content = last.swipes[last.swipeId];
      } else {
        messages.value = messages.value.slice(0, -1);
      }
      await persist();
    }
  }

  async function clearSession(characterId: string): Promise<void> {
    await del(STORES.chats, characterId);
    allChats.value.delete(characterId);
    if (activeCharacterId.value === characterId) {
      messages.value = [];
      sessions.value = [];
    }
  }

  function reset(): void {
    messages.value = [];
    sessions.value = [];
    activeCharacterId.value = null;
  }

  return {
    messages,
    activeCharacterId,
    messageCount,
    generating,
    sessions,
    activeSessionId,
    activeSession,
    load,
    loadSession,
    persist,
    newSession,
    switchSession,
    deleteSession,
    renameSession,
    branchFrom,
    editUser,
    swipe,
    exportSessionJsonl,
    importSession,
    pushUser,
    beginAssistant,
    beginAssistantSwipe,
    appendAssistantToken,
    setAssistantContent,
    setMessageMeta,
    endAssistant,
    removeLastIfEmptyAssistant,
    clearSession,
    reset,
  };
});