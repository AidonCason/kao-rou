/**
 * 把 dist/ 打成 h5.zip（TapTap H5 上传用）。
 *
 * ⚠️ TapTap CLI 的上传前预检要求（2026-11 实测 `materials +inspect`）：
 *   ZIP 根目录**必须且只能有一个游戏文件夹**，`index.html` 在该文件夹第一层：
 *
 *     h5.zip
 *       └── kao-rou/
 *             ├── index.html
 *             └── assets/...
 *
 * 旧做法（index.html 直接放 zip 根目录 + assets/ 并列）会被拒绝：
 *   "H5 ZIP root must contain exactly one game directory; found: assets, index.html"
 * 所以这里统一加一层 `kao-rou/` 前缀；上传前用 `npm run tap:inspect` 跑一次 CLI 预检兜底。
 *
 * 用法：node scripts/pack-h5.mjs
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { resolve, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createZip } from './lib-zip.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(root, 'dist');
const zipPath = resolve(root, 'h5.zip');
/** zip 根目录里唯一的游戏文件夹名（TapTap 只要求"唯一"，名字可自定） */
const GAME_DIR = 'kao-rou';

if (!existsSync(dist)) {
  console.error('✗ dist/ 不存在，请先运行 npm run build');
  process.exit(1);
}

function walk(dir, base = dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, base, out);
    else out.push({ full, rel: relative(base, full).split('\\').join('/') });
  }
  return out;
}

const files = walk(dist);

if (!files.some((f) => f.rel === 'index.html')) {
  console.error('✗ dist/ 根目录缺少 index.html —— 构建产物不完整');
  process.exit(1);
}

const bytes = createZip(
  zipPath,
  files.map((f) => ({ rel: `${GAME_DIR}/${f.rel}`, data: readFileSync(f.full) })),
);

console.log(`✓ 已生成 h5.zip（${(bytes / 1024).toFixed(1)} KB，${files.length} 个文件，根目录 ${GAME_DIR}/）`);
console.log('  下一步：npm run tap:inspect（本地预检）→ npm run tap:upload -- --yes（需 appId）');
