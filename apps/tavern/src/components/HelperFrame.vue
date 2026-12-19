<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import AdapterGroups from './AdapterGroups.vue';
import { useChatStore } from '../store/chat';
import { useCharactersStore } from '../store/characters';
import { useWorldInfoStore } from '../store/worldinfo';
import { useConfigStore } from '../store/config';
import { usePresetsStore, computeEnabled, layout } from '../store/presets';
import { useInputDraft } from '../composables/inputDraft';
import { frameDoc, registerSync, type Data, type HelperScript, type Saved } from '../helper/bridge';

const props = defineProps<{ script: HelperScript }>();
const chat = useChatStore();
const config = useConfigStore();
const chars = useCharactersStore();
const world = useWorldInfoStore();
const presets = usePresetsStore();
const { inject } = useInputDraft();
const running = ref(false);
const visible = ref(false);
const ready = ref(false);
const panel = ref<HTMLDialogElement>();
const panelOpen = ref(false);
const failed = ref(false);
const status = ref('');
let session = chat.activeSession;
const scriptKey = props.script.key;
const current = () => running.value && session && session.id === chat.activeSession?.id;
watch(() => props.script.source, () => { if (running.value) stop(); });
let port: MessagePort | undefined;
let unregister: (() => void) | undefined;
let saved: Saved = session?.helperData?.[scriptKey] ?? {};
let timer: ReturnType<typeof setTimeout>;
let seq = 0;
const pending = new Map<number, () => void>();
const rows = computed(() => chat.messages.filter(m => m.content).map((m, message_id) => ({
  message_id, role: m.role, message: m.content, name: m.role === 'user' ? config.config.userName || 'User' : chars.current?.card.data.name,
  swipe_id: m.swipeId ?? 0, is_hidden: false,
})));
const plain = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
function snapshot() {
  const rec = presets.activePreset;
  const { prompts, order } = layout(rec?.st ?? {});
  const flags = rec ? computeEnabled(rec) : new Map();
  const settings = rec?.settings;
  return plain({
    rows: rows.value,
    scriptData: props.script.data,
    names: { chatId: session?.id, characterId: chat.activeCharacterId, name1: config.config.userName || 'User', name2: chars.current?.card.data.name },
    entries: world.book.entries.map((e,i) => ({
      uid: i, name: e.comment, comment: e.comment, content: e.content, enabled: e.enabled !== false, key: e.key, keys: e.key,
      constant: e.constant, strategy: { type: e.constant ? 'constant' : 'selective', keys: e.key },
    })),
    preset: {
      preset_settings_openai: rec?.title || '',
      prompts, prompt_order: [{ character_id: 100001, order: order.map(e => ({ identifier: e.identifier, enabled: flags.get(e.identifier) ?? true })) }],
    },
    state: settings && { schema: 1, mode: settings.mode, chat: { autoReturn: settings.autoReturn },
      deepThink: settings.deepThink, note: { text: settings.note, autoClear: settings.autoClear } },
  });
}
function stop() {
  running.value = visible.value = ready.value = false;
  port?.close();
  port = undefined;
  unregister?.();
  clearTimeout(timer);
  if (session?.id === chat.activeSession?.id && session?.helperData?.[scriptKey]) void chat.persist().catch(() => { status.value = '助手变量保存失败'; });
  pending.forEach(done => done());
  pending.clear();
}
onBeforeUnmount(stop);
function start() {
  session = chat.activeSession;
  saved = session?.helperData?.[scriptKey] ?? {};
  if (!session || props.script.blocked) return;
  if (!confirm('仅开启你信任的脚本。它将读取当前聊天、世界书和预设，并可更新助手变量' +
    (props.script.preset ? '和预设开关' : '') + '。脚本在独立沙箱中运行，普通网络请求被禁用。切换会话后需重新开启。')) return;
  status.value = '';
  failed.value = false;
  visible.value = running.value = true;
}
function show(button = props.script.buttons[0]) {
  visible.value = true;
  port?.postMessage({ type: 'show', button });
}
function sync() {
  return new Promise<Data>((resolve, reject) => {
    const key = ++seq;
    const timeout = setTimeout(() => {
      pending.delete(key);
      reject(new Error('助手同步超时，请关闭或重启脚本'));
    }, 3500);
    pending.set(key, () => {
      clearTimeout(timeout);
      pending.delete(key);
      resolve(current() ? saved.chat ?? {} : {});
    });
    port?.postMessage({ rows: plain(rows.value), events: ['GENERATION_STARTED'], seq: key });
  });
}
let saveQueue = Promise.resolve();
function receive({ data: packet }: MessageEvent) {
  if (!current() || !packet || !session) return;
  const { type, data } = packet;
  if (type === 'synced') { pending.get(data)?.(); return; }
  if (type === 'ready') {
    ready.value = true;
    if (data?.phone || data?.menu || data?.gallery) show();
    else if (props.script.buttons.length) visible.value = false;
    return;
  }
  if (type === 'notice' && String(data).includes('恋人出租已就绪')) return;
  if (type === 'error') failed.value = true;
  if (type === 'error' || type === 'notice') { status.value = String(data).slice(0, 180); return; }
  if (type === 'hide') { visible.value = false; return; }
  if (type === 'draft' && typeof data === 'string' && data.length <= 32000 && visible.value) {
    inject(data);
    visible.value = false;
    status.value = '已填入草稿，请检查后发送';
    return;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return;
  if (type === 'variables') {
    let raw: string;
    try { raw = JSON.stringify(data); } catch { return; }
    if (raw.length > 2000000) { status.value = '助手变量超过容量限制'; return; }
    saved = JSON.parse(raw);
    if (!chat.activeSession) return;
    chat.activeSession.helperData = { ...chat.activeSession.helperData, [scriptKey]: saved };
    clearTimeout(timer);
    timer = setTimeout(() => { if (current()) chat.persist().catch(() => { status.value = '助手变量保存失败'; }); }, 150);
  }
  if (props.script.preset && visible.value && (type === 'flags' || type === 'settings')) {
    saveQueue = saveQueue.then(async () => {
      const rec = presets.activePreset;
      if (!current() || !rec?.settings) return;
      const next = { ...rec.settings };
      const changes: Record<string, boolean> = {};
      if (type === 'flags') {
        const flags = computeEnabled(rec);
        for (const [id, value] of Object.entries(data)) {
          if (flags.has(id) && typeof value === 'boolean' && flags.get(id) !== value) changes[id] = value;
        }
        if (!Object.keys(changes).length) return;
      } else {
        next.mode = data.mode === 'chat' ? 'chat' : 'theater';
        next.deepThink = !!data.deepThink;
        next.autoReturn = data.chat?.autoReturn !== false;
        next.autoClear = data.note?.autoClear !== false;
        next.note = typeof data.note?.text === 'string' ? data.note.text.slice(0, 16000) : '';
        if (JSON.stringify(next) === JSON.stringify(rec.settings)) return;
      }
      await presets.saveOracle(next, changes);
    }).catch(() => { status.value = '菜单保存失败'; });
  }
}
function load(event: Event) {
  if (port) { stop(); status.value = '脚本页面已跳转，已停止'; return; }
  if (!current()) { status.value = "会话已变更"; return; }
  const target = (event.target as HTMLIFrameElement).contentWindow;
  if (!target) return;
  const channel = new MessageChannel();
  port = channel.port1;
  port.onmessage = receive;
  unregister = registerSync(async () => {
    const result = await sync();
    await saveQueue;
    return result;
  });
  target.postMessage({ source: props.script.source, id: props.script.id, initial: snapshot(), saved: plain(saved) }, '*', [channel.port2]);
}
watch(() => chat.generating ? null : rows.value, (now, old) => {
  if (!port || !now) return;
  const events = !old ? ['MESSAGE_RECEIVED','GENERATION_ENDED'] :
    now.length < old.length ? ['MESSAGE_DELETED'] :
    now.length > old.length ? [now[now.length-1].role === 'user' ? 'MESSAGE_SENT' : 'MESSAGE_RECEIVED'] :
    [now.some((m,i) => m.swipe_id !== old[i]?.swipe_id) ? 'MESSAGE_SWIPED' : 'MESSAGE_EDITED'];
  port.postMessage({ rows: plain(now), events });
});
watch(() => presets.activePreset, () => {
  if (port) port.postMessage({ ...snapshot(), events: ['PRESET_CHANGED'] });
});
</script>

<template>
  <span class="helper" :class="{ running }">
    <span v-if="script.blocked" class="info">{{ script.name }} · 本地适配</span>
    <template v-else-if="script.nativePanel && presets.activePreset?.adapter">
      <button :disabled="chat.generating" @click="panelOpen = true; panel?.showModal()">开启 {{ script.name }}</button>
      <dialog ref="panel" @close="panelOpen = false" :aria-label="script.name" @click.self="panel?.close()">
        <header><strong>{{ presets.activePreset.adapter.title }}</strong><button @click="panel?.close()">完成</button></header>
        <main><AdapterGroups v-if="panelOpen" /></main>
      </dialog>
    </template>
    <span v-else-if="script.module" class="info">{{ script.name }} · 暂不支持外部模块</span>
    <button v-else-if="!running" :disabled="!session || chat.generating" @click="start">开启 {{ script.name }}</button>
    <template v-else>
      <button @click="show()">{{ script.name }} · {{ failed ? '脚本报错' : ready ? '运行中' : '启动中' }}</button>
      <button v-for="button in script.buttons.slice(1)" :key="button" @click="show(button)">{{ button }}</button>
      <button @click="stop">停止</button>
      <Teleport to="body">
        <div v-show="visible" class="helper-sheet">
          <header><strong>{{ script.name }}</strong><button @click="stop">停止脚本</button><button @click="visible = false">收起</button></header>
          <small v-if="status">{{ status }}</small>
          <iframe sandbox="allow-scripts" referrerpolicy="no-referrer" :title="script.name" :srcdoc="frameDoc" @load="load"></iframe>
        </div>
      </Teleport>
    </template>
    <small v-if="status && !visible">{{ status }}</small>
  </span>
</template>
<style scoped>
.helper,header { display:flex; align-items:center; gap:6px; flex-wrap:wrap; }
.info,small { font-size:12px; color:var(--c-text-muted); overflow-wrap:anywhere; }
button { font:inherit; font-size:13px; color:var(--c-text); background:var(--c-surface); border:1px solid var(--c-line-2); border-radius:9px; padding:6px 10px; cursor:pointer; }
.helper-sheet { position:fixed; inset:0; padding-top:env(safe-area-inset-top); z-index:10000; background:var(--c-surface); color:var(--c-text); display:flex; flex-direction:column; }
header,small { padding:6px 10px; }
strong { margin-right:auto; }
iframe { border:none; min-height:0; flex:1; width:100%; }
@media(max-width:768px), (max-height:500px) and (pointer:coarse) {
  .helper { min-width:0; }
  .helper button { overflow-wrap:anywhere; font-size:14px; }
  .helper.running button:first-child { color:var(--c-primary-2); border-color:var(--c-primary); }
}
dialog { width:min(560px,96vw); padding:0; border:1px solid var(--c-line-2); background:var(--c-surface); color:var(--c-text); border-radius:18px; max-height:calc(var(--view-height,100dvh) - 32px); }
dialog[open] { display:flex; flex-direction:column; }
dialog::backdrop { background:#0008; }
dialog header { justify-content:space-between; border-bottom:1px solid var(--c-line-1); padding:8px 14px; }
dialog main { overflow:auto; overscroll-behavior:contain; padding:12px 14px calc(14px + env(safe-area-inset-bottom)); }
dialog header button { min-height:42px; padding:0 15px; }
</style>
