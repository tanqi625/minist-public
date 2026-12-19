/**
 * 宏替换 — {{user}} / {{char}}(含 <user> / <char> 别名),大小写与内层空格不敏感。
 *
 * 消息里存的是**原始文本**(带宏),显示与发请求时才替换,所以改用户名后
 * 历史消息跟着变——与 SillyTavern 的 persona 行为一致。
 */

export interface MacroMap {
  char: string;
  user: string;
}

/** 用户名为空时的兜底(ST 默认 persona 名)。 */
export const DEFAULT_USER_NAME = 'User';

export function normalizeUserName(name: string | undefined): string {
  return name?.trim() || DEFAULT_USER_NAME;
}

export function substituteMacros(text: string, macros: MacroMap): string {
  if (!text.includes('{{') && !text.includes('<')) return text;
  return text
    .replace(/\{\{\s*(user|char)\s*\}\}/gi, (_, k: string) => macros[k.toLowerCase() as keyof MacroMap])
    .replace(/<(user|char)>/gi, (_, k: string) => macros[k.toLowerCase() as keyof MacroMap]);
}

/** Resolve history references last, so literal braces in the referenced message stay literal. */
export function historyMacros(text: string, history: { role: string; content: string }[]) {
  if (!text.includes('{{')) return text;
  return text.replace(/[ \t]*\{\{\s*trim\s*\}\}[ \t]*(?:\r?\n)?/gi, '')
    .replace(/\{\{\s*last(User|Char|Assistant)?Message\s*\}\}/gi, (_, kind?: string) => {
      const role = kind?.toLowerCase() === 'user' ? 'user' : kind ? 'assistant' : '';
      for (let i = history.length - 1; i >= 0; i--) {
        const m = history[i];
        if (m.content && m.role !== 'system' && (!role || role === m.role)) return m.content;
      }
      return '';
    });
}
