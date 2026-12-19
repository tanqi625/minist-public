import type { ChatMessage } from '@minist/shared';
import type { StPresetRecord } from '../store/presets';

type Line = { message: ChatMessage; history?: number };

/** Only actual conversation turns count towards depth. Keep continuation last. */
export function arrangeMessages(base: ChatMessage[], preset: StPresetRecord | null, continuation = false, sections = new Map<string, string>()): Line[] {
  const history = base.filter(m => m.role !== 'system');
  const head = base[0]?.role === 'system' ? [base[0]] : [];
  const tail = base.slice(head.length + history.length);
  const prefill = continuation && history[history.length - 1]?.role === 'assistant' ? history.pop() : undefined;
  const lines: Line[] = [];
  const inject = ({ role, content, section }: ChatMessage & { section?: string }) => {
    const text = section ? sections.get(section) : content;
    if (text) lines.push({ message: { role, content: text } });
  };
  head.forEach(inject);
  preset?.pre.forEach(inject);
  const slots = new Map<number, NonNullable<StPresetRecord['depth']>>();
  for (const item of preset?.depth ?? []) {
    const pos = Math.max(0, history.length - item.depth);
    if (!slots.has(pos)) slots.set(pos, []);
    slots.get(pos)!.push(item);
  }
  for (let i = 0; i <= history.length; i++) {
    slots.get(i)?.sort((a, b) => b.depth - a.depth || b.order - a.order).forEach(inject);
    if (i < history.length) lines.push({ message: history[i], history: history.length - i - 1 + Number(!!prefill) });
  }
  preset?.post.forEach(inject);
  tail.forEach(inject);
  if (prefill) lines.push({ message: prefill, history: 0 });
  return lines;
}

/** Preserve fixed prompts in place, discarding the oldest turns first. */
export function fitMessages(lines: Line[], limit: number, cost: (text: string) => number) {
  let remaining = limit;
  for (const l of lines) if (l.history === undefined) remaining -= cost(l.message.content);
  const kept: ChatMessage[] = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const { message, history } = lines[i];
    if (!message.content.trim()) continue;
    if (history !== undefined) {
      remaining -= cost(message.content);
      if (remaining < 0 && history !== 0) continue;
    }
    kept.push(message);
  }
  return kept.reverse();
}

/** Rebuild from the selected swipes, so edits, branches and deletions cannot double-apply changes. */
export function chatVariables(history: ChatMessage[], seeds: Record<string, string> = {}) {
  const vars = new Map(Object.entries(seeds));
  const log: string[] = [];
  for (const m of history) {
    if (m.role !== 'assistant') continue;
    for (const [, body] of m.content.matchAll(/<状态更新\s*>([\s\S]*?)<\/状态更新\s*>/g)) {
      if (body.trim()) log.push(body.trim());
    }
  }
  if (log.length) {
    const recent = log.slice(-20).join('\n').slice(-6000);
    vars.set('状态文本', [vars.get('状态文本'), '【近期状态变化，按发生顺序】', recent].filter(Boolean).join('\n'));
  }
  return vars;
}

/** Preset writes live only within this request. Never interpret imported JavaScript. */
export function expandVariables(text: string, vars: Map<string, string>, writable = false, globals: Record<string, string> = {}) {
  // Resolve nested reads inside a write before matching its closing braces.
  if (writable) {
    text = text.replace(/\{\{\s*(?:setvar|addvar)\s*::[^:{}]+?::(?:[^{}]|\{\{[^{}]*\}\})*\}\}/gi,
      block => block.replace(/\{\{\s*(getglobalvar|getvar)\s*::\s*([^:{}]+?)\s*\}\}/gi,
        (_, op: string, key: string) => op.toLowerCase() === 'getvar' ? vars.get(key.trim()) ?? '' : globals[key.trim()] ?? ''));
  }
  return text.replace(/\{\{\s*(get_chat_variable|getvar|getglobalvar|setvar|addvar|incvar|decvar)\s*::\s*([^:{}]+?)(?:::(.*?))?\s*\}\}/gis,
    (original, op: string, key: string, value?: string) => {
      key = key.trim();
      const old = vars.get(key) ?? '';
      switch (op.toLowerCase()) {
        case 'getglobalvar': return Object.prototype.hasOwnProperty.call(globals, key) ? globals[key] : '';
        case 'getvar':
        case 'get_chat_variable': return old;
      }
      if (!writable) return original;
      switch (op.toLowerCase()) {
        case 'setvar': vars.set(key, value ?? ''); return '';
        case 'addvar': vars.set(key, Number.isFinite(Number(old)) && Number.isFinite(Number(value))
          ? String(Number(old) + Number(value)) : old + (value ?? '')); return '';
        default: {
          const next = String((Number(old) || 0) + (op.toLowerCase() === 'incvar' ? 1 : -1));
          vars.set(key, next);
          return next;
        }
      }
    });
}

export function variableNames(texts: string[]) {
  const keys = new Set<string>();
  for (const text of texts) {
    for (const match of text.matchAll(/\{\{\s*(?:get_chat_variable|getvar)\s*::\s*([^:{}]+?)\s*\}\}/gi)) {
      if (match[1].trim()) keys.add(match[1].trim());
    }
  }
  return [...keys];
}
