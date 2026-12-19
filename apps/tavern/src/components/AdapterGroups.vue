<script setup lang="ts">
import { computed, ref } from 'vue';
import { useChatStore } from '../store/chat';
import { usePresetsStore, layout, expandGroupOptions, initialSelection, type AdapterOption } from '../store/presets';

const emit = defineEmits<{ (event: 'variables-changed', key: string, value: string): void }>();
const presets = usePresetsStore();
const chat = useChatStore();
const busy = ref(false);
let fieldWrite = Promise.resolve();
const error = ref('');
const groups = computed(() => {
  const rec = presets.activePreset;
  if (!rec?.adapter || !rec.st) return [];
  const { prompts, order } = layout(rec.st);
  return rec.adapter.groups.map(g => {
    const opts = expandGroupOptions(g, prompts, order);
    const fields = g.options.filter(o => o.variable_id && (o.type === 'var_input' || o.type === 'global_var_input'));
    return { g, opts, fields, selected: rec.selections?.[g.id] ?? initialSelection(g, opts, rec) };
  }).filter(row => row.opts.length || row.fields.length);
});

async function toggle(group: string, id: string) {
  const rec = presets.activePreset;
  if (!rec || busy.value) return;
  busy.value = true;
  error.value = '';
  try { await fieldWrite; await presets.setSelection(rec.name, group, id); }
  catch { error.value = '开关保存失败，请重试'; }
  finally { busy.value = false; }
}

function readField(field: AdapterOption) {
  const values = field.type === 'var_input' ? chat.activeSession?.variables : presets.activePreset?.adapterValues;
  return values?.[field.variable_id!] ?? '';
}
function queueField(field: AdapterOption, value: string) {
  fieldWrite = saveField(field, value);
}
async function saveField(field: AdapterOption, value: string) {
  const key = field.variable_id!;
  const session = chat.activeSession;
  const previous = session?.variables;
  error.value = '';
  try {
    if (field.type === 'global_var_input') await presets.saveAdapterValue(key, value);
    else if (session) {
      session.variables = { ...previous, [key]: value };
      await chat.persist();
      emit('variables-changed', key, value);
    }
  } catch {
    if (session && field.type === 'var_input') session.variables = previous;
    error.value = '输入值保存失败，请重试';
  }
}
</script>

<template>
  <div class="adapter">
    <p>{{ presets.activePreset?.adapter?.title }} · {{ groups.length }} 组 · 自动保存</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <section v-for="{ g, opts, fields, selected } in groups" :key="g.id" :data-group="g.id">
      <h4>{{ g.label }} <small>{{ g.mode === 'single' ? '单选' : '多选' }}</small></h4>
      <div class="choices">
        <button v-for="o in opts" :key="o.id" :aria-pressed="selected.includes(o.id!)"
          :disabled="busy" :title="o.description" @click="toggle(g.id, o.id!)">{{ o.label }}</button>
      </div>
      <label v-for="field in fields" :key="field.variable_id">
        {{ field.label }} · {{ field.type === 'var_input' ? '当前会话' : '当前预设' }}
        <input :value="readField(field)" :name="field.variable_id" :disabled="field.type === 'var_input' && !chat.activeSession"
          @change="queueField(field, ($event.target as HTMLInputElement).value)" @keydown.enter="($event.target as HTMLInputElement).blur()" />
      </label>
    </section>
    <p>使用预设内置分组。手动覆盖的提示词优先。外部脚本、自动总结和模型格式检测未运行。</p>
  </div>
</template>

<style scoped>
.adapter { display:grid; gap:12px; min-width:0; }
section { min-width:0; padding:12px; border:1px solid var(--c-line-1); border-radius:14px; }
h4 { margin:0 0 8px; font-size:15px; }
p,small,label { color:var(--c-text-muted); font-size:13px; line-height:1.6; margin:0; font-weight:400; }
small { margin-left:6px; }
.choices { display:flex; gap:7px; flex-wrap:wrap; }
button,input { border-radius:10px; background:var(--c-surface); color:var(--c-text); border:1px solid var(--c-line-2); padding:8px 11px; min-height:44px; font-size:14px; overflow-wrap:anywhere; }
button { cursor:pointer; }
button[aria-pressed=true] { background:var(--c-primary); color:var(--c-on-primary); border-color:var(--c-primary); }
label,input { display:block; margin-top:8px; width:100%; box-sizing:border-box; }
p[role=alert] { color:var(--c-danger-text); }
</style>
