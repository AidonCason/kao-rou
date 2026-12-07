/**
 * 录制 TapTap 需要的「实机录屏」（gameplay_demo_video）。
 *
 * 做法：在真实游戏页里用真实点击驱动一段连续玩法（取肉 → 翻面 → 装盘 → 烤糊丢弃 → 换火力），
 * 同时把游戏 canvas 逐帧画到 720×1280 的合成 canvas 上，用 MediaRecorder 采集；
 * 录完用 ffmpeg 转成标准 H.264 mp4（MediaRecorder 直接出的分片容器时长读不准，不能直接上传），
 * 最后在浏览器里回读一次成品的时长和尺寸。
 *
 * 产物：store/gameplay-demo.mp4（720×1280 竖屏，≥15 秒，无人声/字幕/设备 UI）
 *
 * 用法：npm run build && node scripts/record-demo.mjs
 */
import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, statSync, rmSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ffmpeg = require('@ffmpeg-installer/ffmpeg').path;

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'store');
mkdirSync(outDir, { recursive: true });
const rawPath = join(outDir, '.demo-raw.webm');
const outPath = join(outDir, 'gameplay-demo.mp4');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const RECORD_MS = 21000;

const port = 4197;
const server = spawn(process.execPath, [join(root, 'scripts/serve-static.mjs'), join(root, 'dist'), String(port)], {
  cwd: root,
  stdio: ['ignore', 'pipe', 'pipe'],
});
await wait(1200);

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--disable-gpu-sandbox'],
});

try {
  const page = await browser.newPage({ viewport: { width: 720, height: 1280 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto(`http://127.0.0.1:${port}`, { waitUntil: 'load' });
  await wait(1400);

  const box = await page.locator('#game-root canvas').boundingBox();
  const scale = await page.evaluate(() => {
    const g = window.__KAOROU_GAME;
    return { kx: g.scale.displaySize.width / g.scale.width, ky: g.scale.displaySize.height / g.scale.height };
  });
  const css = (p) => ({ x: box.x + p.x * scale.kx, y: box.y + p.y * scale.ky });
  const rects = () =>
    page.evaluate(() => {
      const s = window.__KAOROU_GAME.scene.getScene('play');
      const pick = (r) => ({ x: r.centerX, y: r.centerY });
      return { heat: s.heatRects.map(pick), tray: s.trayRects.map(pick), slot: s.slotRects.map(pick) };
    });
  const state = () =>
    page.evaluate(() => {
      const g = window.__KAOROU_GAME.scene.getScene('play').grill;
      return {
        heat: g.heat,
        score: g.score,
        served: g.served,
        burnt: g.burnt,
        slots: g.slots.map((p) =>
          p ? { kind: p.kind, side: p.side, progress: [p.progress[0], p.progress[1]], status: p.status } : null,
        ),
      };
    });
  const clickAt = async (p) => {
    const c = css(p);
    await page.mouse.click(c.x, c.y);
    await wait(50);
  };

  const R = await rects();
  const tray = (i) => clickAt(R.tray[i]); // 0 牛排 / 1 牛五花 / 2 牛肉卷
  const slot = (i) => clickAt(R.slot[i]);
  const heat = (i) => clickAt(R.heat[i]);

  // ---------- 开始录制：合成 canvas 720×1280，逐帧抄游戏画面 ----------
  await page.evaluate(() => {
    const src = document.querySelector('#game-root canvas');
    const comp = document.createElement('canvas');
    comp.width = 720;
    comp.height = 1280;
    const ctx = comp.getContext('2d');
    const rec = { chunks: [], done: false, b64: '' };
    const loop = () => {
      ctx.drawImage(src, 0, 0, comp.width, comp.height);
      rec.raf = requestAnimationFrame(loop);
    };
    loop();
    const mr = new MediaRecorder(comp.captureStream(30), {
      mimeType: 'video/webm;codecs=vp9',
      videoBitsPerSecond: 8_000_000,
    });
    mr.ondataavailable = (e) => {
      if (e.data.size) rec.chunks.push(e.data);
    };
    mr.onstop = async () => {
      const blob = new Blob(rec.chunks, { type: 'video/webm' });
      const buf = new Uint8Array(await blob.arrayBuffer());
      let bin = '';
      const step = 0x8000;
      for (let i = 0; i < buf.length; i += step) bin += String.fromCharCode.apply(null, buf.subarray(i, i + step));
      rec.b64 = btoa(bin);
      rec.done = true;
    };
    mr.start(500);
    rec.mr = mr;
    window.__REC = rec;
  });

  // ---------- 连续玩法（真实点击）----------
  const t0 = Date.now();
  let pick = 2; // 先放熟得最快的牛肉卷，保证开头几秒就能看到翻面和装盘
  let switched = 0;
  while (Date.now() - t0 < RECORD_MS) {
    const elapsed = Date.now() - t0;
    if (elapsed > 8000 && switched === 0) {
      await heat(2); // 猛火
      switched = 1;
    } else if (elapsed > 15000 && switched === 1) {
      await heat(0); // 小火
      switched = 2;
    }
    const s = await state();
    // 9 秒起：先保证 2 号烤位有肉，然后 9~15 秒完全不管它，让它烤糊，好把「烤糊 → 丢掉」演示到
    const neglect = elapsed > 9000 && elapsed < 15000;
    if (neglect) {
      let guard = 0;
      while ((await state()).slots[1] === null && guard++ < 6) {
        await tray(pick);
        pick = (pick + 1) % 3;
      }
    }
    for (let i = 0; i < s.slots.length; i++) {
      const p = s.slots[i];
      if (!p) continue;
      if (neglect && i === 1) continue;
      if (p.status === 'burnt' || p.status === 'ready') {
        await slot(i); // 糊了丢掉 / 熟了装盘
        continue;
      }
      if (p.status === 'cooking' && p.progress[p.side] >= 1) {
        await slot(i); // 受热这面熟了 → 翻面
      }
    }
    const empty = s.slots.filter((p) => !p).length;
    if (empty >= 2) {
      await tray(pick);
      pick = (pick + 1) % 3;
    }
    await wait(220);
  }

  const final = await state();
  console.log(`玩法结束：得分 ${final.score} · 已装盘 ${final.served} · 烤糊 ${final.burnt}`);

  // ---------- 停止录制并取回数据 ----------
  await page.evaluate(() => window.__REC.mr.stop());
  const b64 = await page.evaluate(async () => {
    while (!window.__REC.done) await new Promise((r) => setTimeout(r, 100));
    return window.__REC.b64;
  });
  if (errors.length) throw new Error('游戏页运行期错误：' + errors.slice(0, 3).join(' | '));
  await page.close();

  writeFileSync(rawPath, Buffer.from(b64, 'base64'));
} finally {
  await browser.close();
  server.kill();
}

// ---------- 转成标准 H.264 mp4 ----------
{
  const r = spawnSync(
    ffmpeg,
    ['-y', '-i', rawPath, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '30', '-movflags', '+faststart', outPath],
    { encoding: 'utf8' },
  );
  if (r.status !== 0) {
    console.error(r.stderr?.split('\n').slice(-20).join('\n'));
    throw new Error('ffmpeg 转码失败');
  }
  if (existsSync(rawPath)) rmSync(rawPath);
}

// ---------- 回读成品：时长与尺寸必须达标 ----------
{
  const port2 = 4196;
  const server2 = spawn(process.execPath, [join(root, 'scripts/serve-static.mjs'), outDir, String(port2)], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await wait(1000);
  const browser2 = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu-sandbox'],
  });
  try {
    const p = await browser2.newPage();
    await p.setContent(
      `<body style="margin:0"><video id="v" src="http://127.0.0.1:${port2}/gameplay-demo.mp4" muted></video></body>`,
    );
    await p.waitForFunction(() => document.getElementById('v').readyState >= 1, null, { timeout: 20000 });
    const meta = await p.evaluate(() => {
      const v = document.getElementById('v');
      return { duration: v.duration, width: v.videoWidth, height: v.videoHeight };
    });
    console.log(`回读成品：${meta.width}×${meta.height} · ${meta.duration.toFixed(2)} 秒`);
    if (!(meta.duration >= 15)) throw new Error(`录屏时长不足（${meta.duration}），需要 ≥15 秒`);
    if (meta.width < 540 || meta.height < 540) throw new Error(`录屏尺寸不达标：${meta.width}×${meta.height}`);
  } finally {
    await browser2.close();
    server2.kill();
  }
}

console.log(`✓ store/gameplay-demo.mp4（${(statSync(outPath).size / 1024 / 1024).toFixed(2)} MB）`);
