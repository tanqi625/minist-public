<script setup lang="ts">
/**
 * CharacterList.vue — 角色列表 / 切换 / 复制 / 导出(PNG·JSON) / 删除。
 */
import { ref } from 'vue';
import { useCharactersStore, type LocalCharacter } from '../store/characters';
import CharacterAvatar from './CharacterAvatar.vue';
import { exportCardJson, exportCardPng } from '../utils/card-export';

const characters = useCharactersStore();
const busy = ref('');
const note = ref('');

const emit = defineEmits<{ (e: 'selected'): void }>();
function select(id: string): void {
  characters.select(id);
  if (matchMedia('(max-width:768px), (pointer:coarse)').matches) emit('selected');
}

/** 复制角色(仅卡本身,不含聊天)。 */
async function duplicate(c: LocalCharacter): Promise<void> {
  busy.value = c.id;
  note.value = '';
  try {
    const copy = await characters.duplicate(c.id);
    note.value = copy ? `已复制为「${copy.card.data?.name}」` : '复制失败';
  } finally {
    busy.value = '';
  }
}

async function toJson(c: LocalCharacter): Promise<void> {
  exportCardJson(c);
  note.value = `已导出 ${c.card.data?.name || '角色'}.json`;
}

async function toPng(c: LocalCharacter): Promise<void> {
  busy.value = c.id;
  note.value = '';
  try {
    await exportCardPng(c);
    note.value = `已导出 ${c.card.data?.name || '角色'}.png`;
  } catch (e) {
    note.value = 'PNG 导出失败:' + (e instanceof Error ? e.message : String(e));
  } finally {
    busy.value = '';
  }
}

async function remove(id: string, name: string): Promise<void> {
  if (!confirm(`删除角色「${name}」?该角色的对话也会一并清除。`)) return;
  await characters.remove(id);
}
</script>

<template>
  <div class="tavern-charlist">
    <div v-if="characters.list.length === 0" class="tavern-charlist__empty">
      暂无角色,请先导入人物卡。
    </div>
    <div
      v-for="c in characters.list"
      :key="c.id"
      class="tavern-charlist__item"
      :class="{ 'is-active': c.id === characters.currentId }"
    >
      <button class="tavern-charlist__main" @click="select(c.id)">
        <div class="tavern-charlist__avatar">
          <CharacterAvatar :character="c" />
        </div>
        <div class="tavern-charlist__info">
          <div class="tavern-charlist__name">{{ c.card.data?.name || '未命名' }}</div>
          <div class="tavern-charlist__spec">{{ c.spec.toUpperCase() }}</div>
        </div>
      </button>
      <div class="tavern-charlist__acts">
        <button
          class="tavern-charlist__act"
          title="复制角色(不含聊天记录)"
          :disabled="busy === c.id"
          @click="duplicate(c)"
        >复制</button>
        <button class="tavern-charlist__act" title="导出 PNG(内置卡数据)" @click="toPng(c)">PNG</button>
        <button class="tavern-charlist__act" title="导出 JSON" @click="toJson(c)">JSON</button>
        <button class="tavern-charlist__del" title="删除" @click="remove(c.id, c.card.data?.name || '未命名')">×</button>
      </div>
    </div>
    <p v-if="note" class="tavern-charlist__note">{{ note }}</p>
  </div>
</template>

<style scoped>
.tavern-charlist {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.tavern-charlist__empty {
  font-size: 13px;
  color: var(--c-text-faint);
  padding: 16px 4px;
  text-align: center;
}
.tavern-charlist__item {
  display: flex;
  align-items: center;
  border-radius: 10px;
  background: var(--c-fill-1);
  border: 1px solid transparent;
}
.tavern-charlist__item.is-active {
  border-color: rgba(var(--c-primary-rgb), 0.5);
  background: rgba(var(--c-primary-rgb), 0.1);
}
.tavern-charlist__main {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  background: transparent;
  border: none;
  color: var(--c-text);
  cursor: pointer;
  text-align: left;
  min-width: 0;
}
.tavern-charlist__avatar {
  width: 38px;
  height: 38px;
  border-radius: 50%;
  overflow: hidden;
  background: var(--c-line-3);
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--c-primary-2);
  font-weight: 600;
}
.tavern-charlist__avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.tavern-charlist__info {
  min-width: 0;
}
.tavern-charlist__name {
  font-size: 14px;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.tavern-charlist__spec {
  font-size: 11px;
  color: var(--c-text-faint);
}
.tavern-charlist__acts {
  display: flex;
  align-items: center;
  gap: 2px;
  padding-right: 4px;
  flex-shrink: 0;
}
.tavern-charlist__act {
  background: transparent;
  border: 1px solid var(--c-line-1);
  color: var(--c-text-muted);
  font-size: 11px;
  padding: 3px 7px;
  border-radius: 7px;
  cursor: pointer;
  white-space: nowrap;
}
.tavern-charlist__act:hover {
  color: var(--c-primary-2);
  border-color: rgba(var(--c-primary-rgb), 0.5);
}
.tavern-charlist__act:disabled {
  opacity: 0.5;
  cursor: default;
}
.tavern-charlist__note {
  margin: 4px 2px 0;
  font-size: 12px;
  color: var(--c-text-muted);
}
.tavern-charlist__del {
  background: transparent;
  border: none;
  color: var(--c-text-faint);
  font-size: 18px;
  width: 28px;
  height: 28px;
  cursor: pointer;
  border-radius: 8px;
  flex-shrink: 0;
  line-height: 1;
}
.tavern-charlist__del:hover {
  background: rgba(var(--c-primary-rgb), 0.12);
  color: var(--c-danger-text);
}
@media(max-width: 540px) {
  .tavern-charlist__item { flex-direction:column; align-items:stretch; }
  .tavern-charlist__acts { display:flex; flex-wrap:wrap; padding:0 8px 8px; }
  .tavern-charlist__acts button { flex:1; }
}
</style>
