/**
 * 世界书 store — 独立世界书条目 CRUD。
 *
 * 与人物卡内嵌 CharacterBook 区分:这里是用户自建的 lorebook,存 IndexedDB。
 * buildMessages 时把当前 list 转为 WorldInfoBook 喂给 activateEntries。
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { WorldInfoBook, WorldInfoEntry, CharacterBook } from '@minist/core';
import { STORES, clearStore, del, getAll, put } from '../db/idb';
import { useCharactersStore } from './characters';
import { characterBookToEntries } from '../utils/worldbook';

export const useWorldInfoStore = defineStore('worldinfo', () => {
  const entries = ref<WorldInfoEntry[]>([]);

  /** 当前角色卡内嵌世界书(自动绑定,只读)。V2 卡亦可能携带 character_book,宽松读取。 */
  const characterEntries = computed<WorldInfoEntry[]>(() => {
    const data = useCharactersStore().current?.card?.data as { character_book?: CharacterBook } | undefined;
    return characterBookToEntries(data?.character_book);
  });

  /** 转为 WorldInfoBook 供 buildMessages 使用(全局 + 角色内嵌)。 */
  const book = computed<WorldInfoBook>(() => ({
    name: '我的世界书',
    entries: [...entries.value, ...characterEntries.value],
  }));

  async function load(): Promise<void> {
    entries.value = await getAll<WorldInfoEntry>(STORES.worldinfo);
  }

  /** 生成下一个 uid(整数递增)。 */
  function nextUid(): number {
    const maxUid = entries.value.reduce((m, e) => {
      const n = typeof e.uid === 'number' ? e.uid : parseInt(String(e.uid), 10);
      return Number.isFinite(n) && n > m ? n : m;
    }, 0);
    return maxUid + 1;
  }

  /** 新建空条目(带默认值)。 */
  function createEntry(partial: Partial<WorldInfoEntry> = {}): WorldInfoEntry {
    return {
      uid: nextUid(),
      key: [],
      secondary_keys: [],
      content: '',
      comment: '',
      order: 100,
      position: 'before_char',
      enabled: true,
      constant: false,
      selective: false,
      case_sensitive: false,
      ...partial,
    };
  }

  async function add(entry: WorldInfoEntry): Promise<void> {
    const e = { ...entry, uid: entry.uid ?? nextUid() };
    await put(STORES.worldinfo, e);
    entries.value = [...entries.value, e];
  }

  async function update(entry: WorldInfoEntry): Promise<void> {
    await put(STORES.worldinfo, entry);
    entries.value = entries.value.map((e) => (e.uid === entry.uid ? entry : e));
  }

  async function remove(uid: number | string): Promise<void> {
    await del(STORES.worldinfo, uid);
    entries.value = entries.value.filter((e) => e.uid !== uid);
  }

  async function clear(): Promise<void> {
    // 单事务清空,与 replaceAll 风格一致(原逐条 del 既慢又不在同一事务)
    await clearStore(STORES.worldinfo);
    entries.value = [];
  }

  return {
    entries,
    book,
    load,
    createEntry,
    add,
    update,
    remove,
    clear,
    characterEntries,
  };
});
