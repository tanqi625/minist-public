/**
 * gen-icons.mjs — 从 public/icon.svg 生成 PWA 图标。
 *
 * manifest.webmanifest 声明了 icon-192.png / icon-512.png;这两个文件缺失时
 * Chrome 判定不满足可安装条件(「无法安装」),iOS 添加到主屏也只能拿到网页截图。
 * 图标是二进制产物、由 SVG 唯一来源生成,故入库以便静态托管直接命中。
 *
 * 用法:npm run icons --workspace @minist/tavern
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const svg = readFileSync(path.join(ROOT, 'public', 'icon.svg'));

const TARGETS = [
  { size: 512, file: 'icon-512.png' },
  { size: 192, file: 'icon-192.png' },
  // iOS 不读 manifest,添加到主屏用 apple-touch-icon(180×180)
  { size: 180, file: 'apple-touch-icon.png' },
  { size: 32, file: 'favicon-32.png' },
];

for (const { size, file } of TARGETS) {
  const out = path.join(ROOT, 'public', file);
  await sharp(svg, { density: 384 })
    .resize(size, size)
    .png()
    .toFile(out);
  console.log(`✓ ${file} ${size}×${size}`);
}
