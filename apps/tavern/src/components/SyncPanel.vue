<script setup lang="ts">
/**
 * SyncPanel.vue — 云同步。
 *
 *  - 同步到云端:打包本地 IndexedDB → adapter.sync(payload)
 *  - 从云端恢复:adapter.pull() → replaceAll(payload)
 *  - 显示上次同步时间(本地 kv 记录)
 *
 * 同步使用独立的云端配置，与聊天直连或中转无关。
 */
import { ref, computed, watch } from 'vue';
import { useConfigStore } from '../store/config';
import { useCharactersStore } from '../store/characters';
import { loadAll, replaceAll, kvGet, kvPut } from '../db/idb';
import { getCloudAdapter } from '../adapters';
import { cloudConnection, cloudflareRequestBase, syncPreferences } from '../adapters/connections';
import type { MeInfo, SyncPayload } from '@minist/shared';
import type { LocalCharacter } from '../store/characters';

const config = useConfigStore();
const characters = useCharactersStore();

const syncing = ref(false);
const message = ref('');
const lastSync = ref<number | null>(null);
/** GET /api/me 回显:云端真正使用的分区(null = 还没问到)。 */
const me = ref<MeInfo | null>(null);
const KV_LAST_SYNC = 'lastSyncAt';

const connection = computed(() => cloudConnection(config.config));
const canSync = computed(() => config.loaded && !!connection.value);
const syncBackend = computed(() => config.config.cloudBackend ?? 'off');
const cloudLabel = computed(() => syncBackend.value === 'cloudflare' ? 'Cloudflare Worker'
  : syncBackend.value === 'tencent' ? '腾讯云 SCF' : '未配置');
const connectionKey = computed(() => {
  if (!canSync.value || !connection.value) return '';
  const { backend, url } = connection.value;
  const base = backend === 'cloudflare' ? cloudflareRequestBase(url, location.origin) : url;
  return JSON.stringify([backend, base, config.config.userId]);
});
const syncKey = computed(() => KV_LAST_SYNC + ':' + connectionKey.value);
let refreshRequest = 0;

/** 云端实际分区:Access 身份优先,问不到时退回本地 userId。 */
const cloudUid = computed(() => me.value?.uid ?? config.config.userId);
const uidSourceLabel = computed(() =>
  me.value ? (me.value.source === 'access' ? 'Access 身份' : '前端 ID') : canSync.value ? '身份未确认' : '未连接',
);

async function refreshMe(): Promise<void> {
  const sequence = ++refreshRequest;
  const adapter = canSync.value ? getCloudAdapter(config.config) : null;
  try {
    const result = adapter?.me ? await adapter.me() : null;
    if (sequence === refreshRequest) me.value = result;
  } catch {
    if (sequence === refreshRequest) me.value = null;
  }
}

watch(connectionKey, async (key) => {
  me.value = null;
  lastSync.value = null;
  const persistedKey = syncKey.value;
  const timestamp = key ? await kvGet<number>(persistedKey) : undefined;
  if (connectionKey.value === key) lastSync.value = timestamp ?? null;
  if (connectionKey.value === key) void refreshMe();
}, { immediate: true });

async function syncUp(): Promise<void> {
  const adapter = canSync.value ? getCloudAdapter(config.config) : null;
  if (!adapter) {
    message.value = '请先在设置中选择并配置云同步后端。';
    return;
  }
  const persistedKey = syncKey.value;
  syncing.value = true;
  message.value = '';
  try {
    const since = (await kvGet<number>(persistedKey)) ?? 0;
    // 1. 非角色数据(worldinfo/presets/config/chats)批量;characters 走粒度
    const full = await loadAll(config.config.userId);
    await adapter.sync({ ...full, characters: [], config: full.config && syncPreferences(full.config) });
    // 2. 增量上传变更卡(updatedAt > since;首次同步 since=0 全量)
    const changed = characters.list.filter((c) => (c.updatedAt ?? 0) > since);
    let putN = 0;
    for (const c of changed) {
      await adapter.putCard(c.id, JSON.stringify(c));
      putN++;
    }
    // 3. 推送本地删除
    const deleted = await characters.drainDeletedCardIds();
    let delN = 0;
    for (const id of deleted) {
      await adapter.deleteCard(id);
      delN++;
    }
    const timestamp = Date.now();
    await kvPut(persistedKey, timestamp);
    if (persistedKey === syncKey.value) lastSync.value = timestamp;
    void refreshMe();
    message.value = `已同步到分区「${cloudUid.value}」:对话/世界书/预设 + ${putN} 张变更卡${delN ? `(删 ${delN} 张)` : ''}`;
  } catch (e) {
    message.value = '同步失败:' + (e instanceof Error ? e.message : String(e));
  } finally {
    syncing.value = false;
  }
}

async function syncDown(): Promise<void> {
  const adapter = canSync.value ? getCloudAdapter(config.config) : null;
  if (!adapter) {
    message.value = '请先在设置中选择并配置云同步后端。';
    return;
  }
  const persistedKey = syncKey.value;
  if (!confirm('从云端恢复会覆盖本地全部数据(角色/对话/世界书),确定继续?')) return;
  syncing.value = true;
  message.value = '';
  try {
    // 1. 非角色数据
    const small = (await adapter.pull()) as SyncPayload | null;
    if (!small) {
      message.value =
        me.value?.source === 'access'
          ? `云端分区「${cloudUid.value}」(${uidSourceLabel.value})还没有数据。` +
            '如果这是新设备/新浏览器,先在有数据的那台设备上同步一次;确认无误后再点「同步到云端」把本地数据推上去。'
          : `云端没有分区「${cloudUid.value}」的数据。` +
            '如果你在别的设备/浏览器同步过,请到「设置 → 用户 ID」把它改成那台设备的 ID 并保存,再来恢复。';
      return;
    }
    // 2. 粒度拉取所有卡
    const ids = await adapter.listCards();
    const cards: LocalCharacter[] = [];
    for (const id of ids) {
      const json = await adapter.getCard(id);
      if (json) {
        try {
          cards.push(JSON.parse(json) as LocalCharacter);
        } catch {
          /* 损坏卡跳过 */
        }
      }
    }
    // 3. 合并覆盖本地(角色卡 + 非角色数据)
    if (persistedKey !== syncKey.value) throw new Error('同步后端已切换，请重试恢复');
    await replaceAll({
      ...small,
      characters: cards,
      config: small.config ? { ...config.config, ...syncPreferences(small.config) } : undefined,
    });
    // 4. 重置同步状态(本地=云端,丢弃待删、重置基线)
    await characters.drainDeletedCardIds();
    const timestamp = Date.now();
    await kvPut(persistedKey, timestamp);
    if (persistedKey === syncKey.value) lastSync.value = timestamp;
    void refreshMe();
    const chatPart =
      small.chats === undefined ? '对话未覆盖(云端无该节,本地保留)' : `${small.chats.length} 个角色的对话`;
    message.value = `已恢复 ${cards.length} 角色 / ${chatPart} / ${small.worldinfo?.length ?? 0} 世界书条目。刷新页面生效。`;
  } catch (e) {
    message.value = '恢复失败:' + (e instanceof Error ? e.message : String(e));
  } finally {
    syncing.value = false;
  }
}

function fmt(ts: number | null): string {
  if (!ts) return '从未同步';
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
</script>

<template>
  <div class="tavern-sync">
    <div v-if="!canSync" class="tavern-sync__warn">
      {{ syncBackend === 'tencent' ? '请在设置中填写腾讯云 SCF 的云同步地址。' : '请在设置中选择云同步后端。LLM 可以继续使用本地直连。' }}
    </div>

    <div class="tavern-sync__meta">
      <div class="tavern-sync__row"><span>云同步后端</span><code>{{ cloudLabel }}</code></div>
      <div class="tavern-sync__row">
        <span>云端分区</span>
        <code>{{ cloudUid }} · {{ uidSourceLabel }}{{ me ? (me.hasData ? ' · 有数据' : ' · 空') : '' }}</code>
      </div>
      <div v-if="me?.email" class="tavern-sync__row"><span>Access 账号</span><code>{{ me.email }}</code></div>
      <div v-if="me?.source !== 'access'" class="tavern-sync__row">
        <span>本地用户 ID</span><code>{{ config.config.userId }}</code>
      </div>
      <div class="tavern-sync__row"><span>上次同步</span><code>{{ fmt(lastSync) }}</code></div>
    </div>

    <div class="tavern-sync__actions">
      <button class="tavern-sync__btn" :disabled="syncing || !canSync" @click="syncUp">
        {{ syncing ? '处理中…' : '↑ 同步到云端' }}
      </button>
      <button class="tavern-sync__btn tavern-sync__btn--ghost" :disabled="syncing || !canSync" @click="syncDown">
        ↓ 从云端恢复
      </button>
    </div>

    <p v-if="message" class="tavern-sync__msg">{{ message }}</p>

    <p class="tavern-sync__hint">
      角色卡按卡粒度增量同步(仅上传变更/删除的卡,省流量与写入额度),对话/世界书/预设批量上传。
      同源部署的 Cloudflare Worker 可使用 Access 登录身份；分域部署时须允许前端跨域访问，并检查实际分区。
      云端备份不包含 LLM 密钥和连接设置，恢复不会覆盖它们。
      恢复时从云端全量拉取覆盖本地。建议定期同步并搭配「导出 JSON 备份」双保险。
    </p>
  </div>
</template>

<style scoped>
.tavern-sync {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.tavern-sync__warn {
  background: var(--c-warn-soft);
  color: var(--c-warn);
  font-size: 13px;
  padding: 10px 12px;
  border-radius: 8px;
}
.tavern-sync__meta {
  background: var(--c-surface);
  border-radius: 10px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.tavern-sync__row {
  display: flex;
  justify-content: space-between;
  font-size: 13px;
}
.tavern-sync__row span {
  color: var(--c-text-faint);
}
.tavern-sync__row code {
  color: var(--c-primary-2);
  font-size: 12px;
}
.tavern-sync__actions {
  display: flex;
  gap: 8px;
}
.tavern-sync__btn {
  flex: 1;
  background: var(--c-primary);
  color: var(--c-on-primary);
  border: none;
  padding: 10px;
  border-radius: 8px;
  font-size: 14px;
  cursor: pointer;
}
.tavern-sync__btn:disabled {
  background: var(--c-line-3);
  color: var(--c-text-faint);
  cursor: not-allowed;
}
.tavern-sync__btn--ghost {
  background: transparent;
  border: 1px solid var(--c-line-2);
  color: var(--c-text-soft);
}
.tavern-sync__btn--ghost:disabled {
  background: transparent;
}
.tavern-sync__msg {
  font-size: 13px;
  color: #a5f3a0;
  margin: 0;
}
.tavern-sync__hint {
  font-size: 12px;
  color: var(--c-text-faint);
  line-height: 1.6;
  margin: 0;
}
</style>
