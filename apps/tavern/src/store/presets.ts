/** ST 预设与声明式助手配置。保留原文，按选择和手动覆盖重建注入。 */
import { defaults, oracleGroups, toggleOption, afterReply, type OracleGroup, type OracleSettings } from '../utils/meow';
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import { STORES, getAll, put, del, kvGet, kvPut } from '../db/idb';
import { parseRegexScripts, type RegexScript } from '../utils/regex';
import { useConfigStore } from './config';

export const sectionLabels = new Map([
  ['charDescription', '角色描述'], ['charPersonality', '角色性格'], ['scenario', '场景'],
  ['worldInfoBefore', '角色前世界书'], ['worldInfoAfter', '角色后世界书'], ['dialogueExamples', '示例对话'],
]);

export interface PresetInjection {
  section?: string;
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AdapterOption {
  description?: string;
  variable_id?: string;
  id?: string;
  label: string;
  type?: string;
  match?: { below?: string; above?: string };
  enable?: Array<string | { name?: string; regex?: string; flags?: string }>;
  disable?: Array<string | { name?: string; regex?: string; flags?: string }>;
}

export interface AdapterGroup {
  id: string;
  label: string;
  mode: 'single' | 'multiple';
  disable_group?: AdapterOption['enable'];
  enable_group?: AdapterOption['enable'];
  options: AdapterOption[];
}

export interface AdapterConfig {
  title?: string;
  groups: AdapterGroup[];
}

export interface StPresetRecord {
  /** 记录 id(STORES.presets keyPath=name)。 */
  name: string;
  title: string;
  importedAt: number;
  sampling: {
    temperature?: number;
    max_tokens?: number;
    top_p?: number;
    frequency_penalty?: number;
    presence_penalty?: number;
    context_window?: number;
  };
  pre: PresetInjection[];
  post: PresetInjection[];
  depth?: Array<PresetInjection & { depth: number; order: number }>;
  sections?: string[];
  oracle?: OracleGroup[];
  settings?: OracleSettings;
  overrides?: Record<string, boolean>;
  regexScripts: RegexScript[];
  /** 出厂预设原文(适配器重算开关用)。 */
  st?: Record<string, unknown>;
  adapter?: AdapterConfig | null;
  /** groupId → 选中 optionId 列表。 */
  selections?: Record<string, string[]>;
  adapterValues?: Record<string, string>;
}

const KV_GLOBAL_REGEX = 'globalRegex';

export interface StPrompt {
  injection_position?: number;
  injection_depth?: number;
  injection_order?: number;
  identifier?: string;
  name?: string;
  role?: string;
  content?: string;
  enabled?: boolean;
  marker?: boolean;
}

type Entry = { identifier: string; enabled?: boolean };

export function layout(st: Record<string, unknown>) {
  const prompts = (Array.isArray(st.prompts) ? st.prompts as StPrompt[] : [])
    .filter((p): p is StPrompt & { identifier: string } => typeof p?.identifier === 'string');
  const orders = Array.isArray(st.prompt_order) ? st.prompt_order : [];
  const nested = orders.filter(o => Array.isArray(o?.order) && o.order.length);
  const selected = nested.find(o => Number(o.character_id) === 100001) ?? nested[0];
  const entries: Entry[] = (selected?.order ?? orders).filter((e: Entry) => typeof e?.identifier === 'string');
  const order: Entry[] = entries.length ? entries : prompts.map(({ identifier }) => ({ identifier }));
  return { prompts, order };
}

function helperConfig(st: Record<string, unknown>): AdapterConfig | null {
  const ext = st.extensions as { tavern_helper?: unknown };
  const helper = ext?.tavern_helper;
  const groups: AdapterGroup[] = [];
  const titles: string[] = [];
  const seen = new Set<string>();
  function visit(nodes: unknown) {
    if (!Array.isArray(nodes)) return;
    for (const node of nodes) {
      if (node?.enabled === false) continue;
      if (Array.isArray(node)) { visit(node); continue; }
      visit(node?.scripts ?? node?.children);
      const data = node?.data;
      if (!Array.isArray(data?.groups)) continue;
      const title = data.title || node.name || '助手';
      titles.push(title);
      for (const g of data.groups) {
        if (!g?.id || !Array.isArray(g.options)) continue;
        let id = g.id;
        while (seen.has(id)) id = titles.length + '/' + id;
        seen.add(id);
        groups.push({ ...g, id, label: (titles.length > 1 ? title + ' · ' : '') + (g.label || g.id),
          options: g.options.filter((o: AdapterOption) => o && typeof o === 'object') });
      }
    }
  }
  visit(Array.isArray(helper) ? helper : (helper as { scripts?: unknown })?.scripts);
  return groups.length ? { title: titles.join(' / '), groups } : null;
}

type NameRule = string | { name?: string; regex?: string; flags?: string };

function ruleHits(rule: NameRule, name: string): boolean {
  if (typeof rule === 'string') return rule === name;
  if (rule.name !== undefined) return rule.name === name;
  if (rule.regex !== undefined) {
    try {
      return new RegExp(rule.regex, rule.flags ?? '').test(name);
    } catch {
      return false;
    }
  }
  return false;
}

function parseFindFlags(src: string): RegExp | null {
  const m = /^\/([\s\S]*)\/([a-z]*)$/.exec(src.trim());
  try {
    return m ? new RegExp(m[1], m[2].replace(/[gy]/g, '')) : new RegExp(src, '');
  } catch {
    return null;
  }
}

/** between 动态组:order 中 below/above marker 之间的 prompts 生成选项。 */
export function expandGroupOptions(group: AdapterGroup, prompts: StPrompt[], order: Array<{ identifier: string; enabled?: boolean }>): AdapterOption[] {
  const out: AdapterOption[] = [];
  for (const opt of group.options ?? []) {
    if (opt.type === 'between' && opt.match?.below && opt.match?.above) {
      const below = parseFindFlags(opt.match.below);
      const above = parseFindFlags(opt.match.above);
      if (!below || !above) continue;
      const names = order.map((e) => prompts.find((p) => p.identifier === e.identifier)?.name ?? '');
      const bi = names.findIndex((n) => below.test(n));
      const ai = names.findIndex((n, i) => i > bi && above.test(n));
      if (bi < 0 || ai < 0 || ai <= bi) continue;
      for (let i = bi + 1; i < ai; i++) {
        const n = names[i];
        if (n) out.push({ id: n, label: n, enable: [n], disable: [] });
      }
      continue;
    }
    if (['check_reasoner_format','var_input','global_var_input'].includes(opt.type ?? '')) continue;
    if (opt.id || opt.label) out.push({ ...opt, id: opt.id || opt.label, label: opt.label || opt.id! });
  }
  return out;
}

/** 动态组:选项由 between marker 之间的 prompts 生成。 */
export function isDynamicGroup(group: AdapterGroup): boolean {
  return (group.options ?? []).some((o) => o.type === 'between');
}

/** 从出厂 enabled + selections 重算每个 prompt 的开关。 */
export function computeEnabled(rec: StPresetRecord): Map<string, boolean> {
  const st = rec.st ?? {};
  const { prompts, order } = layout(st);
  const enabled = new Map(prompts.map(p => [p.identifier, p.enabled !== false]));
  for (const e of order) if (typeof e.enabled === 'boolean') enabled.set(e.identifier, e.enabled);
  const applyRules = (rules: AdapterOption['enable'], value: boolean): void => {
    if (!Array.isArray(rules)) return;
    for (const rule of rules) {
      if (!rule) continue;
      for (const p of prompts) {
        if (p.name && ruleHits(rule, p.name)) enabled.set(p.identifier ?? '', value);
      }
    }
  };
  for (const group of rec.adapter?.groups ?? []) {
    const sel = Object.prototype.hasOwnProperty.call(rec.selections ?? {}, group.id) ? rec.selections?.[group.id] : undefined;
    if (!Array.isArray(sel)) continue;
    if (group.mode === 'single') {
      applyRules(group.disable_group, false);
      applyRules(group.enable_group, true);
    }
    const expanded = expandGroupOptions(group, prompts, order);
    // 动态(between)多选组:勾选集为权威——未勾选的出厂启用项也要关掉
    if (isDynamicGroup(group)) {
      for (const o of expanded) {
        const p = prompts.find((x) => x.name === o.id);
        if (p) enabled.set(p.identifier ?? '', sel.includes(o.id ?? ''));
      }
    }
    for (const id of sel) {
      const opt = expanded.find((o) => o.id === id);
      if (!opt) continue;
      applyRules(opt.enable, true);
      applyRules(opt.disable, false);
    }
  }
  for (const [id, value] of Object.entries(rec.overrides ?? {})) enabled.set(id, value);
  return enabled;
}

export function mapStPreset(
  st: Record<string, unknown>,
  title: string,
  enabledOverride?: Map<string, boolean>,
): StPresetRecord {
  const { prompts, order } = layout(st);
  const byId = new Map(prompts.map(p => [p.identifier, p]));
  const pre: PresetInjection[] = [];
  const post: PresetInjection[] = [];
  const depth: NonNullable<StPresetRecord['depth']> = [];
  const sections = new Set<string>();
  let target = pre;
  for (const entry of order) {
    if (entry.identifier === 'chatHistory') { target = post; continue; }
    const p = byId.get(entry.identifier);
    if (sections.has(entry.identifier)) continue;
    if (sectionLabels.has(entry.identifier)) {
      sections.add(entry.identifier);
      if (enabledOverride?.get(entry.identifier) ?? entry.enabled ?? p?.enabled ?? true) {
        target.push({ section: entry.identifier, role: 'system', content: '' });
      }
      continue;
    }
    if (!p || !(enabledOverride?.get(entry.identifier) ?? entry.enabled ?? p.enabled ?? true)) continue;
    const content = typeof p.content === 'string' ? p.content.trim() : '';
    if (!content) continue;
    const item: PresetInjection = { role: p.role === 'user' || p.role === 'assistant' ? p.role : 'system', content };
    if (Number(p.injection_position) === 1) {
      depth.push({ ...item, depth: Math.max(0, Math.floor(Number(p.injection_depth ?? 4) || 0)),
        order: Number(p.injection_order ?? 100) || 0 });
    } else target.push(item);
  }
  const num = (v: unknown): number | undefined =>
    typeof v === 'number' && Number.isFinite(v) ? v : undefined;
  const adapter = helperConfig(st);
  const oracle = oracleGroups(order.flatMap(e => byId.get(e.identifier) ?? []));
  const ext = st.extensions as { regex_scripts?: unknown; SPreset?: { RegexBinding?: { regexes?: unknown } } };
  const regexScripts = parseRegexScripts(ext?.regex_scripts);
  for (const script of parseRegexScripts(ext?.SPreset?.RegexBinding?.regexes)) {
    if (!regexScripts.some(r => script.id ? r.id === script.id : r.findRegex === script.findRegex && r.scriptName === script.scriptName)) {
      regexScripts.push(script);
    }
  }
  return {
    name: `preset_${Date.now().toString(36)}`,
    title,
    importedAt: Date.now(),
    sampling: {
      temperature: num(st.temperature),
      max_tokens: num(st.openai_max_tokens ?? st.max_tokens),
      top_p: num(st.top_p),
      frequency_penalty: num(st.frequency_penalty),
      presence_penalty: num(st.presence_penalty),
      context_window: num(st.openai_max_context ?? st.context_window),
    },
    pre,
    post,
    depth,
    sections: [...sections],
    regexScripts,
    oracle,
    settings: oracle ? { ...defaults } : undefined,
    st,
    adapter,
    selections: {},
  };
}

export function initialSelection(group: AdapterGroup, opts: AdapterOption[], rec: StPresetRecord) {
  const { prompts } = layout(rec.st ?? {});
  const enabled = computeEnabled(rec);
  const matches = opts.filter(o => o.enable?.length &&
    o.enable.every(rule => prompts.some(p => p.name && ruleHits(rule, p.name) && enabled.get(p.identifier))) &&
    !o.disable?.some(rule => prompts.some(p => p.name && ruleHits(rule, p.name) && enabled.get(p.identifier))));
  if (group.mode === 'single') matches.sort((a,b) => (b.enable?.length ?? 0) - (a.enable?.length ?? 0));
  return matches.slice(0, group.mode === 'single' ? 1 : undefined).map(o => o.id!);
}

export const usePresetsStore = defineStore('presets', () => {
  const list = ref<StPresetRecord[]>([]);
  const globalRegex = ref<RegexScript[]>([]);
  const config = useConfigStore();

  const activePreset = computed(
    () => list.value.find((p) => p.name === config.config.activePresetId) ?? null,
  );

  function rebuild(rec: StPresetRecord): StPresetRecord {
    if (!rec.st) return rec;
    const updated = { ...rec, adapter: helperConfig(rec.st) };
    const { pre, post, depth, sections, sampling, oracle, regexScripts } = mapStPreset(rec.st, rec.title, computeEnabled(updated));
    return { ...updated, pre, post, depth, sections, sampling, oracle, regexScripts,
      settings: oracle ? { ...defaults, ...rec.settings } : undefined };
  }

  async function savePreset(rec: StPresetRecord) {
    const updated = rebuild(rec);
    await put(STORES.presets, updated);
    list.value = list.value.map(p => p.name === updated.name ? updated : p);
  }

  async function togglePrompt(id: string) {
    const rec = activePreset.value;
    if (rec) await savePreset({ ...rec, overrides: { ...rec.overrides, ...toggleOption(rec.oracle ?? [], computeEnabled(rec), id) } });
  }

  async function saveOracle(settings: OracleSettings, changes: Record<string, boolean>) {
    const rec = activePreset.value;
    if (rec?.oracle) await savePreset({ ...rec, settings, overrides: { ...rec.overrides, ...changes } });
  }

  async function finishOracle(snapshot: StPresetRecord) {
    const rec = list.value.find(r => r.name === snapshot.name);
    if (!rec?.settings || rec !== snapshot) return;
    const next = afterReply(rec.settings);
    if (next.mode !== rec.settings.mode || next.note !== rec.settings.note) {
      await savePreset({ ...rec, settings: next });
    }
  }

  async function resetPreset() {
    const rec = activePreset.value;
    if (rec) await savePreset({ ...rec, overrides: {}, selections: {} });
  }

  async function load(): Promise<void> {
    list.value = (await getAll<StPresetRecord>(STORES.presets)).map(rebuild);
    globalRegex.value = (await kvGet<RegexScript[]>(KV_GLOBAL_REGEX)) ?? [];
  }

  async function importPreset(json: unknown, title: string): Promise<StPresetRecord> {
    const rec = mapStPreset(json as Record<string, unknown>, title);
    await put(STORES.presets, rec);
    list.value = [...list.value, rec];
    return rec;
  }

  async function removePreset(name: string): Promise<void> {
    await del(STORES.presets, name);
    list.value = list.value.filter((p) => p.name !== name);
    if (config.config.activePresetId === name) {
      await config.update({ activePresetId: undefined });
    }
  }

  async function activate(name: string | undefined): Promise<void> {
    await config.update({ activePresetId: name });
  }

  /** 适配器选项切换:single 互斥(再点取消),multiple 累加;重算注入并持久化。 */
  async function setSelection(presetName: string, groupId: string, optionId: string): Promise<void> {
    const rec = list.value.find((p) => p.name === presetName);
    if (!rec?.adapter || !rec.st) return;
    const group = rec.adapter.groups.find((g) => g.id === groupId);
    if (!group) return;
    const selections = { ...(rec.selections ?? {}) };
    const { prompts, order } = layout(rec.st);
    const expanded = expandGroupOptions(group, prompts, order);
    // 动态多选组首次交互:以出厂启用项为初始勾选集,之后勾选集权威
    const cur = selections[groupId] ?? initialSelection(group, expanded, rec);
    if (group.mode === 'single') {
      selections[groupId] = cur[0] === optionId ? [] : [optionId];
    } else {
      selections[groupId] = cur.includes(optionId) ? cur.filter((x) => x !== optionId) : [...cur, optionId];
    }
    await savePreset({ ...rec, selections });
  }

  async function saveAdapterValue(key: string, value: string) {
    const rec = activePreset.value;
    if (rec) await savePreset({ ...rec, adapterValues: { ...rec.adapterValues, [key]: value } });
  }

  async function saveGlobal(): Promise<void> {
    await kvPut(KV_GLOBAL_REGEX, globalRegex.value);
  }

  async function importGlobalRegex(json: unknown): Promise<number> {
    const scripts = parseRegexScripts(json).map((s) => ({
      ...s,
      id: s.id || `g_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    }));
    globalRegex.value = [...globalRegex.value, ...scripts];
    await saveGlobal();
    return scripts.length;
  }

  async function toggleGlobal(id: string): Promise<void> {
    globalRegex.value = globalRegex.value.map((s) =>
      s.id === id ? { ...s, disabled: !s.disabled } : s,
    );
    await saveGlobal();
  }

  async function removeGlobal(id: string): Promise<void> {
    globalRegex.value = globalRegex.value.filter((s) => s.id !== id);
    await saveGlobal();
  }

  return {
    list,
    globalRegex,
    activePreset,
    load,
    importPreset,
    removePreset,
    activate,
    setSelection, saveAdapterValue, togglePrompt, resetPreset, saveOracle, finishOracle,
    importGlobalRegex,
    toggleGlobal,
    removeGlobal,
  };
});