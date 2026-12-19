import type { ChatMessage } from '@minist/shared';
import type { RegexScript } from './regex';

export interface OracleSettings {
  mode: 'theater' | 'chat';
  localLimits: boolean;
  tool: boolean;
  deepThink: boolean;
  autoReturn: boolean;
  note: string;
  autoClear: boolean;
}
export const defaults: OracleSettings = {
  mode: 'theater', localLimits: false, tool: false, deepThink: false, autoReturn: true, note: '', autoClear: true,
};
export interface OracleGroup {
  label: string;
  single: boolean;
  options: { id: string; label: string }[];
}

// ST comments can contain nested macros, including examples of real menu directives.
export function stripComments(text: string) {
  return text.replace(/\{\{\s*\/\/(?:[^{}]|\{\{[^{}]*\}\}|\{(?!\{)|\}(?!\}))*\}\}/g, '');
}

export function oracleGroups(prompts: { identifier: string; content?: string }[]) {
  const groups = new Map<string, OracleGroup>();
  let active = false;
  for (const p of prompts) {
    if (typeof p.content !== 'string' || !p.content.includes('catgodml')) continue;
    const text = stripComments(p.content);
    if (/<<<\|catgodml\|enableMenu>>>/i.test(text)) active = true;
    const match = /<<<\|catgodml\|(menu|radio)[:：]([^:：]+?)[:：]([\s\S]*?)>>>/i.exec(text);
    if (!match) continue;
    const [, kind, key, label] = match;
    const group = groups.get(key) ?? { label: key, single: false, options: [] } as OracleGroup;
    if (kind.toLowerCase() === 'radio') group.single = true;
    group.options.push({ id: p.identifier, label: label.trim() });
    groups.set(key, group);
  }
  return active ? [...groups.values()] : undefined;
}

export function toggleOption(groups: OracleGroup[], enabled: Map<string, boolean>, id: string) {
  const group = groups.find(g => g.options.some(o => o.id === id));
  const changes: Record<string, boolean> = {};
  if (group?.single) for (const o of group.options) changes[o.id] = false;
  changes[id] = !enabled.get(id);
  return changes;
}

export function afterReply(state: OracleSettings): OracleSettings {
  return { ...state, mode: state.autoReturn ? 'theater' : state.mode, note: state.autoClear ? '' : state.note };
}

// Native text protocol. Only interpret control codes from fixed sections, never from conversation turns.
type Line = { message: ChatMessage; history?: number };
export function compileOracle(lines: Line[], state: OracleSettings, continuation = false) {
  const steps: { order: number; text: string }[] = [];
  const parts: string[] = [];
  let deep = state.deepThink;
  for (const line of lines) {
    if (line.history !== undefined) continue;
    const text = stripComments(line.message.content)
      .replace(/^[^\n]*<run_tool_replacement>/gm, '')
      .replace(/<\|(?:sep|merge)\|>/gi, '')
      .replace(/<<<\|catgodml\|([\s\S]*?)>>>/gi, (_, raw: string) => {
        const [kind, ...args] = raw.trim().split(/[:：]/);
        switch (kind.toLowerCase()) {
          case 'deepthink': deep = true; break;
          case 'registerthinkingstep': {
            const order = args.length > 1 && /^-?\d+(\.\d+)?$/.test(args[0]) ? Number(args.shift()) : 100;
            steps.push({ order, text: args.join('：') });
            break;
          }
          case 'registerpart':
            if (/^[a-z_]\w*$/i.test(args[0])) parts.push('<' + args.shift() + '>：' + args.join('：'));
            break;
          // setLastMessage references the existing final user turn; do not duplicate it.
        }
        return '';
      });
    line.message.content = text.trim();
  }
  const instructions = state.mode === 'chat'
    ? ['以小猫之神的身份与用户场外聊天，直接回答问题，不推进剧情，不输出剧场格式。']
    : [state.tool && !continuation
      ? '以小猫之神的身份主持互动文字游戏。用 soliumbra_reply 返回正文和已启用的格式字段，不要重复输出。'
      : '以小猫之神的身份主持互动文字游戏。直接输出正文和已启用的格式标签，无需调用工具。', ...parts];
  if (deep && steps.length) {
    instructions.push('创作前请依次检查以下要求，无需展示检查过程：',
      ...steps.sort((a,b) => a.order - b.order).map((s,i) => (i+1) + '. ' + s.text));
  }
  if (state.note.trim()) instructions.push('【场外小纸条】' + state.note.trim());
  const last = lines[lines.length - 1];
  const index = continuation && last?.history === 0 && last.message.role === 'assistant' ? lines.length - 1 : lines.length;
  lines.splice(index, 0, { message: { role: 'system', content: instructions.join('\n') } });
}

export function nativeScripts(scripts: RegexScript[]) {
  // The original HTML replacements rely on executing two large inline scripts.
  return scripts.filter(s => !s.replaceString?.includes('<script') && s.scriptName !== '思维链标签转义');
}

export function cleanReply(raw: string) {
  const text = raw.replace(/<think\b[^>]*>[\s\S]*?(?:<\/think>|(?=<(?:think_nya|report_nya)~?>))\s*/gi, '');
  if (!/^\s*(?:\{|```json\s*\{)/i.test(text)) return text;
  try {
    const obj = JSON.parse(text.trim().replace(/^```json\s*|\s*```$/gi, ''));
    const args = ['soliumbra_reply','reply'].includes(obj.name) ? obj.arguments : obj;
    const value = typeof args === 'string' ? JSON.parse(args) : args;
    const game = value.game_content ?? value.game;
    if (typeof game !== 'string') return text;
    const options = Array.isArray(value.options)
      ? value.options.map((s: string) => '<option>' + s + '</option>').join('\n') : value.options;
    return Object.entries({ game, options, summary: value.summary, comment: value.comment })
      .filter(([,v]) => typeof v === 'string' && v.trim())
      .map(([tag,v]) => v.includes('<' + tag + '>') ? v : '<' + tag + '>' + v + '</' + tag + '>').join('\n');
  } catch { return text; }
}

export function splitReply(raw: string) {
  const options: string[] = [];
  const panels: { title: string; body: string }[] = [];
  const text = cleanReply(raw)
    .replace(/<(think_nya|report_nya)~?>([\s\S]*?)<\/\1~?>(?:\s*<!--\s*<\/think>\s*-->)?/gi, (_, tag, body) => {
      panels.push({ title: '创作笔记', body: body.trim() });
      return '';
    })
    .replace(/<(?:think|think_nya|report_nya)~?>[\s\S]*$/i, '')
    .replace(/<options\b[^>]*>([\s\S]*?)<\/options>/gi, (_, body: string) => {
      for (const m of body.matchAll(/<option\b[^>]*>([\s\S]*?)<\/option>/gi)) {
        if (m[1].trim()) options.push(m[1].trim());
      }
      return options.length ? '' : body;
    })
    .replace(/(?<!<details\b[^>]*>\s*)<(summary|comment)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, tag, body) => {
      panels.push({ title: tag.toLowerCase() === 'summary' ? '场记卡' : '猫猫悄悄话', body: body.trim() });
      return '';
    })
    .replace(/<\/?game>/gi, '').trim();
  return { text, options, panels };
}

// Only the fixed reply schema is supported. Never evaluate imported tool code.
export function replyTool(prompts: { content: string }[]) {
  const properties: Record<string, object> = { game_content: { type: 'string', description: '本轮剧场正文' } };
  const source = prompts.map(p => stripComments(p.content)).join('\n');
  if (source.includes('<options>')) properties.options = { type: 'array', items: { type: 'string' }, description: '行动选项' };
  if (source.includes('<summary>')) properties.summary = { type: 'string', description: '场记卡' };
  if (source.includes('<comment>')) properties.comment = { type: 'string', description: '猫猫留言' };
  return {
    type: 'function' as const,
    function: {
      name: 'soliumbra_reply', description: '返回本轮剧场内容',
      parameters: { type: 'object', properties, required: Object.keys(properties) },
    },
  };
}

export type ReplyCall = { index?: number; function?: { name?: string; arguments?: string } };
export function replyCollector() {
  const calls = new Map<number, { name: string; args: string }>();
  return {
    push(parts?: ReplyCall[]) {
      if (!Array.isArray(parts)) return;
      parts.forEach((part, i) => {
        const key = part.index ?? i;
        const call = calls.get(key) ?? { name: '', args: '' };
        call.name += part.function?.name ?? '';
        call.args += part.function?.arguments ?? '';
        calls.set(key, call);
      });
    },
    finish(fallback: string) {
      const out: string[] = [];
      for (const call of calls.values()) {
        if (!/^(soliumbra_reply|reply)$/i.test(call.name)) continue;
        const body = cleanReply(call.args);
        if (!body.trim() || body === call.args) throw new Error('猫神工具回复不完整，请重试或关闭工具模式');
        out.push(body);
      }
      const result = out.join('\n') || fallback;
      if (!result.trim()) throw new Error('未收到猫神工具回复，请重试或关闭工具模式');
      return result;
    },
  };
}
