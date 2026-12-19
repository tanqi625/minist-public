/**
 * 角色卡内嵌世界书(CharacterBook)→ 独立世界书条目映射。
 *
 * ST 语义子集:keys/secondary_keys/constant/selective/enabled/case_sensitive/
 * insertion_order(或 priority)→ order。position 保留供预设世界书位置标记使用。uid 用 cb_ 前缀避免与自建条目 uid 冲突。
 */
import type { CharacterBook, WorldInfoEntry } from '@minist/core';

export function characterBookToEntries(book?: CharacterBook | null): WorldInfoEntry[] {
  if (!book || !Array.isArray(book.entries)) return [];
  return book.entries.map((e, i) => ({
    uid: `cb_${i}`,
    key: e.keys ?? [],
    secondary_keys: e.secondary_keys ?? [],
    content: e.content ?? '',
    comment: e.comment ?? e.name ?? '',
    order: e.insertion_order ?? e.priority ?? 100,
    position: e.position ?? 'after_char',
    enabled: e.enabled !== false,
    constant: !!e.constant,
    selective: !!e.selective,
    case_sensitive: !!e.case_sensitive,
    extensions: e.extensions,
  }));
}