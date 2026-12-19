<script setup lang="ts">
/**
 * SettingsPanel.vue — 后端配置 / 采样参数 / 数据管理。
 *
 *  - 后端切换:local / cloudflare / tencent / direct
 *  - apiBaseUrl / apiKey / model
 *  - crypto 开关(Base64 混淆)
 *  - temperature / maxTokens / stream
 *  - userId(同步分区键:可手动填回旧 ID,也可重新生成)
 *  - 清空本地 IndexedDB(危险操作,二次确认)
 *  - 导出 JSON 备份 / 从 JSON 恢复
 */
import { ref, computed, watch, onBeforeUnmount } from 'vue';
import { useConfigStore } from '../store/config';
import { useThemeStore } from '../store/theme';
import { clearAll, exportJson, replaceAll } from '../db/idb';
import { useCharactersStore } from '../store/characters';
import { useWorldInfoStore } from '../store/worldinfo';
import { useChatStore } from '../store/chat';
import type { BackendType, CloudBackend, ProviderProfile, SyncPayload } from '@minist/shared';
import { isCloudBackend, relayUrl } from '../adapters/connections';
import { getProviderModels } from '../adapters/models';

const config = useConfigStore();
const theme = useThemeStore();
const characters = useCharactersStore();
const worldinfo = useWorldInfoStore();
const chat = useChatStore();

const themeInput = ref<HTMLInputElement | null>(null);

async function onThemeChange(name: string): Promise<void> {
  await theme.setActive(name);
  message.value = name ? `已应用主题「${name}」` : '已恢复默认暖纸配色';
}

async function onThemeFile(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const rec = await theme.importTheme(JSON.parse(await file.text()));
    await theme.setActive(rec.name);
    message.value = `已导入并应用主题「${rec.name}」`;
  } catch (err) {
    message.value = '主题导入失败:' + (err instanceof Error ? err.message : String(err));
  }
}

const cfg = computed(() => config.config);
const backends: Array<{ value: 'local' | CloudBackend; label: string; hint: string }> = [
  { value: 'local', label: '本地直连', hint: '浏览器直接请求当前供应商。云同步在下方单独设置。' },
  { value: 'cloudflare', label: 'Cloudflare Worker', hint: '聊天由 Cloudflare Worker 转发。' },
  { value: 'tencent', label: '腾讯云 SCF', hint: '聊天由腾讯云 SCF 转发。' },
];

const relayBackend = computed(() => isCloudBackend(cfg.value.backend) ? cfg.value.backend : null);
const syncBackend = computed(() => cfg.value.cloudBackend ?? 'off');
const cloudLabels = { cloudflare: 'Cloudflare Worker', tencent: '腾讯云 SCF' };
const syncUrl = computed(() => isCloudBackend(syncBackend.value) ? cfg.value.cloudUrls?.[syncBackend.value] ?? '' : '');
const currentRelayUrl = computed(() => relayBackend.value ? relayUrl(cfg.value, relayBackend.value) : '');

async function updateCloudUrl(value: string): Promise<void> {
  if (!isCloudBackend(syncBackend.value)) return;
  await config.update({ cloudUrls: { ...cfg.value.cloudUrls, [syncBackend.value]: value.trim() } });
}
async function updateRelayUrl(value: string): Promise<void> {
  if (!relayBackend.value) return;
  await config.update({ relayUrls: { ...cfg.value.relayUrls, [relayBackend.value]: value.trim() } });
}

const providers = computed(() => cfg.value.providers ?? []);
const draft = ref<ProviderProfile | null>(null);
const savedDraft = computed(() => providers.value.find((p) => p.id === draft.value?.id));
const draftIsNew = computed(() => !!draft.value && !savedDraft.value);
const models = ref<string[]>([]);
const modelsMessage = ref('');
const loadingModels = ref(false);
let modelRequest: AbortController | undefined;

function clearModels(): void {
  modelRequest?.abort();
  modelRequest = undefined;
  loadingModels.value = false;
  models.value = [];
  modelsMessage.value = '';
}
watch(() => [draft.value?.id, draft.value?.baseUrl, draft.value?.apiKey], clearModels, { flush: 'sync' });
onBeforeUnmount(clearModels);

async function fetchModels(): Promise<void> {
  const d = draft.value;
  if (!d) return;
  clearModels();
  const request = new AbortController();
  modelRequest = request;
  loadingModels.value = true;
  const timeout = setTimeout(() => request.abort(), 12000);
  try {
    const names = await getProviderModels(d, request.signal);
    if (modelRequest !== request) return;
    models.value = names;
    modelsMessage.value = names.length ? '已获取 ' + names.length + ' 个模型' : '供应商没有返回可选模型，可手动填写';
  } catch (err) {
    if (modelRequest !== request) return;
    modelsMessage.value = request.signal.aborted
      ? '获取模型超时，可手动填写模型名'
      : err instanceof Error ? err.message : '获取模型失败';
  } finally {
    clearTimeout(timeout);
    if (modelRequest === request) {
      modelRequest = undefined;
      loadingModels.value = false;
    }
  }
}

function mayDiscardDraft(): boolean {
  const d = draft.value;
  const p = savedDraft.value;
  if (!d) return true;
  if (p ? d.name === p.name && d.baseUrl === p.baseUrl && d.apiKey === p.apiKey && d.defaultModel === p.defaultModel
    : !d.name && !d.baseUrl && !d.apiKey && !d.defaultModel) return true;
  return confirm('放弃当前供应商的未保存修改吗？');
}
function closeDraft(): void {
  if (mayDiscardDraft()) draft.value = null;
}
function newProvider(): void {
  if (!mayDiscardDraft()) return;
  draft.value = {
    id: typeof crypto.randomUUID === 'function' ? 'p_' + crypto.randomUUID() : 'p_' + Date.now().toString(36),
    name: '',
    baseUrl: '',
    apiKey: '',
    defaultModel: '',
  };
}
function editProvider(p: ProviderProfile): void {
  if (draft.value?.id === p.id || !mayDiscardDraft()) return;
  draft.value = { ...p };
}
async function saveDraft(activate: boolean): Promise<void> {
  const d = draft.value;
  if (!d) return;
  if (!d.name.trim()) {
    message.value = '请填写供应商名称';
    return;
  }
  await config.saveProvider({ ...d, name: d.name.trim(), baseUrl: d.baseUrl.trim(),
    apiKey: d.apiKey.trim(), defaultModel: d.defaultModel.trim() }, activate);
  draft.value = null;
  message.value = activate ? '供应商已保存并启用' : '供应商已保存';
}
async function deleteDraft(): Promise<void> {
  const d = draft.value;
  if (!d || draftIsNew.value) return;
  if (providers.value.length <= 1) {
    message.value = '至少保留一个供应商';
    return;
  }
  const current = d.id === cfg.value.activeProviderId;
  if (!confirm('删除供应商「' + d.name + '」？' + (current ? '会切换到列表中的另一个供应商。' : ''))) return;
  await config.removeProvider(d.id);
  draft.value = null;
  message.value = current ? '供应商已删除，当前使用 ' + (config.activeProvider?.name ?? '') : '供应商已删除';
}
async function onSwitch(id: string): Promise<void> {
  await config.switchProvider(id);
  message.value = '当前使用 ' + (config.activeProvider?.name ?? id);
}
async function onBackend(v: BackendType): Promise<void> {
  await config.update({ backend: v });
}

const message = ref('');

async function update<K extends keyof typeof cfg.value>(key: K, value: (typeof cfg.value)[K]): Promise<void> {
  await config.update({ [key]: value } as Partial<typeof cfg.value>);
}

async function regenUser(): Promise<void> {
  if (!confirm('重新生成用户 ID?云端同步分区会改变,旧数据需用旧 ID 拉取。')) return;
  await config.regenerateUserId();
  message.value = '用户 ID 已更新';
}

const userIdDraft = ref('');
// 配置是异步加载的,「重新生成」也会改值:始终以 store 为准回填草稿
watch(() => cfg.value.userId, (v) => { userIdDraft.value = v; }, { immediate: true });

async function saveUserId(): Promise<void> {
  if (!(await config.setUserId(userIdDraft.value))) {
    message.value = '用户 ID 非法:只能用字母/数字/-/_,长度 1–64';
    return;
  }
  userIdDraft.value = config.config.userId;
  message.value = `用户 ID 已保存为 ${config.config.userId}`;
}

async function clearLocal(): Promise<void> {
  if (!confirm('确定清空全部本地数据(角色/对话/世界书/配置)?此操作不可恢复!')) return;
  if (!confirm('再次确认:这将删除所有人物卡与对话历史。')) return;
  await clearAll();
  // 重置 store 状态
  characters.list = [];
  worldinfo.entries = [];
  chat.messages = [];
  message.value = '本地数据已清空,刷新页面后恢复默认配置';
}

async function exportBackup(): Promise<void> {
  const payload = await exportJson(cfg.value.userId);
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `minist-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  message.value = '备份已下载';
}

const restoreInput = ref<HTMLInputElement | null>(null);
function triggerRestore(): void {
  restoreInput.value?.click();
}
async function onRestore(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const text = await file.text();
    const payload = JSON.parse(text) as SyncPayload;
    if (typeof payload.version !== 'number' || !Array.isArray(payload.characters)) {
      throw new Error('备份文件格式不正确');
    }
    await replaceAll(payload);
    message.value = '恢复成功,刷新页面生效';
  } catch (err) {
    message.value = '恢复失败:' + (err instanceof Error ? err.message : String(err));
  }
}
</script>

<template>
  <div class="tavern-settings">
    <!-- 后端模式 -->
    <div class="tavern-settings__group">
      <label class="tavern-settings__label" for="minist-llm-transport">LLM 请求方式</label>
      <select
        class="tavern-settings__select"
        id="minist-llm-transport"
        :value="cfg.backend"
        @change="onBackend(($event.target as HTMLSelectElement).value as BackendType)"
      >
        <option v-for="b in backends" :key="b.value" :value="b.value">{{ b.label }}</option>
      </select>
      <p class="tavern-settings__hint">{{ backends.find((b) => b.value === cfg.backend)?.hint }}</p>
    </div>

    <!-- 供应商配置 -->
    <div class="tavern-settings__group">
      <label class="tavern-settings__label" for="minist-provider-active">当前供应商</label>
      <div class="tavern-settings__row">
        <select
          class="tavern-settings__select"
          id="minist-provider-active"
          :value="cfg.activeProviderId"
          @change="onSwitch(($event.target as HTMLSelectElement).value)"
        >
          <option v-for="p in providers" :key="p.id" :value="p.id">
            {{ p.name }}{{ p.defaultModel ? ` · ${p.defaultModel}` : '' }}
          </option>
        </select>
        <button class="tavern-settings__btn tavern-settings__btn--ghost" @click="newProvider">新建</button>
      </div>
      <details>
        <summary>管理供应商</summary>
        <div class="tavern-settings__presets">
          <button
            v-for="p in providers"
            :key="p.id"
            type="button"
            class="tavern-settings__preset"
            :class="{ 'is-active': p.id === cfg.activeProviderId }"
            @click="editProvider(p)"
          >编辑 {{ p.name }}{{ p.id === cfg.activeProviderId ? '（当前）' : '' }}</button>
        </div>
      </details>
      <p class="tavern-settings__hint">上方下拉只切换当前供应商；编辑不会自动启用其他供应商。</p>
    </div>

    <!-- 供应商编辑表单 -->
    <div v-if="draft" class="tavern-settings__group">
      <label class="tavern-settings__label">{{ draftIsNew ? '新建供应商' : `编辑供应商:${draft.name}` }}</label>
      <input
        class="tavern-settings__input"
        type="text"
        :value="draft.name"
        placeholder="名称,如 DeepSeek / 我的中转"
        @input="draft!.name = ($event.target as HTMLInputElement).value"
      />
      <input
        class="tavern-settings__input"
        type="text"
        :value="draft.baseUrl"
        placeholder="baseURL,如 https://api.deepseek.com(中转留空走 Worker 默认)"
        @input="draft!.baseUrl = ($event.target as HTMLInputElement).value"
      />
      <input
        class="tavern-settings__input"
        type="password"
        :value="draft.apiKey"
        placeholder="API Key（本地服务无需密钥时可留空）"
        @input="draft!.apiKey = ($event.target as HTMLInputElement).value"
      />
      <input
        class="tavern-settings__input"
        type="text"
        :value="draft.defaultModel"
        placeholder="默认模型,如 deepseek-chat"
        @input="draft!.defaultModel = ($event.target as HTMLInputElement).value"
      />
      <div class="tavern-settings__row">
        <button type="button" class="tavern-settings__btn tavern-settings__btn--ghost"
          :disabled="loadingModels || !draft.baseUrl.trim()" @click="fetchModels">
          {{ loadingModels ? '获取中…' : '获取模型' }}
        </button>
        <select v-if="models.length" class="tavern-settings__select" aria-label="选择获取到的模型"
          :value="models.includes(draft.defaultModel) ? draft.defaultModel : ''"
          @change="draft!.defaultModel = ($event.target as HTMLSelectElement).value">
          <option disabled value="">选择模型</option>
          <option v-for="model in models" :key="model" :value="model">{{ model }}</option>
        </select>
      </div>
      <p v-if="modelsMessage" class="tavern-settings__hint" role="status">{{ modelsMessage }}</p>
      <p class="tavern-settings__hint">模型列表直接向供应商获取。供应商不支持浏览器访问时，可手动输入模型名。</p>
      <div class="tavern-settings__row tavern-settings__provider-actions">
        <button class="tavern-settings__btn" @click="saveDraft(false)">保存</button>
        <button v-if="draft.id !== cfg.activeProviderId" class="tavern-settings__btn" @click="saveDraft(true)">保存并启用</button>
        <button class="tavern-settings__btn tavern-settings__btn--ghost" @click="closeDraft">取消</button>
        <button v-if="!draftIsNew && providers.length > 1" class="tavern-settings__btn tavern-settings__btn--danger" @click="deleteDraft">删除</button>
      </div>
    </div>

    <div v-if="relayBackend" class="tavern-settings__group">
      <label class="tavern-settings__label" for="minist-relay-url">{{ cloudLabels[relayBackend] }} 中转地址</label>
      <input id="minist-relay-url" class="tavern-settings__input" type="url" :value="currentRelayUrl"
        :placeholder="relayBackend === 'cloudflare' ? '与前端同一 Worker 托管时可留空' : 'https://你的 SCF 触发器地址'"
        @change="updateRelayUrl(($event.target as HTMLInputElement).value)" />
      <p class="tavern-settings__hint">只影响聊天。供应商地址留空时使用中转服务的默认上游。</p>
    </div>
    <div class="tavern-settings__group">
      <label class="tavern-settings__label" for="minist-sync-backend">云同步后端</label>
      <select id="minist-sync-backend" class="tavern-settings__select" :value="syncBackend"
        @change="update('cloudBackend', ($event.target as HTMLSelectElement).value as CloudBackend | 'off')">
        <option value="off">关闭云同步</option>
        <option value="cloudflare">Cloudflare Worker</option>
        <option value="tencent">腾讯云 SCF</option>
      </select>
      <template v-if="syncBackend !== 'off'">
        <label class="tavern-settings__label" for="minist-sync-url">云同步服务地址</label>
        <input id="minist-sync-url" class="tavern-settings__input" type="url" :value="syncUrl"
          :placeholder="syncBackend === 'cloudflare' ? '与前端同一 Worker 托管时可留空' : 'https://你的 SCF 触发器地址'"
          @change="updateCloudUrl(($event.target as HTMLInputElement).value)" />
      </template>
      <p class="tavern-settings__hint">只影响同步与云端图片，不改变 LLM 请求方式，也不会上传供应商密钥。</p>
    </div>

    <!-- crypto 开关 -->
    <div class="tavern-settings__group tavern-settings__row">
      <div>
        <label class="tavern-settings__label">Base64 混淆(crypto)</label>
        <p class="tavern-settings__hint">仅对经 Cloudflare Worker 或腾讯云 SCF 中转的 LLM 请求生效。</p>
      </div>
      <label class="tavern-settings__switch">
        <input type="checkbox" :checked="cfg.crypto" @change="update('crypto', ($event.target as HTMLInputElement).checked)" />
        <span></span>
      </label>
    </div>

    <!-- 流式 -->
    <div class="tavern-settings__group tavern-settings__row">
      <div>
        <label class="tavern-settings__label">流式输出</label>
        <p class="tavern-settings__hint">关闭后等完整回复一次性显示(部分 SCF 不支持流式时用)。</p>
      </div>
      <label class="tavern-settings__switch">
        <input type="checkbox" :checked="cfg.stream" @change="update('stream', ($event.target as HTMLInputElement).checked)" />
        <span></span>
      </label>
    </div>

    <!-- Markdown 段落渲染 -->
    <div class="tavern-settings__group tavern-settings__row">
      <div>
        <label class="tavern-settings__label">Markdown 段落渲染</label>
        <p class="tavern-settings__hint">
          对齐 ST:空行分段(p 段距 10px)、单换行 &lt;br&gt;、`---` 分隔线、**粗体**/*斜体*。
        </p>
      </div>
      <label class="tavern-settings__switch">
        <input
          type="checkbox"
          :checked="cfg.markdownRender !== false"
          @change="update('markdownRender', ($event.target as HTMLInputElement).checked)"
        />
        <span></span>
      </label>
    </div>

    <!-- 聊天字号 + 聊天区宽度 + 气泡宽度 -->
    <div class="tavern-settings__group">
      <label class="tavern-settings__label">聊天字号 ({{ cfg.chatFontSize ?? 16 }}px)</label>
      <input
        type="range"
        min="12"
        max="26"
        step="1"
        :value="cfg.chatFontSize ?? 16"
        @change="update('chatFontSize', parseInt(($event.target as HTMLInputElement).value, 10))"
      />
      <label class="tavern-settings__label" style="margin-top: 10px">
        聊天区宽度 ({{ cfg.chatAreaWidth ?? 100 }}% 视口)
      </label>
      <input
        type="range"
        min="40"
        max="100"
        step="1"
        :value="cfg.chatAreaWidth ?? 100"
        @change="update('chatAreaWidth', parseInt(($event.target as HTMLInputElement).value, 10))"
      />
      <label class="tavern-settings__label" style="margin-top: 10px">
        气泡宽度 ({{ cfg.chatBubbleWidth ?? 100 }}% 聊天区)
      </label>
      <input
        type="range"
        min="30"
        max="100"
        step="1"
        :value="cfg.chatBubbleWidth ?? 100"
        @change="update('chatBubbleWidth', parseInt(($event.target as HTMLInputElement).value, 10))"
      />
      <p class="tavern-settings__hint">
        聊天区宽度 = ST 的 chat_width（49% 即原版居中窄栏，桌面最大 1080px）。行高 1.75 对齐 ST 1.78；
        字号 ST 原版约 22px，桌面推荐 18–22、手机 16–18。
      </p>
    </div>

    <!-- 主题 -->
    <div class="tavern-settings__group">
      <label class="tavern-settings__label">主题</label>
      <div class="tavern-settings__row">
        <select
          class="tavern-settings__select"
          :value="cfg.activeThemeId ?? ''"
          @change="onThemeChange(($event.target as HTMLSelectElement).value)"
        >
          <option value="">默认(暖纸)</option>
          <option v-for="t in theme.all" :key="t.name" :value="t.name">
            {{ t.name }}{{ t.builtin ? '(内置)' : '' }}
          </option>
        </select>
        <button class="tavern-settings__btn" @click="themeInput?.click()">导入 ST 主题</button>
      </div>
      <input
        ref="themeInput"
        type="file"
        accept="application/json,.json"
        hidden
        @change="onThemeFile"
      />
      <p v-if="theme.active && !theme.active.builtin" class="tavern-settings__hint">
        已导入主题:
        <button class="tavern-settings__linkbtn" @click="theme.removeTheme(theme.active!.name)">删除</button>
      </p>
      <p class="tavern-settings__hint">
        取 ST 主题 JSON 的配色/气泡/圆角阴影/毛玻璃/气泡宽度;ST 自定义 CSS(内嵌字体等)不生效。
      </p>
    </div>

    <!-- temperature -->
    <div class="tavern-settings__group">
      <label class="tavern-settings__label">温度 ({{ cfg.temperature?.toFixed(2) }})</label>
      <input
        type="range"
        min="0"
        max="2"
        step="0.05"
        :value="cfg.temperature"
        @change="update('temperature', parseFloat(($event.target as HTMLInputElement).value))"
      />
    </div>

    <!-- maxTokens -->
    <div class="tavern-settings__group">
      <label class="tavern-settings__label">最大 token</label>
      <input
        class="tavern-settings__input"
        type="number"
        min="64"
        max="8192"
        :value="cfg.maxTokens"
        @change="update('maxTokens', parseInt(($event.target as HTMLInputElement).value, 10))"
      />
    </div>

    <!-- contextWindow -->
    <div class="tavern-settings__group">
      <label class="tavern-settings__label">上下文窗口(历史裁剪预算)</label>
      <input
        class="tavern-settings__input"
        type="number"
        min="2048"
        step="1024"
        :value="cfg.contextWindow"
        @change="update('contextWindow', Math.max(2048, parseInt(($event.target as HTMLInputElement).value, 10) || 32768))"
      />
      <p class="tavern-settings__hint">对话历史 token 超过此值会从最旧开始裁剪,防超长报错。默认 32768。</p>
    </div>

    <!-- 用户名(user 宏) -->
    <div class="tavern-settings__group">
      <label class="tavern-settings__label">我的名字(<span v-pre>{{user}}</span> 宏)</label>
      <input
        class="tavern-settings__input"
        :value="cfg.userName"
        placeholder="User"
        maxlength="32"
        @change="update('userName', ($event.target as HTMLInputElement).value.trim())"
      />
      <p class="tavern-settings__hint">
        开场白与卡内文本里的 <span v-pre>{{user}}</span> 会替换成这个名字,留空按 User 处理。
        消息存的是宏原文,所以改名后历史消息一起变。
      </p>
    </div>

    <!-- userId -->
    <div class="tavern-settings__group">
      <label class="tavern-settings__label">用户 ID(同步分区键)</label>
      <div class="tavern-settings__row">
        <input
          v-model="userIdDraft"
          class="tavern-settings__input tavern-settings__uid"
          spellcheck="false"
          autocomplete="off"
        />
        <button class="tavern-settings__btn" @click="saveUserId">保存</button>
        <button class="tavern-settings__btn tavern-settings__btn--ghost" @click="regenUser">重新生成</button>
      </div>
      <p class="tavern-settings__hint">
        <strong>Cloudflare 后端下云端分区取自 Access 登录身份</strong>(一个账号 = 一个分区),这里的 ID 不生效,
        可在「同步」页看到实际分区;未使用 Access 时，云端分区使用这个 ID，与 LLM 请求方式无关。
        那些模式下<strong>换设备/换浏览器恢复前,先把这里改成原设备的 ID 并保存</strong>,再去「同步 → 从云端恢复」。
        「重新生成」会切到一个全新的空分区(云端旧数据不会被删)。
      </p>
    </div>

    <!-- 数据管理 -->
    <div class="tavern-settings__group tavern-settings__danger">
      <label class="tavern-settings__label">数据管理</label>
      <div class="tavern-settings__row">
        <button class="tavern-settings__btn" @click="exportBackup">导出 JSON 备份</button>
        <button class="tavern-settings__btn tavern-settings__btn--ghost" @click="triggerRestore">从 JSON 恢复</button>
        <input ref="restoreInput" type="file" accept=".json,application/json" class="tavern-settings__hidden" @change="onRestore" />
      </div>
      <button class="tavern-settings__btn tavern-settings__btn--danger" @click="clearLocal">
        清空本地 IndexedDB
      </button>
    </div>

    <p v-if="message" class="tavern-settings__msg">{{ message }}</p>
  </div>
</template>

<style scoped>
.tavern-settings {
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.tavern-settings__group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.tavern-settings__row {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.tavern-settings__uid {
  flex: 1;
  min-width: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 13px;
}
.tavern-settings__label {
  font-size: 13px;
  color: var(--c-text-muted);
  font-weight: 500;
}
.tavern-settings__hint {
  margin: 0;
  font-size: 12px;
  color: var(--c-text-faint);
  line-height: 1.5;
}
.tavern-settings__input,
.tavern-settings__select {
  background: var(--c-surface);
  border: 1px solid var(--c-line-1);
  color: var(--c-text);
  border-radius: 8px;
  padding: 9px 12px;
  font-size: 14px;
  font-family: inherit;
  outline: none;
}
.tavern-settings__input:focus,
.tavern-settings__select:focus {
  border-color: rgba(var(--c-primary-rgb), 0.5);
}
.tavern-settings__input[type='range'] {
  padding: 0;
  background: transparent;
  border: none;
}
.tavern-settings__code {
  font-size: 12px;
  background: var(--c-surface);
  padding: 6px 10px;
  border-radius: 6px;
  color: var(--c-primary-2);
  flex: 1;
  overflow-x: auto;
}
.tavern-settings__btn {
  background: var(--c-primary);
  color: var(--c-on-primary);
  border: none;
  padding: 8px 14px;
  border-radius: 8px;
  font-size: 13px;
  cursor: pointer;
}
.tavern-settings__btn--ghost {
  background: transparent;
  border: 1px solid var(--c-line-2);
  color: var(--c-text-soft);
}
.tavern-settings__btn--danger {
  background: var(--c-danger);
  align-self: flex-start;
}
.tavern-settings__hidden {
  display: none;
}
.tavern-settings__linkbtn {
  background: transparent;
  border: none;
  color: var(--c-danger-text);
  font-size: 13px;
  cursor: pointer;
  padding: 0 4px;
  text-decoration: underline;
}
.tavern-settings__msg {
  font-size: 13px;
  color: #a5f3a0;
  margin: 0;
}
.tavern-settings__provider-actions { flex-wrap: wrap; }
.tavern-settings__presets {
  padding-top: 8px;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.tavern-settings__preset {
  background: var(--c-surface);
  border: 1px solid var(--c-line-2);
  color: var(--c-text-soft);
  padding: 7px 12px;
  border-radius: 999px;
  font-size: 13px;
  cursor: pointer;
  transition: all 0.15s;
}
.tavern-settings__preset:hover {
  border-color: rgba(var(--c-primary-rgb), 0.6);
  color: var(--c-on-primary);
}
.tavern-settings__preset.is-active {
  background: rgba(var(--c-primary-rgb), 0.2);
  border-color: var(--c-primary);
  color: var(--c-on-primary);
}
.tavern-settings__danger {
  padding: 14px;
  border: 1px solid rgba(239, 68, 68, 0.2);
  border-radius: 10px;
  background: rgba(239, 68, 68, 0.04);
  gap: 10px;
}
/* switch */
.tavern-settings__switch {
  position: relative;
  width: 42px;
  height: 24px;
  flex-shrink: 0;
  cursor: pointer;
}
.tavern-settings__switch input {
  opacity: 0;
  position: absolute;
  inset: 0;
  cursor: pointer;
}
.tavern-settings__switch span {
  position: absolute;
  inset: 0;
  background: var(--c-line-3);
  border-radius: 12px;
  transition: background 0.2s;
}
.tavern-settings__switch span::before {
  content: '';
  position: absolute;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--c-text);
  top: 3px;
  left: 3px;
  transition: transform 0.2s;
}
.tavern-settings__switch input:checked + span {
  background: var(--c-primary);
}
.tavern-settings__switch input:checked + span::before {
  transform: translateX(18px);
}
@media(max-width:768px), (max-height:500px) and (pointer:coarse) {
  .tavern-settings__row { display:flex; gap:8px; }
  .tavern-settings__row > select,.tavern-settings__row > input:not([type=file]) { flex:1 1 120px; min-width:0; }
  .tavern-settings__row > button { flex:none; }
  .tavern-settings__switch input { inset:-10px 0; height:44px; width:100%; margin:0; z-index:1; }
  .tavern-settings__preset { min-width:44px; }
}
</style>
