<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { computeEnabled, usePresetsStore } from '../store/presets';
import { useChatStore } from '../store/chat';
import { defaults, toggleOption } from '../utils/meow';

const store = usePresetsStore();
const chat = useChatStore();
const current = computed(() => store.activePreset);
const dialog = ref<HTMLDialogElement>();
const draft = ref({ ...defaults });
const changes = ref<Record<string, boolean>>({});
const enabled = computed(() => {
  const flags = current.value ? computeEnabled(current.value) : new Map<string, boolean>();
  for (const [id, on] of Object.entries(changes.value)) flags.set(id, on);
  return flags;
});
const busy = ref(false);
const error = ref('');
watch(current, () => dialog.value?.close());
function open() {
  draft.value = { ...defaults, ...current.value?.settings };
  changes.value = {};
  error.value = '';
  dialog.value?.showModal();
}
function toggle(id: string) {
  Object.assign(changes.value, toggleOption(current.value?.oracle ?? [], enabled.value, id));
}
async function save() {
  busy.value = true;
  try {
    await store.saveOracle({ ...draft.value }, changes.value);
    dialog.value?.close();
  } catch {
    error.value = '未能保存菜单，请重试';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div v-if="current?.oracle" class="oracle">
    <button class="launch" :class="{ marked: current.settings?.note || current.settings?.deepThink || current.settings?.mode === 'chat' }" :disabled="chat.generating" @click="open">
      <strong>猫神菜单</strong>
      <span>{{ current.settings?.mode === 'chat' ? '场外聊天' : '剧场模式' }}{{ current.settings?.deepThink ? ' · 深度' : '' }}{{ current.settings?.note ? ' · 有纸条' : '' }}　›</span>
    </button>
    <dialog ref="dialog" aria-label="猫神菜单">
      <header><strong>猫神菜单</strong><button aria-label="关闭" @click="dialog?.close()">关闭</button></header>
      <main>
        <div class="row">
          <button :aria-pressed="draft.mode === 'theater'" @click="draft.mode = 'theater'">剧场模式</button>
          <button :aria-pressed="draft.mode === 'chat'" @click="draft.mode = 'chat'">场外聊天</button>
        </div>
        <label v-if="draft.mode === 'chat'"><input v-model="draft.autoReturn" type="checkbox"> 回复一次后返回剧场</label>
        <label v-else><input v-model="draft.deepThink" type="checkbox"> 深度创作检查</label>
        <label v-if="draft.mode === 'theater'"><input v-model="draft.tool" type="checkbox"> 工具回复（需模型支持，完成后显示）</label>
        <label><input v-model="draft.localLimits" type="checkbox"> 使用酒馆设置中的上下文和最大输出</label>
        <p v-if="!draft.localLimits">预设上下文 {{ current.sampling.context_window ?? '默认' }} · 最大输出 {{ current.sampling.max_tokens ?? '默认' }}</p>
        <label>场外小纸条<textarea v-model="draft.note" rows="3" placeholder="仅在请求中附加，不插入聊天记录"></textarea></label>
        <label><input v-model="draft.autoClear" type="checkbox"> 回复成功后清空纸条</label>
        <p v-if="draft.mode === 'chat'">聊天模式暂停剧场要求，以下开关将在返回剧场后生效。</p>
        <section v-for="group in current.oracle" :key="group.label">
          <h4>{{ group.label }} <small>{{ group.single ? '单选' : '多选' }}</small></h4>
          <div class="row">
            <button v-for="o in group.options" :key="o.id" :aria-pressed="!!enabled.get(o.id)" @click="toggle(o.id)">{{ o.label }}</button>
          </div>
        </section>
        <p>默认使用文本回复，续写始终使用文本。不会执行预设脚本或上传调试日志。</p>
      </main>
      <footer><span role="alert">{{ error }}</span><button class="apply" :disabled="busy" @click="save">保存并应用</button></footer>
    </dialog>
  </div>
</template>

<style scoped>
.oracle { flex: none; color: var(--c-text); font-size: 14px; }
button, textarea { color: inherit; font: inherit; border: 1px solid var(--c-line-2); background: transparent; border-radius: 10px; padding: 9px 12px; }
button { cursor: pointer; text-align: left; overflow-wrap: anywhere; }
.launch, header, footer { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.launch { width: 100%; padding: 7px 14px; border: 0; border-radius: 0; border-bottom: 1px solid var(--c-line-1); font-size: 13px; }
.launch strong, small { color: var(--c-primary-2); }
dialog { margin: auto; width: min(480px, 94vw); padding: 0; max-height: 86vh; max-height: 86dvh; background: var(--c-surface); color: var(--c-text); border: 1px solid var(--c-line-2); border-radius: 18px; }
dialog[open] { display: flex; flex-direction: column; }
dialog::backdrop { background: rgba(0,0,0,.56); }
header, footer { padding: 12px 16px; flex: none; }
main { overflow: auto; overscroll-behavior: contain; padding: 12px 16px; border-block: 1px solid var(--c-line-1); }
.row { display: flex; gap: 6px; flex-wrap: wrap; }
label { display: block; margin: 12px 0; }
textarea { display: block; width: 100%; box-sizing: border-box; margin-top: 6px; }
section { border-top: 1px solid var(--c-line-1); margin-top: 16px; }
h4 { margin: 12px 0 8px; }
small, p { font-size: 12px; font-weight: normal; }
p { color: var(--c-text-muted); }
button[aria-pressed="true"], .apply { color: var(--c-on-primary); background: var(--c-primary); border-color: var(--c-primary); }
.launch { border:0; border-radius:10px; gap:8px; background:rgba(var(--c-primary-rgb),.10); min-height:42px; }
@media(max-width:768px), (max-height:500px) and (pointer:coarse) {
  .launch { min-height:44px; padding:0 10px; }
  .launch { position:relative; }
  .launch.marked::after { content:''; position:absolute; top:4px; right:5px; width:6px; height:6px; background:var(--c-primary); border-radius:50%; }
  .launch span { display:none; }
  dialog { width:100%; max-width:none; max-height:calc(var(--view-height,100dvh) - 12px - env(safe-area-inset-top)); border-radius:20px 20px 0 0; margin:auto 0 0; }
  footer { padding-bottom:calc(10px + env(safe-area-inset-bottom)); }
  header,footer { padding-block-start:8px; }
  button { min-height:44px; }
  label { display:block; line-height:1.6; }
}
</style>
