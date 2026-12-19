<script setup lang="ts">
/**
 * PresetsPanel.vue — ST 聊天补全预设导入/激活 + 全局正则管理。
 *
 * 预设注入、助手配置、会话变量与手动覆盖。
 * 正则生效顺序:全局 → 卡内 scoped → 激活预设。
 */
import { ref, computed, watch } from 'vue';
import { usePresetsStore, sectionLabels, layout, computeEnabled } from '../store/presets';
import AdapterGroups from './AdapterGroups.vue';
import { useCharactersStore } from '../store/characters';
import { parseRegexScripts } from '../utils/regex';

import { useChatStore } from '../store/chat';
import { useWorldInfoStore } from '../store/worldinfo';
import { chatVariables, variableNames } from '../utils/presetRequest';

const chat = useChatStore();
const presets = usePresetsStore();
const characters = useCharactersStore();
const message = ref('');

const query = ref('');
const rows = computed(() => {
  const rec = presets.activePreset;
  if (!rec?.st) return [];
  const { order, prompts } = layout(rec.st);
  const enabled = computeEnabled(rec);
  const byId = new Map(prompts.map(p => [p.identifier, p]));
  let position = '历史前';
  return order.flatMap(({ identifier }) => {
    if (identifier === 'chatHistory') { position = '历史后'; return []; }
    const p = byId.get(identifier);
    if (!p) return [];
    const content = sectionLabels.get(identifier) || (typeof p.content === 'string' ? p.content.trim() : '');
    if (!content) return [];
    const name = p.name || identifier;
    if (!(name + content).toLowerCase().includes(query.value.toLowerCase().trim())) return [];
    return [{ id: identifier, name, content, enabled: enabled.get(identifier),
      manual: Object.hasOwnProperty.call(rec.overrides ?? {}, identifier),
      role: p.role || 'system', position: Number(p.injection_position) === 1 ? '深度 ' + (p.injection_depth ?? 4) : position }];
  });
});

const worldInfo = useWorldInfoStore();
const referenced = computed(() => {
  const p = presets.activePreset;
  return variableNames([
    ...worldInfo.book.entries.filter(e => e.enabled !== false).map(e => e.content),
    ...(p ? [...p.pre, ...p.post, ...(p.depth ?? [])].map(item => item.content) : []),
  ]);
});
const draft = ref(new Map<string, string>());
const newKey = ref('');
const keys = computed(() => [...new Set([...referenced.value, ...draft.value.keys()])]);
function addVariable() {
  const key = newKey.value.trim();
  if (key && !draft.value.has(key)) draft.value.set(key, '');
  newKey.value = '';
}
watch(() => chat.activeSession, session => {
  draft.value = new Map(Object.entries(session?.variables ?? {}));
  newKey.value = '';
}, { immediate: true });
const stateText = computed(() => chatVariables(chat.messages, chat.activeSession?.variables).get('状态文本'));
async function saveVariables() {
  const session = chat.activeSession;
  if (!session) return;
  const prev = session.variables;
  try {
    const vars = Object.fromEntries([...draft.value].filter(([, value]) => value !== ''));
    session.variables = vars;
    await chat.persist();
    message.value = '当前会话变量已保存';
  } catch (err) {
    session.variables = prev;
    message.value = String(err);
  }
}

const presetInput = ref<HTMLInputElement | null>(null);
const regexInput = ref<HTMLInputElement | null>(null);

const scopedCount = computed(() => {
  const ext = characters.current?.card?.data?.extensions as Record<string, unknown> | undefined;
  return parseRegexScripts(ext?.regex_scripts ?? []).length;
});

async function onPresetFile(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const json = JSON.parse(await file.text());
    if (!Array.isArray(json.prompts)) throw new Error('不是 ST 聊天补全预设(缺 prompts 数组)');
    const rec = await presets.importPreset(json, file.name.replace(/\.json$/i, ''));
    message.value = `已导入预设「${rec.title}」:注入 ${rec.pre.length + rec.post.length + (rec.depth?.length ?? 0)} 条,正则 ${rec.regexScripts.length} 条`;
  } catch (err) {
    message.value = '导入失败:' + (err instanceof Error ? err.message : String(err));
  }
}

async function onRegexFile(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const n = await presets.importGlobalRegex(JSON.parse(await file.text()));
    message.value = n ? `已导入 ${n} 条全局正则` : '文件里没有可识别的正则脚本';
  } catch (err) {
    message.value = '导入失败:' + (err instanceof Error ? err.message : String(err));
  }
}

async function activate(name: string | undefined): Promise<void> {
  await presets.activate(name);
  message.value = name ? '预设已激活' : '已停用预设';
}
async function removePreset(name: string): Promise<void> {
  if (!confirm('删除该预设?')) return;
  await presets.removePreset(name);
  message.value = '预设已删除';
}
async function removeRegex(id: string): Promise<void> {
  await presets.removeGlobal(id);
  message.value = '全局正则已删除';
}
</script>

<template>
  <div class="tavern-presets">
    <div class="tavern-presets__group">
      <label class="tavern-presets__label">聊天补全预设(ST 导入)</label>
      <div class="tavern-presets__row">
        <button class="tavern-presets__btn" @click="presetInput?.click()">导入预设 JSON</button>
        <button
          v-if="presets.activePreset"
          class="tavern-presets__btn tavern-presets__btn--ghost"
          @click="activate(undefined)"
        >停用当前预设</button>
        <input ref="presetInput" type="file" accept=".json,application/json" class="tavern-presets__hidden" @change="onPresetFile" />
      </div>
      <p v-if="!presets.list.length" class="tavern-presets__hint">
        尚未导入预设。导入后激活:采样参数覆盖设置,启用提示词按 prompt_order 注入(历史前/后),预设自带正则生效。
      </p>
      <div v-for="p in presets.list" :key="p.name" class="tavern-presets__item">
        <div class="tavern-presets__item-head">
          <span class="tavern-presets__name">{{ p.title }}</span>
          <span v-if="presets.activePreset?.name === p.name" class="tavern-presets__badge">激活</span>
        </div>
        <p v-if="p.oracle" class="tavern-presets__hint">已识别猫神菜单 · {{ p.oracle.length }} 组，激活后在聊天页打开</p>
        <p class="tavern-presets__hint">
          注入 {{ p.pre.length + p.post.length + (p.depth?.length ?? 0) }} 条 · 正则 {{ p.regexScripts.length }} 条 ·
          temp {{ p.sampling.temperature ?? '—' }} / max {{ p.sampling.max_tokens ?? '—' }}
        </p>
        <div class="tavern-presets__row">
          <button
            class="tavern-presets__btn tavern-presets__btn--ghost"
            @click="activate(presets.activePreset?.name === p.name ? undefined : p.name)"
          >{{ presets.activePreset?.name === p.name ? '停用' : '激活' }}</button>
          <button class="tavern-presets__btn tavern-presets__btn--danger" @click="removePreset(p.name)">删除</button>
        </div>
      </div>
    </div>

    <AdapterGroups v-if="presets.activePreset?.adapter" @variables-changed="(key, value) => draft.set(key, value)" />

    <details v-if="presets.activePreset?.st" class="tavern-presets__item">
      <summary>提示词顺序与开关 · {{ rows.length }} 条</summary>
      <div class="tavern-presets__group">
        <input v-model="query" type="search" placeholder="搜索名称或正文" aria-label="搜索提示词" />
        <button class="tavern-presets__btn tavern-presets__btn--ghost" @click="presets.resetPreset()">恢复预设默认开关和助手选择</button>
        <div v-for="r in rows" :key="r.id" class="tavern-presets__item">
          <label><input type="checkbox" :checked="r.enabled" @change="presets.togglePrompt(r.id)" /> {{ r.name }}</label>
          <details>
            <summary class="tavern-presets__hint">{{ r.position }} · {{ r.role }} {{ r.manual ? '· 手动覆盖' : '' }} · 查看正文</summary>
            <pre>{{ r.content }}</pre>
          </details>
        </div>
      </div>
    </details>

    <details v-if="chat.activeSession" class="tavern-presets__item">
      <summary>酒馆助手 · 当前会话变量</summary>
      <p class="tavern-presets__hint" v-pre>自动列出世界书和预设引用的变量。留空并保存可清除初始值。用 {{get_chat_variable::地点}} 或 {{getvar::地点}} 读取。卡内 JS 脚本不会执行。</p>
      <label v-for="key in keys" :key="key" class="tavern-presets__group">
        {{ key }}
        <textarea :value="draft.get(key) ?? ''" rows="2" placeholder="未设置"
          @input="draft.set(key, ($event.target as HTMLTextAreaElement).value)"></textarea>
      </label>
      <div class="tavern-presets__row">
        <input v-model="newKey" type="search" placeholder="新变量名" aria-label="新变量名" @keydown.enter.prevent="addVariable" />
        <button class="tavern-presets__btn tavern-presets__btn--ghost" @click="addVariable">添加变量</button>
      </div>
      <button class="tavern-presets__btn" @click="saveVariables">保存会话变量</button>
      <p class="tavern-presets__hint">状态文本会附加最近 20 段角色回复中的状态更新，最多 6000 字。仅记录变化，不计算余额或订单。</p>
      <pre v-if="stateText">{{ stateText }}</pre>
    </details>

    <div class="tavern-presets__group">
      <label class="tavern-presets__label">全局正则(对所有角色生效)</label>
      <div class="tavern-presets__row">
        <button class="tavern-presets__btn" @click="regexInput?.click()">导入正则 JSON</button>
        <input ref="regexInput" type="file" accept=".json,application/json" class="tavern-presets__hidden" @change="onRegexFile" />
      </div>
      <p class="tavern-presets__hint">
        当前角色卡内正则 {{ scopedCount }} 条(自动生效)。顺序:全局 → 卡内 → 预设。
        仅显示/仅提示词/深度过滤按 ST 语义执行。
      </p>
      <div v-for="s in presets.globalRegex" :key="s.id" class="tavern-presets__item">
        <div class="tavern-presets__item-head">
          <span class="tavern-presets__name" :class="{ 'is-off': s.disabled }">{{ s.scriptName }}</span>
          <span class="tavern-presets__badge">{{ s.markdownOnly ? '仅显示' : s.promptOnly ? '仅提示词' : '双端' }}</span>
        </div>
        <div class="tavern-presets__row">
          <button class="tavern-presets__btn tavern-presets__btn--ghost" @click="presets.toggleGlobal(s.id!)">
            {{ s.disabled ? '启用' : '停用' }}
          </button>
          <button class="tavern-presets__btn tavern-presets__btn--danger" @click="removeRegex(s.id!)">删除</button>
        </div>
      </div>
    </div>

    <p v-if="message" class="tavern-presets__msg">{{ message }}</p>
  </div>
</template>

<style scoped>
summary { cursor: pointer; padding: 6px 0; }
textarea, input[type="search"] {
  box-sizing: border-box; width: 100%; padding: 8px; border: 1px solid var(--c-line-2);
  border-radius: 8px; background: var(--c-surface); color: var(--c-text);
}
pre { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 16rem; overflow: auto; font-size: 12px; }

.tavern-presets {
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.tavern-presets__group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.tavern-presets__label {
  font-size: 13px;
  color: var(--c-text-muted);
  font-weight: 500;
}
.tavern-presets__hint {
  margin: 0;
  font-size: 12px;
  color: var(--c-text-faint);
  line-height: 1.5;
}
.tavern-presets__row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
.tavern-presets__btn {
  background: var(--c-primary);
  color: var(--c-on-primary);
  border: none;
  padding: 7px 12px;
  border-radius: 8px;
  font-size: 13px;
  cursor: pointer;
}
.tavern-presets__btn--ghost {
  background: transparent;
  border: 1px solid var(--c-line-2);
  color: var(--c-text-soft);
}
.tavern-presets__btn--danger {
  background: var(--c-danger);
}
.tavern-presets__hidden {
  display: none;
}
.tavern-presets__item {
  background: var(--c-surface);
  border: 1px solid var(--c-line-1);
  border-radius: 10px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.tavern-presets__item-head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.tavern-presets__name {
  font-size: 13px;
  color: var(--c-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tavern-presets__name.is-off {
  color: var(--c-text-faint);
  text-decoration: line-through;
}
.tavern-presets__badge {
  flex: none;
  font-size: 11px;
  color: var(--c-primary-2);
  background: rgba(var(--c-primary-rgb), 0.16);
  border: 1px solid rgba(var(--c-primary-rgb), 0.4);
  padding: 2px 8px;
  border-radius: 999px;
}
.tavern-presets__msg {
  font-size: 13px;
  color: #a5f3a0;
  margin: 0;
}
</style>