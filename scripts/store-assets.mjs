/**
 * 生成 TapTap 上架物料（可重复运行）。
 *
 * 产物（store/）：
 *   icon.png                  1024×1024  1:1（单主体、无文字、方图不切圆角）
 *   banner-1920x1080.png      1920×1080  16:9（只有游戏名，无 HUD / 无手机外框 / 无水印）
 *   square-1440x1440.png      1440×1440  1:1 海报（只有游戏名，无 HUD）
 *   screenshots/01-start.png … 05-full.png
 *                             1440×2560（720×1280 @DPR2，真实运行画面，只做采集不做改动）
 *
 * 说明：截图是真实游戏画面，用真实点击驱动；图标 / 宣传图里的肉直接复用游戏里的
 * 画法（src/core/game/meatArt.ts），所以商店图和实机是同一种肉；所有文字只有游戏名。
 *
 * 用法：npm run build && node scripts/store-assets.mjs
 */
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'store');
const shotDir = join(outDir, 'screenshots');
mkdirSync(shotDir, { recursive: true });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
/** 游戏名以 taptap.config.json 为准，避免宣传图和后台标题不一致 */
const TITLE = JSON.parse(readFileSync(join(root, 'taptap.config.json'), 'utf8')).appName;

/** 与 src/core/scenes/PlayScene.ts 的配色保持一致 */
const C = {
  bg: '#2b1b14',
  grill: '#3a3a3a',
  grillLine: '#2a2a2a',
  cream: '#ffe9b8',
};

/** 把游戏里的肉画法转成浏览器能直接跑的脚本（挂到 window.MeatArt） */
function meatArtScript() {
  const src = readFileSync(join(root, 'src/core/game/meatArt.ts'), 'utf8');
  const out = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  return `const module = { exports: {} };\nconst exports = module.exports;\n${out}\nwindow.MeatArt = module.exports;`;
}

/** 烤盘：深灰圆角板 + 竖向烤纹 */
const grillSvg = (w, h, rx = 40) => {
  const lines = [];
  for (let x = 36; x < w - 20; x += 56) {
    lines.push(`<line x1="${x}" y1="24" x2="${x}" y2="${h - 24}" stroke="${C.grillLine}" stroke-width="8"/>`);
  }
  return `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
  <rect x="0" y="0" width="${w}" height="${h}" rx="${rx}" fill="${C.grill}"/>
  ${lines.join('')}
</svg>`;
};

const port = 4199;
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
  // ============ 1. 实机截图 720×1280 @DPR2 ============
  const page = await browser.newPage({ viewport: { width: 720, height: 1280 }, deviceScaleFactor: 2 });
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
  const shot = async (name) => {
    await page.screenshot({ path: join(shotDir, name) });
    console.log(`  ✓ screenshots/${name}`);
  };
  const rects = () =>
    page.evaluate(() => {
      const s = window.__KAOROU_GAME.scene.getScene('play');
      const pick = (r) => ({ x: r.centerX, y: r.centerY });
      return {
        heat: s.heatRects.map(pick),
        tray: s.trayRects.map(pick),
        slot: s.slotRects.map(pick),
      };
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
    await wait(60);
  };

  let R = await rects();
  const tray = (i) => clickAt(R.tray[i]); // 0 牛排 / 1 牛五花 / 2 牛肉卷
  const slot = (i) => clickAt(R.slot[i]);
  const heat = (i) => clickAt(R.heat[i]);
  /** 轮询到条件成立（超时抛错，避免静默拍到错误画面） */
  const until = async (label, fn, timeout = 30000) => {
    const t0 = Date.now();
    for (;;) {
      const s = await state();
      if (fn(s)) return s;
      if (Date.now() - t0 > timeout) throw new Error(`等待超时：${label}，当前 ${JSON.stringify(s)}`);
      await wait(80);
    }
  };

  // 01 开局：空烤盘 + 引导语
  await shot('01-start.png');

  // 02 上肉：按「熟得最快」的顺序放（牛肉卷 → 牛五花 → 牛排），
  //    否则等牛排第一面熟的时候牛肉卷早就烤糊了
  for (const i of [2, 1, 0]) await tray(i);
  await wait(700);
  await shot('02-cooking.png');

  // 03 每片各自在第一面熟的时候翻面，等第一片「两面都熟」
  for (const i of [0, 1, 2]) {
    await until(`槽 ${i} 第一面熟`, (s) => s.slots[i] && s.slots[i].progress[0] >= 1);
    await slot(i); // 翻面
  }
  await until('有肉两面都熟', (s) => s.slots.some((p) => p && p.status === 'ready'));
  await shot('03-ready.png');

  // 装盘一片（得分变化），再等一片烤糊
  {
    const s = await state();
    const i = s.slots.findIndex((p) => p && p.status === 'ready');
    await slot(i);
  }
  await until('有肉烤糊', (s) => s.slots.some((p) => p && p.status === 'burnt'));
  await shot('04-burnt.png');

  // 清掉烤糊的、装盘已熟的，然后猛火铺满 6 个烤位
  {
    const s = await state();
    for (let i = 0; i < s.slots.length; i++) {
      const p = s.slots[i];
      if (!p) continue;
      if (p.status === 'burnt' || p.status === 'ready') await slot(i);
    }
  }
  await heat(2); // 猛火
  // 铺满：只补到没有空位为止，避免多点一下冒出「烤盘满了」的提示
  for (const i of [0, 1, 2, 0, 1, 2, 0, 1, 2]) {
    const s = await state();
    if (s.slots.every((p) => p !== null)) break;
    await tray(i);
  }
  await wait(900);
  await shot('05-full.png');

  if (errors.length) throw new Error('游戏页运行期错误：' + errors.slice(0, 3).join(' | '));
  await page.close();

  // ============ 2~4. 图标 / 宣传图：直接复用游戏里的肉画法 ============
  const art = meatArtScript();
  /** 在页面上铺一张和画布等大的 canvas，按 spec 画肉 */
  const paintMeat = (p, specs) =>
    p.evaluate((list) => {
      const canvas = document.getElementById('meat');
      const ctx = canvas.getContext('2d');
      for (const s of list) {
        ctx.save();
        ctx.translate(s.cx, s.cy);
        ctx.rotate(s.rot ?? 0);
        window.MeatArt.drawMeat(
          ctx,
          { kind: s.kind, progress: s.progress, burnLimit: s.burnLimit, seed: s.seed },
          0,
          0,
          s.w,
          s.h,
        );
        ctx.restore();
      }
    }, specs);

  // 2. 图标 1024×1024（单主体、无文字、方图不切圆角）
  {
    const p = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
    await p.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
      html,body{margin:0;padding:0;width:1024px;height:1024px;overflow:hidden}
      .icon{position:relative;width:1024px;height:1024px;
        background:radial-gradient(circle at 50% 38%, #ffe9b8 0%, #f6b24a 42%, #d9641f 100%);}
      .rays{position:absolute;inset:-220px;opacity:.42;
        background:repeating-conic-gradient(from 0deg at 50% 50%, rgba(255,255,255,.6) 0deg 6deg, rgba(255,255,255,0) 6deg 18deg);}
      .pan{position:absolute;left:50%;top:52%;transform:translate(-50%,-50%);
        filter:drop-shadow(0 26px 30px rgba(90,40,10,.45))}
      #meat{position:absolute;left:0;top:0;filter:drop-shadow(0 14px 16px rgba(0,0,0,.38))}
    </style></head><body>
      <div class="icon">
        <div class="rays"></div>
        <div class="pan">${grillSvg(760, 620, 72)}</div>
        <canvas id="meat" width="1024" height="1024"></canvas>
      </div>
    </body></html>`);
    await p.addScriptTag({ content: art });
    await paintMeat(p, [{ kind: 'steak', progress: 0.85, burnLimit: 2, seed: 7, cx: 512, cy: 512, w: 600, h: 420, rot: -0.14 }]);
    await p.screenshot({ path: join(outDir, 'icon.png') });
    await p.close();
  }

  // 3. 横版宣传图 1920×1080（只有游戏名）
  {
    const p = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    await p.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
      html,body{margin:0;width:1920px;height:1080px;overflow:hidden;
        font-family:"Microsoft YaHei","PingFang SC","Noto Sans SC",sans-serif;
        background:linear-gradient(180deg,#4a2a1c 0%, ${C.bg} 62%, #1c110c 100%);}
      .glow{position:absolute;left:0;top:0;width:1920px;height:1080px;
        background:radial-gradient(circle at 70% 52%, rgba(226,88,42,.6) 0%, rgba(226,88,42,0) 58%);}
      .title{position:absolute;left:90px;top:400px;color:${C.cream};font-weight:900;font-size:140px;letter-spacing:6px;
        -webkit-text-stroke:12px #9e2b23;paint-order:stroke fill;
        text-shadow:0 14px 0 rgba(0,0,0,.35),0 22px 36px rgba(0,0,0,.45);line-height:1.1;white-space:nowrap}
      .pan{position:absolute;left:1020px;top:180px;filter:drop-shadow(0 30px 40px rgba(0,0,0,.55))}
      #meat{position:absolute;left:0;top:0;filter:drop-shadow(0 12px 14px rgba(0,0,0,.45))}
    </style></head><body>
      <div class="glow"></div>
      <div class="title">${TITLE}</div>
      <div class="pan">${grillSvg(800, 700, 56)}</div>
      <canvas id="meat" width="1920" height="1080"></canvas>
    </body></html>`);
    await p.addScriptTag({ content: art });
    await paintMeat(p, [
      { kind: 'steak', progress: 0.85, burnLimit: 2, seed: 3, cx: 1260, cy: 380, w: 400, h: 280, rot: -0.14 },
      { kind: 'belly', progress: 0.35, burnLimit: 2, seed: 5, cx: 1630, cy: 385, w: 340, h: 250, rot: 0.1 },
      { kind: 'roll', progress: 0.55, burnLimit: 2.25, seed: 9, cx: 1390, cy: 690, w: 400, h: 280, rot: -0.07 },
    ]);
    await p.screenshot({ path: join(outDir, 'banner-1920x1080.png') });
    await p.close();
  }

  // 4. 1:1 宣传图 1440×1440（专门设计的海报：只有完整游戏名，无 HUD）
  {
    const p = await browser.newPage({ viewport: { width: 1440, height: 1440 } });
    await p.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
      html,body{margin:0;width:1440px;height:1440px;overflow:hidden;
        font-family:"Microsoft YaHei","PingFang SC","Noto Sans SC",sans-serif;
        background:linear-gradient(180deg,#4a2a1c 0%, ${C.bg} 58%, #1c110c 100%);}
      .glow{position:absolute;left:0;top:0;width:1440px;height:1440px;
        background:radial-gradient(circle at 50% 66%, rgba(226,88,42,.62) 0%, rgba(226,88,42,0) 56%);}
      .title{position:absolute;left:0;top:150px;width:1440px;text-align:center;color:${C.cream};font-weight:900;
        font-size:196px;letter-spacing:8px;-webkit-text-stroke:14px #9e2b23;paint-order:stroke fill;
        text-shadow:0 16px 0 rgba(0,0,0,.35),0 24px 40px rgba(0,0,0,.45);line-height:1.1;white-space:nowrap}
      .pan{position:absolute;left:220px;top:520px;filter:drop-shadow(0 30px 40px rgba(0,0,0,.55))}
      #meat{position:absolute;left:0;top:0;filter:drop-shadow(0 12px 14px rgba(0,0,0,.45))}
    </style></head><body>
      <div class="glow"></div>
      <div class="title">${TITLE}</div>
      <div class="pan">${grillSvg(1000, 780, 64)}</div>
      <canvas id="meat" width="1440" height="1440"></canvas>
    </body></html>`);
    await p.addScriptTag({ content: art });
    await paintMeat(p, [
      { kind: 'steak', progress: 0.85, burnLimit: 2, seed: 3, cx: 510, cy: 745, w: 460, h: 320, rot: -0.14 },
      { kind: 'belly', progress: 0.35, burnLimit: 2, seed: 5, cx: 950, cy: 750, w: 400, h: 290, rot: 0.1 },
      { kind: 'roll', progress: 0.55, burnLimit: 2.25, seed: 9, cx: 720, cy: 1090, w: 460, h: 320, rot: -0.07 },
    ]);
    await p.screenshot({ path: join(outDir, 'square-1440x1440.png') });
    await p.close();
  }
} finally {
  await browser.close();
  server.kill();
}

// ---------- 输出清单 ----------
const files = [
  'icon.png',
  'banner-1920x1080.png',
  'square-1440x1440.png',
  'screenshots/01-start.png',
  'screenshots/02-cooking.png',
  'screenshots/03-ready.png',
  'screenshots/04-burnt.png',
  'screenshots/05-full.png',
];
console.log('===== store assets =====');
for (const f of files) {
  const p = join(outDir, f);
  console.log(`${f.padEnd(28)} ${(statSync(p).size / 1024).toFixed(1)} KB`);
}
