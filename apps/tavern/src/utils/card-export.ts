/**
 * 人物卡导出 — 导出 JSON(V2 结构)与 PNG(把卡 JSON 写回 tEXt chara/ccv3)。
 *
 * PNG 来源优先级:内嵌 image dataURL → 外置 imageRef(尝试拉取)→ 生成占位图(canvas)。
 * 占位图用于「JSON 导入、没有图片」的卡,保证导出的 PNG 仍可被 ST 读回。
 */
import { writeCharacterToPng } from '@minist/core';
import type { LocalCharacter } from '../store/characters';

/** 文件名安全化(去非法字符)。 */
function safeName(name: string): string {
  return (name || 'character').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'character';
}

/** 触发浏览器下载。 */
function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** dataURL → 字节。 */
function dataUrlToBytes(dataUrl: string): Uint8Array | null {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl);
  if (!m) return null;
  const payload = m[3];
  if (m[2]) {
    const bin = atob(payload);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new TextEncoder().encode(decodeURIComponent(payload));
}

/** 生成占位 PNG(canvas):暖色渐变 + 角色名,供无图卡导出。 */
async function placeholderPng(name: string): Promise<Uint8Array> {
  const w = 400;
  const h = 600;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas unavailable');
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#fbf3e3');
  grad.addColorStop(1, '#e8d6b4');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#8a6b3a';
  ctx.font = '600 28px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const label = (name || '未命名角色').slice(0, 12);
  ctx.fillText(label, w / 2, h / 2);
  ctx.font = '400 14px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('minist · 无图卡占位', w / 2, h / 2 + 34);
  const blob: Blob | null = await new Promise((r) => canvas.toBlob((b) => r(b), 'image/png'));
  if (!blob) throw new Error('canvas.toBlob failed');
  return new Uint8Array(await blob.arrayBuffer());
}

/** 取卡的 PNG 字节(内嵌 → 外置 → 占位)。 */
async function cardPngBytes(rec: LocalCharacter): Promise<Uint8Array> {
  if (rec.image) {
    const bytes = dataUrlToBytes(rec.image);
    if (bytes) return bytes;
  }
  if (rec.imageRef?.uri) {
    try {
      const res = await fetch(rec.imageRef.uri);
      if (res.ok) return new Uint8Array(await res.arrayBuffer());
    } catch {
      // 后端不可达 → 占位图兜底
    }
  }
  return placeholderPng(rec.card.data?.name || '未命名角色');
}

/** 导出人物卡 JSON(规范化后的 V2/V3 结构)。 */
export function exportCardJson(rec: LocalCharacter): void {
  const text = JSON.stringify(rec.card, null, 4);
  download(new Blob([text], { type: 'application/json' }), `${safeName(rec.card.data?.name)}.json`);
}

/** 导出人物卡 PNG(卡 JSON 写入 chara + ccv3 tEXt)。 */
export async function exportCardPng(rec: LocalCharacter): Promise<void> {
  const bytes = await cardPngBytes(rec);
  const json = JSON.stringify(rec.card);
  const png = writeCharacterToPng(bytes, json);
  download(new Blob([png], { type: 'image/png' }), `${safeName(rec.card.data?.name)}.png`);
}
