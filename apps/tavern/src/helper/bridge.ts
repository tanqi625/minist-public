import jquery from 'jquery/dist/jquery.min.js?raw';
import runtime from './helper.js?raw';

export const frameDoc = '<!doctype html><meta charset="utf-8">' +
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; font-src data:; media-src data: blob:; base-uri \'none\'; form-action \'none\'">' +
  '<style>body{background:#262634;color:#ececfb;margin:0}</style><body>' +
  '<script>' + jquery + '</script><script>' + runtime + '</script>';

export interface HelperScript { key: string; id: string; name: string; source: string; preset: boolean; blocked: boolean; module: boolean; nativePanel: boolean; buttons: string[]; data: Data }
export type Data = Record<string, unknown>;
export type Saved = { chat?: Data; script?: Data; global?: Data };

export function scriptsFor(ext: unknown, prefix: string, preset: boolean) {
  const helper = (ext as { tavern_helper?: { scripts?: unknown } })?.tavern_helper;
  const result: HelperScript[] = [];
  function visit(nodes: unknown) {
    if (!Array.isArray(nodes)) return;
    for (const node of nodes) {
      if (!node || node.enabled === false) continue;
      if (Array.isArray(node)) { visit(node); continue; }
      visit(node.scripts ?? node.children);
      const source = node.content;
      if (typeof source !== 'string' || !source.trim()) continue;
      const id = String(node.id || result.length);
      const blocked = source.includes('regex_bind/inject.js');
      const buttons = node.button?.enabled && Array.isArray(node.button.buttons)
        ? node.button.buttons.filter((b: { visible?: boolean; name?: string }) => b?.visible !== false && typeof b?.name === 'string')
          .map((b: { name: string }) => b.name) : [];
      const data = node.data && typeof node.data === 'object' ? node.data : {};
      const module = /^\s*import\s*(?:['"{*]|[\w$]+\s*(?:,|from\b))/m.test(source);
      const nativePanel = preset && module && Array.isArray(data.groups) && data.groups.length > 0;
      result.push({ module, nativePanel, buttons, data, key: prefix + ':' + id, id, name: String(node.name || '助手脚本'), source, preset, blocked });
    }
  }
  visit(Array.isArray(helper) ? helper : helper?.scripts);
  return result.sort((a, b) => Number(b.nativePanel) - Number(a.nativePanel));
}

type Sync = () => Promise<Data>;
const active = new Set<Sync>();
export function registerSync(fn: Sync) {
  active.add(fn);
  return () => active.delete(fn);
}
export async function prepareHelpers() {
  const results = await Promise.all([...active].map(fn => fn()));
  const variables = new Map<string, string>();
  for (const data of results) for (const [key, value] of Object.entries(data)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') variables.set(key, String(value));
  }
  return variables;
}
