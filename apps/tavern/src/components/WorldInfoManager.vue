<script setup lang="ts">
/**
 * WorldInfoManager.vue — 世界书条目 CRUD。
 *
 * 两类条目:
 *  - 自建条目:存 IndexedDB worldinfo store,可增删改。
 *  - 角色卡内嵌条目(character_book):随卡走,点开可查看全文并改写/停用,
 *    保存时写回卡 JSON(characters.update),下次云同步一并上传。
 * 每条:主关键词(key,逗号分隔)、次级关键词、正文、常驻、启用、顺序。
 * buildMessages 时会把所有条目喂给 activateEntries 做关键词激活。
 */
import { ref } from 'vue';
import { useWorldInfoStore } from '../store/worldinfo';
import { useCharactersStore } from '../store/characters';
import type { CharacterBook, WorldInfoEntry } from '@minist/core';
import type { CharacterCard } from '@minist/core';

const store = useWorldInfoStore();
const characters = useCharactersStore();
const editing = ref<WorldInfoEntry | null>(null);
/** 正在查看/编辑的卡内嵌条目:index = 在 character_book.entries 里的下标。 */
const charEditing = ref<{ index: number; entry: WorldInfoEntry } | null>(null);

/** 把逗号分隔字符串转数组。 */
function splitKeys(s: string): string[] {
  return s
    .split(/[,，]/)
    .map((k) => k.trim())
    .filter(Boolean);
}
/** 数组转逗号字符串。 */
function joinKeys(arr: string[]): string {
  return arr.join(', ');
}

function startCreate(): void {
  editing.value = store.createEntry();
}

function startEdit(entry: WorldInfoEntry): void {
  editing.value = { ...entry };
}

async function save(): Promise<void> {
  if (!editing.value) return;
  const e = editing.value;
  if (!e.content.trim()) {
    alert('正文不能为空');
    return;
  }
  // uid 已存在 → update,否则 add
  const exists = store.entries.some((x) => x.uid === e.uid);
  if (exists) await store.update(e);
  else await store.add(e);
  editing.value = null;
}

function cancel(): void {
  editing.value = null;
}

async function remove(entry: WorldInfoEntry): Promise<void> {
  if (!confirm(`删除条目「${entry.comment || entry.key.join(',') || entry.uid}」?`)) return;
  await store.remove(entry.uid);
}

// ── 角色卡内嵌条目 ────────────────────────────────────────────────
/** uid 形如 cb_<index>(见 utils/worldbook.ts),取回下标。 */
function cbIndex(uid: number | string): number {
  const n = parseInt(String(uid).replace(/^cb_/, ''), 10);
  return Number.isFinite(n) ? n : -1;
}

function startCharEdit(e: WorldInfoEntry): void {
  const index = cbIndex(e.uid);
  if (index < 0) return;
  charEditing.value = { index, entry: JSON.parse(JSON.stringify(e)) as WorldInfoEntry };
}

function cancelChar(): void {
  charEditing.value = null;
}

/** 写回卡 JSON:改的是副本,保存成功才替换 store 里的卡。 */
async function saveChar(): Promise<void> {
  const ce = charEditing.value;
  const cur = characters.current;
  if (!ce || !cur) return;
  const card = JSON.parse(JSON.stringify(cur.card)) as CharacterCard;
  const book = (card.data as { character_book?: CharacterBook } | undefined)?.character_book;
  const target = book?.entries?.[ce.index];
  if (!target) {
    alert('卡里没有对应的世界书条目(可能已被重新导入覆盖),请刷新后重试');
    return;
  }
  const e = ce.entry;
  target.keys = e.key;
  target.secondary_keys = e.secondary_keys;
  target.content = e.content;
  target.comment = e.comment;
  target.insertion_order = e.order;
  target.position = e.position;
  target.enabled = e.enabled;
  target.constant = e.constant;
  target.selective = e.selective;
  target.case_sensitive = e.case_sensitive;
  await characters.update(cur.id, card);
  charEditing.value = null;
}

/** 删除卡内嵌条目:从 character_book.entries 里摘掉这一条并写回卡。
 *  删完必须关掉表单——其余条目的 cb_<index> uid 会整体前移。 */
async function removeChar(): Promise<void> {
  const ce = charEditing.value;
  const cur = characters.current;
  if (!ce || !cur) return;
  const name = ce.entry.comment || ce.entry.key.join('/') || `#${ce.index}`;
  const ok = confirm(
    `从人物卡里删除世界书条目「${name}」?\n` +
      `正文 ${ce.entry.content.length} 字,删除后无法恢复(除非重新导入原卡)。`,
  );
  if (!ok) return;
  const card = JSON.parse(JSON.stringify(cur.card)) as CharacterCard;
  const book = (card.data as { character_book?: CharacterBook } | undefined)?.character_book;
  if (!book?.entries?.[ce.index]) {
    alert('卡里没有对应的世界书条目(可能已被重新导入覆盖),请刷新后重试');
    return;
  }
  book.entries.splice(ce.index, 1);
  await characters.update(cur.id, card);
  charEditing.value = null;
}
</script>

<template>
  <div class="tavern-wi">
    <div class="tavern-wi__bar">
      <span class="tavern-wi__count">共 {{ store.entries.length }} 条</span>
      <button class="tavern-wi__add" @click="startCreate">+ 新建条目</button>
    </div>

    <!-- 角色卡内嵌世界书(点开可查看全文 / 改写 / 停用,保存写回卡 JSON) -->
    <div v-if="store.characterEntries.length" class="tavern-wi__charbook">
      <span class="tavern-wi__count">
        角色内嵌世界书 {{ store.characterEntries.length }} 条(自动参与激活)· 点条目可查看与修改
      </span>
      <div class="tavern-wi__charlist">
        <button
          v-for="e in store.characterEntries"
          :key="String(e.uid)"
          type="button"
          class="tavern-wi__chartag"
          :class="{ 'is-off': !e.enabled, 'is-cur': charEditing?.entry.uid === e.uid }"
          :title="`正文 ${e.content.length} 字 · 点击查看/编辑`"
          @click="startCharEdit(e)"
        >{{ e.comment || e.key.join('/') || '(未命名)' }}{{ e.constant ? ' ·常驻' : '' }}{{ e.enabled ? '' : ' ·已停用' }}</button>
      </div>

      <div v-if="charEditing" class="tavern-wi__form">
        <div class="tavern-wi__cbhead">
          <span>卡内嵌条目 #{{ charEditing.index }} · 修改会写入人物卡并随云同步上传</span>
          <span class="tavern-wi__cblen">{{ charEditing.entry.content.length }} 字</span>
        </div>
        <div class="tavern-wi__field">
          <label>备注 / 条目名</label>
          <input v-model="charEditing.entry.comment" type="text" placeholder="条目说明" />
        </div>
        <div class="tavern-wi__field">
          <label>主关键词(逗号分隔;常驻条目可不填)</label>
          <input
            type="text"
            :value="joinKeys(charEditing.entry.key)"
            placeholder="剑,魔法,城堡"
            @input="charEditing.entry.key = splitKeys(($event.target as HTMLInputElement).value)"
          />
        </div>
        <div class="tavern-wi__field">
          <label>正文(注入到 prompt)</label>
          <textarea v-model="charEditing.entry.content" rows="14"></textarea>
        </div>
        <div class="tavern-wi__row">
          <label class="tavern-wi__check">
            <input type="checkbox" v-model="charEditing.entry.enabled" /> 启用
          </label>
          <label class="tavern-wi__check">
            <input type="checkbox" v-model="charEditing.entry.constant" /> 常驻(无需关键词命中)
          </label>
          <label class="tavern-wi__check">
            <input type="checkbox" v-model="charEditing.entry.selective" /> selective
          </label>
          <label class="tavern-wi__check">
            <input type="checkbox" v-model="charEditing.entry.case_sensitive" /> 大小写敏感
          </label>
        </div>
        <div class="tavern-wi__field">
          <label>顺序({{ charEditing.entry.order }},越小越靠前)</label>
          <input type="range" min="0" max="999" v-model.number="charEditing.entry.order" />
        </div>
        <div class="tavern-wi__actions">
          <button class="tavern-wi__save" @click="saveChar">保存并写回人物卡</button>
          <button class="tavern-wi__cancel" @click="cancelChar">取消</button>
          <button
            class="tavern-wi__delchar"
            title="从人物卡的 character_book 里移除这一条并写回卡"
            @click="removeChar"
          >
            删除条目
          </button>
        </div>
      </div>
    </div>

    <!-- 编辑表单 -->
    <div v-if="editing" class="tavern-wi__form">
      <div class="tavern-wi__field">
        <label>主关键词(逗号分隔,命中任一即激活)</label>
        <input
          type="text"
          :value="joinKeys(editing.key)"
          placeholder="剑,魔法,城堡"
          @input="editing.key = splitKeys(($event.target as HTMLInputElement).value)"
        />
      </div>
      <div class="tavern-wi__field">
        <label>次级关键词(selective 模式二次过滤)</label>
        <input
          type="text"
          :value="joinKeys(editing.secondary_keys)"
          placeholder="(可选)"
          @input="editing.secondary_keys = splitKeys(($event.target as HTMLInputElement).value)"
        />
      </div>
      <div class="tavern-wi__field">
        <label>正文(注入到 prompt)</label>
        <textarea v-model="editing.content" rows="4" placeholder="此条目激活后注入的内容…" />
      </div>
      <div class="tavern-wi__field">
        <label>备注(可选)</label>
        <input v-model="editing.comment" type="text" placeholder="条目说明" />
      </div>
      <div class="tavern-wi__row">
        <label class="tavern-wi__check">
          <input type="checkbox" v-model="editing.constant" /> 常驻(无需关键词命中)
        </label>
        <label class="tavern-wi__check">
          <input type="checkbox" v-model="editing.enabled" /> 启用
        </label>
        <label class="tavern-wi__check">
          <input type="checkbox" v-model="editing.selective" /> selective(需次级关键词)
        </label>
        <label class="tavern-wi__check">
          <input type="checkbox" v-model="editing.case_sensitive" /> 大小写敏感
        </label>
      </div>
      <div class="tavern-wi__field">
        <label>顺序({{ editing.order }},越小越靠前)</label>
        <input
          type="range"
          min="0"
          max="999"
          v-model.number="editing.order"
        />
      </div>
      <div class="tavern-wi__actions">
        <button class="tavern-wi__save" @click="save">保存</button>
        <button class="tavern-wi__cancel" @click="cancel">取消</button>
      </div>
    </div>

    <!-- 列表 -->
    <div v-if="!editing" class="tavern-wi__list">
      <div v-if="store.entries.length === 0" class="tavern-wi__empty">
        暂无世界书条目。点击「+ 新建条目」开始。
      </div>
      <div v-for="e in store.entries" :key="e.uid" class="tavern-wi__entry" :class="{ 'is-off': !e.enabled }">
        <div class="tavern-wi__entry-head">
          <span class="tavern-wi__entry-title">{{ e.comment || e.key.join(', ') || `#${e.uid}` }}</span>
          <div class="tavern-wi__entry-tags">
            <span v-if="e.constant" class="tavern-wi__tag is-const">常驻</span>
            <span v-if="e.selective" class="tavern-wi__tag">selective</span>
            <span v-if="!e.enabled" class="tavern-wi__tag is-off">禁用</span>
          </div>
        </div>
        <div class="tavern-wi__entry-keys">{{ e.key.join(', ') || '(无关键词)' }}</div>
        <div class="tavern-wi__entry-content">{{ e.content.slice(0, 80) }}{{ e.content.length > 80 ? '…' : '' }}</div>
        <div class="tavern-wi__entry-actions">
          <button @click="startEdit(e)">编辑</button>
          <button class="tavern-wi__del" @click="remove(e)">删除</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tavern-wi {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.tavern-wi__bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.tavern-wi__count {
  font-size: 13px;
  color: var(--c-text-muted);
}
.tavern-wi__charbook {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  background: rgba(var(--c-primary-rgb), 0.06);
  border: 1px solid rgba(var(--c-primary-rgb), 0.2);
  border-radius: 8px;
}
.tavern-wi__charlist {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.tavern-wi__chartag {
  font-size: 11px;
  font-family: inherit;
  color: var(--c-primary-2);
  background: rgba(var(--c-primary-rgb), 0.14);
  border: 1px solid rgba(var(--c-primary-rgb), 0.3);
  padding: 2px 8px;
  border-radius: 999px;
  cursor: pointer;
}
.tavern-wi__chartag:hover {
  border-color: rgba(var(--c-primary-rgb), 0.7);
}
.tavern-wi__chartag.is-cur {
  background: var(--c-primary);
  color: var(--c-on-primary);
}
.tavern-wi__chartag.is-off {
  color: var(--c-text-faint);
  border-color: var(--c-line-2);
  background: transparent;
  text-decoration: line-through;
}
.tavern-wi__cbhead {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 8px;
  font-size: 12px;
  color: var(--c-text-muted);
}
.tavern-wi__cblen {
  flex: none;
  font-size: 11px;
  color: var(--c-text-faint);
  font-variant-numeric: tabular-nums;
}
.tavern-wi__add {
  background: var(--c-primary);
  color: var(--c-on-primary);
  border: none;
  padding: 7px 12px;
  border-radius: 8px;
  font-size: 13px;
  cursor: pointer;
}
.tavern-wi__form {
  background: var(--c-surface);
  padding: 14px;
  border-radius: 10px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.tavern-wi__field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.tavern-wi__field > label {
  font-size: 12px;
  color: var(--c-text-muted);
}
.tavern-wi__field input,
.tavern-wi__field textarea {
  background: var(--c-bg-2);
  border: 1px solid var(--c-line-1);
  color: var(--c-text);
  border-radius: 6px;
  padding: 7px 10px;
  font-size: 13px;
  font-family: inherit;
  outline: none;
  resize: vertical;
}
.tavern-wi__field input + input {
  margin-top: 4px;
}
.tavern-wi__row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.tavern-wi__check {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 13px;
  color: var(--c-text-soft);
  cursor: pointer;
}
.tavern-wi__actions {
  display: flex;
  gap: 8px;
}
.tavern-wi__save {
  background: var(--c-primary);
  color: var(--c-on-primary);
  border: none;
  padding: 8px 16px;
  border-radius: 8px;
  font-size: 13px;
  cursor: pointer;
}
.tavern-wi__cancel {
  background: transparent;
  color: var(--c-text-muted);
  border: 1px solid var(--c-line-2);
  padding: 8px 16px;
  border-radius: 8px;
  font-size: 13px;
  cursor: pointer;
}
.tavern-wi__empty {
  font-size: 13px;
  color: var(--c-text-faint);
  padding: 16px;
  text-align: center;
}
.tavern-wi__list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.tavern-wi__entry {
  background: var(--c-fill-1);
  border: 1px solid var(--c-line-1);
  border-radius: 10px;
  padding: 10px 12px;
}
.tavern-wi__entry.is-off {
  opacity: 0.55;
}
.tavern-wi__entry-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}
.tavern-wi__entry-title {
  font-size: 14px;
  font-weight: 500;
  color: var(--c-text);
}
.tavern-wi__entry-tags {
  display: flex;
  gap: 4px;
}
.tavern-wi__tag {
  font-size: 11px;
  background: rgba(var(--c-primary-rgb), 0.15);
  color: var(--c-primary-2);
  padding: 1px 6px;
  border-radius: 6px;
}
.tavern-wi__tag.is-const {
  background: rgba(34, 197, 94, 0.15);
  color: #86efac;
}
.tavern-wi__tag.is-off {
  background: rgba(113, 113, 122, 0.2);
  color: var(--c-text-muted);
}
.tavern-wi__entry-keys {
  font-size: 12px;
  color: #a78bfa;
  margin-top: 4px;
}
.tavern-wi__entry-content {
  font-size: 13px;
  color: var(--c-text-soft);
  margin-top: 4px;
  line-height: 1.5;
}
.tavern-wi__entry-actions {
  display: flex;
  gap: 8px;
  margin-top: 8px;
}
.tavern-wi__entry-actions button {
  background: transparent;
  border: 1px solid var(--c-line-2);
  color: var(--c-text-soft);
  padding: 4px 10px;
  border-radius: 6px;
  font-size: 12px;
  cursor: pointer;
}
.tavern-wi__del {
  color: var(--c-danger-text) !important;
  border-color: rgba(239, 68, 68, 0.3) !important;
}
.tavern-wi__delchar {
  margin-left: auto;
  background: transparent;
  border: 1px solid rgba(239, 68, 68, 0.3);
  color: var(--c-danger-text);
  padding: 8px 16px;
  border-radius: 8px;
  font-size: 13px;
  cursor: pointer;
}
.tavern-wi__delchar:hover {
  border-color: rgba(239, 68, 68, 0.75);
}
</style>
