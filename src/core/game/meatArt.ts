/**
 * 肉的卡通写实画法（Canvas 2D）。
 *
 * 游戏里每片肉画在一张小的 canvas 贴图上；上架物料（图标 / 宣传图）直接复用同一套画法，
 * 保证商店图和实机是同一种肉。
 *
 * 画法要点（都是为了「看着像真的肉」而不是色块）：
 * - 有厚度：先画一层下移的深色侧壁，再画顶面
 * - 有体积：顶面用径向 / 线性渐变，边缘压暗、左上打高光
 * - 有结构：牛排有肥边 + 大理石纹，牛五花是肥瘦相间的层，牛肉卷能看到卷起来的螺旋
 * - 有火候：颜色按「生 → 熟 → 糊」三段过渡，烤痕随熟度加深，糊了再叠焦斑和灰点
 */
import type { MeatKind } from './types';

export interface MeatLook {
  kind: MeatKind;
  /** 这一面的熟度：0 = 生，1 = 熟，burnLimit = 烤糊 */
  progress: number;
  burnLimit: number;
  /** 同一片肉每次重画都传同一个种子，形状才不会抖 */
  seed: number;
}

type Rgb = [number, number, number];
type Pt = [number, number];

const RAW: Record<MeatKind, number> = { steak: 0xb23a32, belly: 0xc85a53, roll: 0xc0392b };
const COOKED = 0x8a4b2a;
const BURNT = 0x1b1512;
const FAT_RAW = 0xf3dfc4;
const FAT_COOKED = 0xdba55d;
const FAT_BURNT = 0x2a2420;
const SEAR = 0x3b1f14;

const toRgb = (n: number): Rgb => [(n >> 16) & 255, (n >> 8) & 255, n & 255];
const clamp01 = (t: number): number => (t < 0 ? 0 : t > 1 ? 1 : t);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

function mixNum(a: number, b: number, t: number): number {
  const k = clamp01(t);
  const [ar, ag, ab] = toRgb(a);
  const [br, bg, bb] = toRgb(b);
  return (Math.round(lerp(ar, br, k)) << 16) | (Math.round(lerp(ag, bg, k)) << 8) | Math.round(lerp(ab, bb, k));
}

const css = (n: number, alpha = 1): string => {
  const [r, g, b] = toRgb(n);
  return `rgba(${r},${g},${b},${alpha})`;
};

/** k > 0 提亮，k < 0 压暗 */
const shade = (n: number, k: number): number => (k >= 0 ? mixNum(n, 0xffffff, k) : mixNum(n, 0x000000, -k));

/** 固定种子的小随机数：同一片肉每次画出来形状一致 */
function rand(seed: number): () => number {
  let s = (Math.abs(Math.floor(seed)) * 9301 + 49297) % 233280;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

interface Tone {
  body: number;
  fat: number;
  /** 烤痕浓度 0~1 */
  sear: number;
  /** 焦糊程度 0~1（只有超过「熟」之后才会 > 0） */
  char: number;
}

function toneOf(look: MeatLook): Tone {
  const { progress: p, burnLimit: limit } = look;
  if (p <= 1) {
    return { body: mixNum(RAW[look.kind], COOKED, p), fat: mixNum(FAT_RAW, FAT_COOKED, p), sear: p, char: 0 };
  }
  const k = clamp01((p - 1) / Math.max(0.001, limit - 1));
  return { body: mixNum(COOKED, BURNT, k), fat: mixNum(FAT_COOKED, FAT_BURNT, k), sear: 1, char: k };
}

/** 过各点中点的闭合平滑曲线 */
function blobPath(ctx: CanvasRenderingContext2D, pts: Pt[]): void {
  const n = pts.length;
  const mid = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const start = mid(pts[n - 1], pts[0]);
  ctx.beginPath();
  ctx.moveTo(start[0], start[1]);
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const m = mid(p, pts[(i + 1) % n]);
    ctx.quadraticCurveTo(p[0], p[1], m[0], m[1]);
  }
  ctx.closePath();
}

/** 带一点不规则的椭圆轮廓 */
function blobPoints(cx: number, cy: number, rx: number, ry: number, seed: number, wobble: number, n = 16): Pt[] {
  const r = rand(seed);
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + (r() - 0.5) * 0.14;
    const k = 1 + (r() - 0.5) * wobble;
    pts.push([cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k]);
  }
  return pts;
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const k = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.lineTo(x + w - k, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + k);
  ctx.lineTo(x + w, y + h - k);
  ctx.quadraticCurveTo(x + w, y + h, x + w - k, y + h);
  ctx.lineTo(x + k, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - k);
  ctx.lineTo(x, y + k);
  ctx.quadraticCurveTo(x, y, x + k, y);
  ctx.closePath();
}

/** 顶面填充：中间亮、边缘暗 */
function bodyGradient(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  color: number,
): CanvasGradient {
  const g = ctx.createRadialGradient(cx - rx * 0.32, cy - ry * 0.38, Math.min(rx, ry) * 0.08, cx, cy, Math.max(rx, ry) * 1.05);
  g.addColorStop(0, css(shade(color, 0.2)));
  g.addColorStop(0.55, css(color));
  g.addColorStop(1, css(shade(color, -0.26)));
  return g;
}

/** 斜向烤痕：熟度越高越深 */
function searMarks(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number,
  tone: Tone,
  count = 4,
): void {
  if (tone.sear <= 0.02) return;
  ctx.save();
  ctx.strokeStyle = css(SEAR, 0.1 + 0.5 * tone.sear);
  ctx.lineWidth = Math.max(1.5, h * 0.11);
  for (let i = 0; i < count; i++) {
    const x0 = cx - w * 0.42 + (i * w * 0.84) / (count - 1);
    ctx.beginPath();
    ctx.moveTo(x0 - w * 0.07, cy + h * 0.48);
    ctx.lineTo(x0 + w * 0.07, cy - h * 0.48);
    ctx.stroke();
  }
  ctx.restore();
}

/** 焦斑 + 灰点：只有烤糊之后才叠 */
function charMarks(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number,
  tone: Tone,
  seed: number,
): void {
  if (tone.char <= 0.05) return;
  const r = rand(seed + 97);
  ctx.save();
  for (let i = 0; i < 6; i++) {
    const x = cx + (r() - 0.5) * w * 0.7;
    const y = cy + (r() - 0.5) * h * 0.6;
    const rad = Math.min(w, h) * (0.07 + r() * 0.1);
    ctx.fillStyle = css(0x0c0907, 0.35 * tone.char);
    ctx.beginPath();
    ctx.ellipse(x, y, rad * 1.3, rad, r() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let i = 0; i < 7; i++) {
    const x = cx + (r() - 0.5) * w * 0.76;
    const y = cy + (r() - 0.5) * h * 0.66;
    ctx.fillStyle = css(0xb9b1a8, 0.28 * tone.char);
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.8, Math.min(w, h) * 0.022), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** 左上角的高光：让表面看起来油亮 */
function gloss(ctx: CanvasRenderingContext2D, cx: number, cy: number, w: number, h: number, strength = 1): void {
  ctx.save();
  ctx.fillStyle = `rgba(255,255,255,${0.2 * strength})`;
  ctx.beginPath();
  ctx.ellipse(cx - w * 0.2, cy - h * 0.24, w * 0.16, h * 0.1, -0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = `rgba(255,255,255,${0.26 * strength})`;
  ctx.beginPath();
  ctx.ellipse(cx - w * 0.31, cy - h * 0.1, w * 0.035, h * 0.03, -0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function outline(ctx: CanvasRenderingContext2D, color: number, width: number): void {
  ctx.save();
  ctx.strokeStyle = css(color);
  ctx.lineWidth = width;
  ctx.stroke();
  ctx.restore();
}

/** 牛排：不规则厚片，肥边包着瘦肉，瘦肉里有大理石纹 */
function drawSteak(ctx: CanvasRenderingContext2D, look: MeatLook, tone: Tone, cx: number, cy: number, w: number, h: number): void {
  const outer = blobPoints(cx, cy, w / 2, h / 2, look.seed, 0.14);
  // 瘦肉芯往右下偏一点：肥边左上厚、右下薄，才像真的牛排
  const core = blobPoints(cx + w * 0.035, cy + h * 0.05, w * 0.445, h * 0.4, look.seed + 11, 0.12);

  // 侧壁（厚度）
  ctx.save();
  ctx.translate(0, h * 0.09);
  blobPath(ctx, outer);
  ctx.fillStyle = css(shade(tone.body, -0.45));
  ctx.fill();
  ctx.restore();

  // 顶面 = 肥边
  blobPath(ctx, outer);
  ctx.fillStyle = bodyGradient(ctx, cx, cy, w / 2, h / 2, tone.fat);
  ctx.fill();

  // 瘦肉芯
  blobPath(ctx, core);
  ctx.fillStyle = bodyGradient(ctx, cx, cy, w * 0.445, h * 0.4, tone.body);
  ctx.fill();
  // 肥瘦交界压一圈暗线
  outline(ctx, shade(tone.body, -0.4), Math.max(1, h * 0.022));

  // 芯里的结构：大理石纹 + 烤痕 + 焦斑
  ctx.save();
  blobPath(ctx, core);
  ctx.clip();
  const r = rand(look.seed * 7 + 3);
  ctx.strokeStyle = css(tone.fat, 0.78);
  ctx.lineWidth = Math.max(1, h * 0.032);
  for (let i = 0; i < 4; i++) {
    const y0 = cy - h * 0.26 + (i / 3) * h * 0.52 + (r() - 0.5) * h * 0.08;
    ctx.beginPath();
    ctx.moveTo(cx - w * 0.36 + r() * w * 0.08, y0);
    ctx.bezierCurveTo(
      cx - w * 0.1,
      y0 - h * 0.09 + r() * h * 0.1,
      cx + w * 0.1,
      y0 + h * 0.09 - r() * h * 0.1,
      cx + w * 0.36 - r() * w * 0.08,
      y0 + (r() - 0.5) * h * 0.08,
    );
    ctx.stroke();
  }
  searMarks(ctx, cx, cy, w * 0.84, h * 0.8, tone);
  charMarks(ctx, cx, cy, w * 0.8, h * 0.74, tone, look.seed);
  ctx.restore();

  gloss(ctx, cx, cy, w, h, 1 - tone.char * 0.8);
  blobPath(ctx, outer);
  outline(ctx, shade(tone.body, -0.5), Math.max(1.2, h * 0.035));
}

/** 牛五花：长条，肥瘦相间的几层，肥膘带一点起伏 */
function drawBelly(ctx: CanvasRenderingContext2D, look: MeatLook, tone: Tone, cx: number, cy: number, w: number, h: number): void {
  const x = cx - w / 2;
  const y = cy - h / 2;
  const radius = h * 0.2;
  const r = rand(look.seed * 5 + 1);

  // 侧壁
  ctx.save();
  ctx.translate(0, h * 0.08);
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.fillStyle = css(shade(tone.body, -0.45));
  ctx.fill();
  ctx.restore();

  // 瘦肉底
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.fillStyle = bodyGradient(ctx, cx, cy, w / 2, h / 2, tone.body);
  ctx.fill();

  ctx.save();
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.clip();

  // 肥膘层：三层，厚度和位置都略有差异
  const bands = [
    { at: 0.16, thick: 0.15 },
    { at: 0.46, thick: 0.19 },
    { at: 0.78, thick: 0.14 },
  ];
  for (const band of bands) {
    const top = y + h * band.at;
    const thick = h * band.thick;
    const amp = h * 0.035;
    const phase = r() * Math.PI * 2;
    ctx.beginPath();
    const steps = 14;
    for (let i = 0; i <= steps; i++) {
      const px = lerp(x - 2, x + w + 2, i / steps);
      const py = top + Math.sin(i * 0.9 + phase) * amp;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    for (let i = steps; i >= 0; i--) {
      const px = lerp(x - 2, x + w + 2, i / steps);
      const py = top + thick + Math.sin(i * 0.9 + phase + 0.7) * amp;
      ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = css(tone.fat);
    ctx.fill();
    // 肥膘下沿压一条暗线，层与层之间才有分离感
    ctx.strokeStyle = css(shade(tone.body, -0.4), 0.45);
    ctx.lineWidth = Math.max(1, h * 0.02);
    ctx.stroke();
  }

  searMarks(ctx, cx, cy, w, h, tone, 5);
  charMarks(ctx, cx, cy, w, h, tone, look.seed);
  ctx.restore();

  gloss(ctx, cx, cy, w, h, 1 - tone.char * 0.8);
  roundRectPath(ctx, x, y, w, h, radius);
  outline(ctx, shade(tone.body, -0.5), Math.max(1.2, h * 0.035));
}

/** 牛肉卷：薄片卷成一卷，能看到卷起来的螺旋 */
function drawRoll(ctx: CanvasRenderingContext2D, look: MeatLook, tone: Tone, cx: number, cy: number, w: number, h: number): void {
  const rx = w / 2;
  const ry = h / 2;

  // 侧壁
  ctx.save();
  ctx.translate(0, h * 0.1);
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = css(shade(tone.body, -0.45));
  ctx.fill();
  ctx.restore();

  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = bodyGradient(ctx, cx, cy, rx, ry, tone.body);
  ctx.fill();

  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.clip();

  // 螺旋：肥膘夹在瘦肉里一圈一圈卷上去（细一点，才像肉卷而不是棒棒糖）
  const turns = 1.75;
  const steps = 72;
  const spiral = (scale: number): void => {
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const a = t * turns * Math.PI * 2 + look.seed;
      const px = cx + Math.cos(a) * rx * scale * t;
      const py = cy + Math.sin(a) * ry * scale * t;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
  };
  spiral(0.92);
  ctx.strokeStyle = css(shade(tone.body, -0.42), 0.5);
  ctx.lineWidth = Math.max(1.5, h * 0.13);
  ctx.stroke();
  spiral(0.92);
  ctx.strokeStyle = css(tone.fat, 0.9);
  ctx.lineWidth = Math.max(1, h * 0.075);
  ctx.stroke();

  searMarks(ctx, cx, cy, w, h, tone, 4);
  charMarks(ctx, cx, cy, w, h, tone, look.seed);
  ctx.restore();

  gloss(ctx, cx, cy, w, h, 1 - tone.char * 0.8);
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  outline(ctx, shade(tone.body, -0.5), Math.max(1.2, h * 0.035));
}

/** 在 ctx 上以 (cx, cy) 为中心画一片 w×h 的肉 */
export function drawMeat(ctx: CanvasRenderingContext2D, look: MeatLook, cx: number, cy: number, w: number, h: number): void {
  const tone = toneOf(look);
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (look.kind === 'steak') drawSteak(ctx, look, tone, cx, cy, w, h);
  else if (look.kind === 'belly') drawBelly(ctx, look, tone, cx, cy, w, h);
  else drawRoll(ctx, look, tone, cx, cy, w, h);
  ctx.restore();
}
