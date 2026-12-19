/**
 * 显示管线 — 正则(仅显示态)→ 剧情选项提取 → Markdown-lite 段落渲染 → HTML sanitization。
 *
 * 段落行为对齐 ST:ST 用 Showdown(simpleLineBreaks)把正文当 Markdown 渲染,空行 → <p>
 * (CSS 段距 10px)、单换行 → <br>、`---` → <hr>;这里用轻量实现覆盖同样的可见效果。
 *
 * 选项契约(梦鲸思客实测):美化正则把 <dream_option> 替换为含
 * <template class="dream-option-ui__source">原文</template> 的 HTML 块;
 * 原文解析:有 <option> 标签取其文本,否则按 | 分割。点击选项=注入输入框(自实现,不跑 helper script)。
 */
import { splitReply } from './meow';
import { runRegexChain, type RegexScript } from './regex';
import { substituteMacros } from './macros';

export interface OptionGroup {
  question: string;
  answers: string[];
}

export interface DisplayResult {
  html: string;
  options: string[];
  /** <q content=问题><a>回答</a> 形式的多组选项(思客大调查协议)。 */
  groups: OptionGroup[];
}

export interface DisplayOptions {
  /** Markdown 段落渲染(ST 式),默认开。 */
  markdown?: boolean;
  oracle?: boolean;
}

const OPTION_TEMPLATE_RE =
  /<template[^>]*class="dream-option-ui__source"[^>]*>([\s\S]*?)<\/template>/i;

export function parseOptions(src: string): string[] {
  const doc = new DOMParser().parseFromString(src, 'text/html');
  const opts = Array.from(doc.querySelectorAll('option'))
    .map((o) => (o.textContent || '').trim())
    .filter(Boolean);
  if (opts.length) return opts;
  return (doc.body.textContent || '')
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** 去掉 script / 事件属性 / javascript: URL;保留 style 与结构标签(美化正则产物)。 */
export function sanitizeHtml(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1=$2#$2');
}

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** 已是块级元素的片段不再包 <p>(避免 p 内嵌 details/pre 等非法结构)。 */
const BLOCK_TAG_RE = /<(p|div|details|table|ul|ol|blockquote|hr|pre|h[1-6]|section|figure)\b/i;

/**
 * 空行分段 → <p>(对齐 ST 的 p 段距 10px);单换行 → <br>;纯 `---` 行 → <hr>。
 * 输入应为已转义(或已 sanitize)的 HTML 串。
 */
export function paragraphize(html: string): string {
  return html
    .split(/\n{2,}/)
    .map((block) => {
      const t = block.trim();
      if (!t) return '';
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) return '<hr>';
      if (BLOCK_TAG_RE.test(t) || /\u0001\d+\u0001/.test(t)) return t.replace(/\n/g, '<br>');
      return `<p>${t.replace(/\n/g, '<br>')}</p>`;
    })
    .join('');
}

/**
 * Markdown-lite(对齐 ST 可见效果):段落/分隔线/代码块 + 行内强调。
 * 入参必须是**已转义**的纯文本(保证注入安全)。
 */
export function markdownToHtml(escaped: string): string {
  const stash: string[] = [];
  // 代码块与行内代码先摘出,避免被强调规则误改(块级用 \u0001 标记,便于分段时区分)
  let out = escaped
    .replace(/```[a-z]*\n?([\s\S]*?)```/gi, (_, body: string) => {
      stash.push(`<pre class="mv-code">${body.replace(/\n$/, '')}</pre>`);
      return `\u0001${stash.length - 1}\u0001`;
    })
    .replace(/`([^`\n]+)`/g, (_, body: string) => {
      stash.push(`<code>${body}</code>`);
      return `\u0000${stash.length - 1}\u0000`;
    });
  out = out
    .replace(/\*\*([^\n]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])__([^_\n]+?)__(?=$|[\s).,!?:;])/g, '$1<u>$2</u>')
    .replace(/~~([^\n]+?)~~/g, '<del>$1</del>')
    .replace(/\*([^*\n]+?)\*/g, '<em>$1</em>')
    .replace(/(^|[\s(])_([^_\n]+?)_(?=$|[\s).,!?:;])/g, '$1<em>$2</em>');
  return paragraphize(out).replace(/[\u0000\u0001](\d+)[\u0000\u0001]/g, (_, i: string) => stash[Number(i)] ?? '');
}

const SOURCE_RE = /<template[^>]*__source[^>]*>([\s\S]*?)<\/template>/i;

/** script 驱动的 HTML 壳(内容靠 script 从 template 原文填充):剥离 script,自渲染标题+原文。 */
function shellToPanel(block: string): string | null {
  if (!block.includes('<script')) return null;
  const src = SOURCE_RE.exec(block);
  if (!src) return null;
  const sum = /<summary[^>]*>([\s\S]*?)<\/summary>/i.exec(block);
  const title = (sum?.[1] ?? '展开内容').replace(/<[^>]*>/g, '').trim();
  return (
    `<details class="mv-panel" open><summary>${escapeHtml(title)}</summary>` +
    `<div class="mv-panel__body">${escapeHtml(src[1]).replace(/\n/g, '<br>')}</div></details>`
  );
}

export function renderDisplay(
  content: string,
  role: 'user' | 'assistant',
  scripts: RegexScript[],
  macros: { char: string; user: string },
  depth: number,
  options_: DisplayOptions = {},
): DisplayResult {
  const reply = options_.oracle && role === 'assistant' ? splitReply(content) : null;
  let text = runRegexChain(reply?.text ?? content, scripts, {
    placement: role === 'user' ? 1 : 2,
    isMarkdown: true,
    isPrompt: false,
    depth,
    macros,
  });
  // 宏替换放在正则之后:开场白的 {{user}} 要展开,正则 replaceString 里带的宏也一并覆盖
  text = substituteMacros(text, macros);
  const options: string[] = reply?.options ?? [];
  const m = OPTION_TEMPLATE_RE.exec(text);
  if (m) options.push(...parseOptions(m[1]));
  // <q content="问题"><a>回答</a></q> 多组选项(思客大调查协议)
  const groups: OptionGroup[] = [];
  text = text.replace(/<q\b[^>]*content="([^"]*)"[^>]*>([\s\S]*?)<\/q>/gi, (_, q: string, body: string) => {
    const answers = Array.from(body.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi))
      .map((x) => x[1].replace(/<[^>]*>/g, '').trim())
      .filter(Boolean);
    if (answers.length) groups.push({ question: q.trim(), answers });
    return '';
  });
  // simple_thinking 折叠为可展开思考块(显示层)
  text = text.replace(/<simple_thinking\b[^>]*>([\s\S]*?)<\/simple_thinking>/gi, (_, inner: string) =>
    `<details class="mv-panel"><summary>思考过程</summary><div class="mv-panel__body">${escapeHtml(inner).replace(/\n/g, '<br>')}</div></details>`,
  );
  // fence 块:选项 UI 移除(改自有按钮);script 壳转 details 面板;其余解包保留内部 HTML
  text = text.replace(/```html[\s\S]*?```/g, (block) => {
    if (block.includes('dream-option-ui')) return '';
    const panel = shellToPanel(block);
    if (panel) return panel;
    return block.replace(/^```html\n?/, '').replace(/\n?```$/, '');
  });
  // 裸(无 fence)选项 UI 块移除
  text = text.replace(/<div class="dream-option-ui"[\s\S]*?<\/script>/gi, '');
  // 裸 script 壳转 details 面板
  text = text.replace(/<div class="[^"]*-ui"[\s\S]*?<\/script>/gi, (block) => shellToPanel(block) ?? '');
  const hasHtml = /<[a-z!][^>]*>/i.test(text);
  const markdown = options_.markdown !== false;
  let html: string;
  if (hasHtml) {
    // 含 HTML(卡内协议/面板):结构保留,仅按空行补段落
    html = paragraphize(sanitizeHtml(text));
  } else if (markdown) {
    html = markdownToHtml(escapeHtml(text));
  } else {
    html = escapeHtml(text).replace(/\n/g, '<br>');
  }
  for (const { title, body } of reply?.panels ?? []) {
    html += '<details class="mv-panel"><summary>' + title + '</summary><div class="mv-panel__body">' +
      escapeHtml(body).replace(/\n/g, '<br>') + '</div></details>';
  }
  return { html, options, groups };
}