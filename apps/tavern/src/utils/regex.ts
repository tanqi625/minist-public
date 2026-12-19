/**
 * ST 兼容正则引擎(最小子集)。
 *
 * 契约依据 ST v1.14 regex extension:
 *  - findRegex 形如 "/pattern/flags";链式顺序应用,上一条输出是下一条输入;
 *  - placement: 1=用户输入 2=AI 输出;markdownOnly=仅显示 / promptOnly=仅提示词;
 *  - 深度过滤 minDepth/maxDepth(0=最新一楼,null/-1=不限);
 *  - replaceString 支持 $1..$99 / $<name> / {{match}};不支持 $&/$$ 等 JS 特殊模式(字面量);
 *  - trimStrings 作用于捕获组值;substituteRegex: 0 不替换宏 1 原始 2 转义(作用于 findRegex)。
 * 宏: {{char}} / {{user}}。
 */

export interface RegexScript {
  id?: string;
  scriptName: string;
  findRegex: string;
  replaceString?: string;
  placement: number[];
  disabled?: boolean;
  markdownOnly?: boolean;
  promptOnly?: boolean;
  substituteRegex?: number;
  minDepth?: number | null;
  maxDepth?: number | null;
  trimStrings?: string[];
}

export interface RegexContext {
  placement: 1 | 2;
  isMarkdown: boolean;
  isPrompt: boolean;
  /** 楼层深度:0=最新一楼。 */
  depth: number;
  macros: { char: string; user: string };
}

/** 解析 ST 正则导出:数组 / {scripts} / {regex_scripts} 均接受。 */
export function parseRegexScripts(json: unknown): RegexScript[] {
  const arr = Array.isArray(json)
    ? json
    : Array.isArray((json as { scripts?: unknown[] })?.scripts)
      ? (json as { scripts: unknown[] }).scripts
      : Array.isArray((json as { regex_scripts?: unknown[] })?.regex_scripts)
        ? (json as { regex_scripts: unknown[] }).regex_scripts
        : [];
  return arr.filter(
    (s): s is RegexScript =>
      !!s && typeof s === 'object' && typeof (s as RegexScript).findRegex === 'string' && Array.isArray((s as RegexScript).placement),
  );
}

function parseFind(src: string): RegExp | null {
  const trimmed = src.trim();
  const m = /^\/([\s\S]*)\/([a-z]*)$/.exec(trimmed);
  try {
    // ST 语义:裸 pattern 默认无 flags(仅首个匹配);/pattern/flags 为可选加旗标写法
    return m ? new RegExp(m[1], m[2]) : new RegExp(trimmed, '');
  } catch {
    return null;
  }
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function substituteMacros(text: string, macros: RegexContext['macros'], escape: boolean): string {
  return text.replace(/\{\{(char|user)\}\}/g, (_, k: 'char' | 'user') =>
    escape ? escapeRe(macros[k]) : macros[k],
  );
}

/** 手动替换模板:避免 JS replace 对 $&/$$ 等的特殊处理(ST 语义为字面量)。 */
function expandTemplate(
  tpl: string,
  match: string,
  groups: Array<string | undefined>,
  named: Record<string, string> | undefined,
  trimStrings: string[],
): string {
  const clean = (v: string | undefined): string => {
    let s = v ?? '';
    for (const t of trimStrings) s = s.split(t).join('');
    return s;
  };
  let out = '';
  let i = 0;
  while (i < tpl.length) {
    if (tpl.startsWith('{{match}}', i)) {
      out += clean(match);
      i += 9;
      continue;
    }
    if (tpl[i] === '$') {
      const namedM = /^\$<([^>]+)>/.exec(tpl.slice(i));
      if (namedM) {
        out += clean(named?.[namedM[1]]);
        i += namedM[0].length;
        continue;
      }
      const numM = /^\$(\d{1,2})/.exec(tpl.slice(i));
      if (numM) {
        out += clean(groups[Number(numM[1]) - 1]);
        i += numM[0].length;
        continue;
      }
    }
    out += tpl[i];
    i++;
  }
  return out;
}

function active(s: RegexScript, ctx: RegexContext): boolean {
  if (s.disabled) return false;
  if (!s.placement.includes(ctx.placement)) return false;
  if (s.markdownOnly && !ctx.isMarkdown) return false;
  if (s.promptOnly && !ctx.isPrompt) return false;
  const min = s.minDepth ?? -1;
  const max = s.maxDepth ?? -1;
  if (min >= 0 && ctx.depth < min) return false;
  if (max >= 0 && ctx.depth > max) return false;
  if (min >= 0 && max >= 0 && max <= min) return false;
  return true;
}

/** 链式应用正则脚本(调用方按 global → scoped → preset 顺序传入)。 */
export function runRegexChain(text: string, scripts: RegexScript[], ctx: RegexContext): string {
  let out = text;
  for (const s of scripts) {
    if (!active(s, ctx)) continue;
    const mode = s.substituteRegex ?? 0;
    const patternSrc = mode > 0 ? substituteMacros(s.findRegex, ctx.macros, mode === 2) : s.findRegex;
    const re = parseFind(patternSrc);
    if (!re) continue;
    const tpl = substituteMacros(s.replaceString ?? '', ctx.macros, false);
    const trims = s.trimStrings ?? [];
    out = out.replace(re, (match: string, ...args: unknown[]) => {
      const named =
        args.length && typeof args[args.length - 1] === 'object'
          ? (args[args.length - 1] as Record<string, string>)
          : undefined;
      const groups = (named ? args.slice(0, -3) : args.slice(0, -2)) as Array<string | undefined>;
      return expandTemplate(tpl, match, groups, named, trims);
    });
  }
  return out;
}