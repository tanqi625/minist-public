/**
 * 主题 store — ST 主题 JSON 导入 + 内置两套(参考「晴空放课后」「Celestial Macaron」)。
 *
 * 只取影响本前端渲染的字段(配色/气泡/边框/阴影/毛玻璃/气泡宽度),把激活主题映射成
 * 一组 CSS 变量写到 documentElement 上,组件样式统一用 var(--c-*) 消费。
 * 主题对象存 kv(与 globalRegex 同风格);config.activeThemeId 记录当前选择。
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { ThemeProfile, TavernConfig } from '@minist/shared';
import { kvGet, kvPut } from '../db/idb';
import { useConfigStore } from './config';

const KV_THEMES = 'themes';

/** 内置主题:原暗色配色 + 用户提供的两份 ST 主题配色(不含其自定义 CSS/内嵌字体)。 */
export const BUILTIN_THEMES: ThemeProfile[] = [
  {
    name: '酒馆暗色',
    builtin: true,
    mainText: 'rgba(228, 228, 231, 1)',
    mutedText: 'rgba(161, 161, 170, 1)',
    faintText: 'rgba(113, 113, 122, 1)',
    accent: 'rgba(139, 92, 246, 1)',
    chatTint: 'rgba(21, 21, 31, 1)',
    panelTint: 'rgba(31, 31, 46, 1)',
    userBubble: 'rgba(139, 92, 246, 1)',
    botBubble: 'rgba(38, 38, 58, 1)',
    border: 'rgba(255, 255, 255, 0.13)',
    shadow: 'rgba(0, 0, 0, 0)',
    shadowWidth: 0,
    blurStrength: 0,
    chatWidth: 49,
    extras: {
      '--c-bg-1': '#1a1a26',
      '--c-radius': '14px',
      '--c-bubble-user-text': '#ffffff',
      '--c-bubble-border': 'transparent',
    },
  },
  {
    name: '晴空放课后',
    builtin: true,
    mainText: 'rgba(38, 60, 87, 1)',
    mutedText: 'rgba(82, 105, 128, 1)',
    faintText: 'rgba(120, 140, 160, 1)',
    accent: 'rgba(23, 107, 155, 1)',
    chatTint: 'rgba(237, 247, 255, 1)',
    panelTint: 'rgba(252, 253, 255, 1)',
    userBubble: 'rgba(214, 234, 250, 1)',
    botBubble: 'rgba(255, 255, 255, 1)',
    border: 'rgba(200, 220, 234, 1)',
    shadow: 'rgba(24, 60, 90, 0.12)',
    shadowWidth: 1,
    blurStrength: 10,
    chatWidth: 49,
    extras: { '--c-radius': '14px' },
  },
  {
    name: 'Celestial Macaron',
    builtin: true,
    mainText: 'rgba(229, 175, 162, 1)',
    mutedText: 'rgba(176, 178, 190, 1)',
    faintText: 'rgba(150, 156, 166, 1)',
    accent: 'rgba(157, 215, 198, 1)',
    chatTint: 'rgba(18, 26, 40, 0.9)',
    panelTint: 'rgba(23, 36, 55, 0.9)',
    userBubble: 'rgba(51, 67, 90, 0.7)',
    botBubble: 'rgba(23, 36, 55, 0.75)',
    border: 'rgba(60, 74, 110, 0.93)',
    shadow: 'rgba(0, 0, 0, 0.3)',
    shadowWidth: 1,
    blurStrength: 10,
    chatWidth: 58,
    extras: { '--c-radius': '14px' },
  },
];

/** 解析 CSS 颜色(rgba()/rgb()/#rgb/#rrggbb)为分量,失败返回 null。 */
function parseColor(input: string | undefined): { r: number; g: number; b: number; a: number } | null {
  if (!input) return null;
  const s = input.trim();
  const m = /^rgba?\(([^)]+)\)$/i.exec(s);
  if (m) {
    const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    if (parts.length >= 3 && parts.slice(0, 3).every((n) => Number.isFinite(n))) {
      return { r: parts[0], g: parts[1], b: parts[2], a: Number.isFinite(parts[3]) ? parts[3] : 1 };
    }
    return null;
  }
  const h = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (h) {
    const hex = h[1].length === 3 ? h[1].split('').map((c) => c + c).join('') : h[1];
    return {
      r: parseInt(hex.slice(0, 2), 16),
      g: parseInt(hex.slice(2, 4), 16),
      b: parseInt(hex.slice(4, 6), 16),
      a: 1,
    };
  }
  return null;
}

const rgba = (c: { r: number; g: number; b: number }, a: number): string =>
  `rgba(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)}, ${Math.round(a * 100) / 100})`;

/** 相对亮度(0–1),用于决定按钮上的文字色。 */
function luminance(c: { r: number; g: number; b: number }): number {
  return (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;
}

/** 主题 → CSS 变量表。 */
export function themeVars(t: ThemeProfile): Record<string, string> {
  const text = parseColor(t.mainText) ?? { r: 228, g: 228, b: 231, a: 1 };
  const accent = parseColor(t.accent) ?? { r: 139, g: 92, b: 246, a: 1 };
  const border = parseColor(t.border);
  // 浅色主题需要压深的语义色(错误/警告),深色主题保持亮色
  const light = luminance(text) < 0.5;
  const vars: Record<string, string> = {
    'color-scheme': light ? 'light' : 'dark',
    '--c-page': t.panelTint,
    '--c-bg-0': t.chatTint,
    '--c-bg-1': t.chatTint,
    '--c-bg-2': t.panelTint,
    '--c-surface': t.botBubble,
    '--c-text': t.mainText,
    '--c-text-soft': rgba(text, 0.75),
    '--c-text-muted': t.mutedText,
    '--c-text-faint': t.faintText,
    '--c-primary': t.accent,
    '--c-primary-2': t.accent,
    '--c-primary-rgb': `${Math.round(accent.r)}, ${Math.round(accent.g)}, ${Math.round(accent.b)}`,
    '--c-on-primary': luminance(accent) > 0.6 ? '#1b2430' : '#ffffff',
    '--c-fill-1': rgba(text, 0.05),
    '--c-fill-2': rgba(text, 0.09),
    '--c-line-1': border ? rgba(border, Math.min(1, (border.a || 1) * 0.8)) : rgba(text, 0.14),
    '--c-line-2': border ? t.border : rgba(text, 0.2),
    '--c-line-3': rgba(text, 0.3),
    '--c-danger': light ? '#c15f4a' : '#dc2626',
    '--c-danger-text': light ? '#a8452f' : '#fca5a5',
    '--c-warn': light ? '#b45309' : '#fbbf24',
    '--c-warn-soft': light ? 'rgba(233, 161, 46, 0.16)' : 'rgba(245, 158, 11, 0.15)',
    '--c-bubble-user': t.userBubble,
    '--c-bubble-bot': t.botBubble,
    '--c-bubble-user-text': t.mainText,
    '--c-bubble-bot-text': t.mainText,
    '--c-bubble-border': t.border,
    '--c-bubble-shadow': `${t.shadowWidth || 0}px ${t.shadowWidth || 0}px ${(t.shadowWidth || 0) * 4}px ${t.shadow}`,
    '--c-blur': `${t.blurStrength || 0}px`,
  };
  for (const [k, v] of Object.entries(t.extras ?? {})) vars[k] = v;
  return vars;
}

/** ST 主题 JSON → ThemeProfile(缺字段回退到 Celestial Macaron 风格)。 */
export function mapStTheme(json: Record<string, unknown>): ThemeProfile {
  const str = (k: string, fb: string): string =>
    typeof json[k] === 'string' && json[k] ? (json[k] as string) : fb;
  const num = (k: string, fb: number): number =>
    typeof json[k] === 'number' && Number.isFinite(json[k]) ? (json[k] as number) : fb;
  const name = typeof json.name === 'string' && json.name.trim() ? json.name.trim() : '导入主题';
  return {
    name,
    mainText: str('main_text_color', 'rgba(228, 228, 231, 1)'),
    mutedText: str('italics_text_color', 'rgba(161, 161, 170, 1)'),
    faintText: str('quote_text_color', 'rgba(113, 113, 122, 1)'),
    accent: str('underline_text_color', 'rgba(139, 92, 246, 1)'),
    chatTint: str('chat_tint_color', 'rgba(21, 21, 31, 1)'),
    panelTint: str('blur_tint_color', 'rgba(31, 31, 46, 1)'),
    userBubble: str('user_mes_blur_tint_color', 'rgba(139, 92, 246, 1)'),
    botBubble: str('bot_mes_blur_tint_color', 'rgba(38, 38, 58, 1)'),
    border: str('border_color', 'rgba(255, 255, 255, 0.12)'),
    shadow: str('shadow_color', 'rgba(0, 0, 0, 0.3)'),
    shadowWidth: num('shadow_width', 0),
    blurStrength: num('blur_strength', 0),
    chatWidth: num('chat_width', 49),
  };
}

/** 主题会覆盖的变量名单(切回默认时逐个清除)。 */
const THEME_VAR_KEYS = [
  'color-scheme',
  '--c-page', '--c-bg-0', '--c-bg-1', '--c-bg-2', '--c-surface',
  '--c-text', '--c-text-soft', '--c-text-muted', '--c-text-faint',
  '--c-primary', '--c-primary-2', '--c-primary-rgb', '--c-on-primary',
  '--c-fill-1', '--c-fill-2', '--c-line-1', '--c-line-2', '--c-line-3',
  '--c-danger', '--c-danger-text', '--c-warn', '--c-warn-soft',
  '--c-bubble-user', '--c-bubble-bot', '--c-bubble-user-text', '--c-bubble-bot-text',
  '--c-bubble-border', '--c-bubble-shadow', '--c-blur', '--c-radius', '--c-font',
];

function applyVars(vars: Record<string, string> | null): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  for (const k of THEME_VAR_KEYS) root.style.removeProperty(k);
  for (const [k, v] of Object.entries(vars ?? {})) root.style.setProperty(k, v);
}

export const useThemeStore = defineStore('theme', () => {
  const imported = ref<ThemeProfile[]>([]);
  const config = useConfigStore();

  const all = computed<ThemeProfile[]>(() => [...BUILTIN_THEMES, ...imported.value]);
  const active = computed<ThemeProfile | null>(
    () => all.value.find((t) => t.name === config.config.activeThemeId) ?? null,
  );

  async function load(): Promise<void> {
    imported.value = (await kvGet<ThemeProfile[]>(KV_THEMES)) ?? [];
    applyActive();
  }

  function applyActive(): void {
    applyVars(active.value ? themeVars(active.value) : null);
  }

  /** 切换主题:写入 config,并把主题自带 chat_width 设为聊天区宽度(ST 语义:居中窄栏)。 */
  async function setActive(name: string): Promise<void> {
    const t = all.value.find((x) => x.name === name);
    const patch: Partial<TavernConfig> = { activeThemeId: name || '' };
    if (t?.chatWidth) patch.chatAreaWidth = t.chatWidth;
    await config.update(patch);
    applyActive();
  }

  async function importTheme(json: unknown): Promise<ThemeProfile> {
    const rec = mapStTheme(json as Record<string, unknown>);
    imported.value = [...imported.value.filter((t) => t.name !== rec.name), rec];
    await kvPut(KV_THEMES, imported.value);
    return rec;
  }

  async function removeTheme(name: string): Promise<void> {
    imported.value = imported.value.filter((t) => t.name !== name);
    await kvPut(KV_THEMES, imported.value);
    if (config.config.activeThemeId === name) await setActive('');
  }

  return { imported, all, active, load, applyActive, setActive, importTheme, removeTheme };
});
