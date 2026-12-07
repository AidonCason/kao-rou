import Phaser from 'phaser';
import { Sfx } from '../audio/sfx';
import { levelDef, levelStatus, missingQuota, type LevelStatus } from '../game/level';
import {
  advanceGrill,
  burnRatio,
  createGrill,
  firstEmptySlot,
  placeMeat,
  setHeat,
  tapMeat,
} from '../game/logic';
import { drawMeat, type MeatLook } from '../game/meatArt';
import {
  HEAT_NAMES,
  MEATS,
  MEAT_ORDER,
  type GrillState,
  type HeatLevel,
  type MeatKind,
  type MeatPiece,
} from '../game/types';

const W = 360;
const PAD = 16;
const FONT = 'system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';

const COLOR = {
  bgTop: 0x1f130e,
  bgBottom: 0x34201a,
  hud: 0x1a100c,
  panel: 0x2c1c15,
  grill: 0x3a3a3a,
  grillRim: 0x575757,
  grillLine: 0x2a2a2a,
  slotFill: 0x2f2f2f,
  slotIdle: 0x5a5a5a,
  slotCooking: 0xe8a13a,
  slotReady: 0x6fbf4a,
  slotBurnt: 0xd6453d,
  tray: 0x5a3a28,
  trayRim: 0x7a5238,
  heatOn: 0xe2582a,
  heatOff: 0x4a3a32,
  chip: 0x3a2a22,
  chipDone: 0x3f7a35,
  chipDanger: 0x8c2f28,
  barTrack: 0x3a2a22,
  barFill: 0xf2a23a,
  barDone: 0x6fbf4a,
  ember: 0xff6a1f,
  textDim: '#c9b8ad',
  textBright: '#ffffff',
};

/** 顶栏高度：关卡 / 目标进度 / 配额 / 烤糊 / 音效开关 */
const HUD_H = 104;
/** 结算面板上的按钮 */
type ModalAction = 'retry' | 'next';

/** 一块专门画肉的 canvas 贴图：形状和火候用 Canvas 2D 画，比 Graphics 的色块细腻 */
interface MeatLayer {
  tex: Phaser.Textures.CanvasTexture;
  img: Phaser.GameObjects.Image;
  w: number;
  h: number;
  /** 上一次画的内容；没变就不重画、不重新上传贴图 */
  key: string;
}

/** 蒸汽 / 油星 / 黑烟 */
interface Puff {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  color: number;
  alpha: number;
}

interface Popup {
  text: Phaser.GameObjects.Text;
  age: number;
}

/** 音效全局一份：场景重启（容器改尺寸）时不能丢 */
const sfx = new Sfx();
let visibilityHooked = false;

export default class PlayScene extends Phaser.Scene {
  private grill: GrillState = createGrill();
  private level = 1;
  private phase: LevelStatus = 'playing';

  private dyn!: Phaser.GameObjects.Graphics;
  private fx!: Phaser.GameObjects.Graphics;
  private modalGfx!: Phaser.GameObjects.Graphics;
  private levelText!: Phaser.GameObjects.Text;
  private scoreText!: Phaser.GameObjects.Text;
  private hintText!: Phaser.GameObjects.Text;
  private muteText!: Phaser.GameObjects.Text;
  private burntText!: Phaser.GameObjects.Text;
  private quotaTexts: Phaser.GameObjects.Text[] = [];
  private heatLabels: Phaser.GameObjects.Text[] = [];
  private trayLabels: Phaser.GameObjects.Text[] = [];
  private modalTitle!: Phaser.GameObjects.Text;
  private modalBody!: Phaser.GameObjects.Text;
  private modalBtnTexts: Phaser.GameObjects.Text[] = [];

  private slotRects: Phaser.Geom.Rectangle[] = [];
  private trayRects: Phaser.Geom.Rectangle[] = [];
  private heatRects: Phaser.Geom.Rectangle[] = [];
  private chipRects: Phaser.Geom.Rectangle[] = [];
  private muteRect!: Phaser.Geom.Rectangle;
  private modalButtons: { rect: Phaser.Geom.Rectangle; action: ModalAction }[] = [];
  private slotLayers: MeatLayer[] = [];
  private trayLayers: MeatLayer[] = [];

  private puffs: Puff[] = [];
  private popups: Popup[] = [];
  private puffClock = 0;
  private flash = '';
  private flashUntil = 0;

  constructor() {
    super('play');
  }

  create(): void {
    // Scene 实例会被复用，create() 必须重置上一局留下的引用；关卡号要保留
    this.grill = createGrill();
    this.phase = 'playing';
    this.trayLabels = [];
    this.heatLabels = [];
    this.quotaTexts = [];
    this.slotRects = [];
    this.trayRects = [];
    this.heatRects = [];
    this.chipRects = [];
    this.modalButtons = [];
    this.slotLayers = [];
    this.trayLayers = [];
    this.puffs = [];
    this.popups = [];
    this.modalBtnTexts = [];
    this.puffClock = 0;
    this.flash = '';
    this.flashUntil = 0;

    const H = this.scale.height;
    const heatY = HUD_H + 10;
    const heatH = 34;
    const grillTop = heatY + heatH + 14;
    const trayH = 96;
    const trayTop = H - 14 - trayH;
    const grillBottom = trayTop - 40;

    // ---------- 静态底图 ----------
    const bg = this.add.graphics();
    const bands = 14;
    for (let i = 0; i < bands; i++) {
      const color = Phaser.Display.Color.Interpolate.ColorWithColor(
        Phaser.Display.Color.ValueToColor(COLOR.bgTop),
        Phaser.Display.Color.ValueToColor(COLOR.bgBottom),
        bands - 1,
        i,
      );
      bg.fillStyle(Phaser.Display.Color.GetColor(color.r, color.g, color.b), 1);
      bg.fillRect(0, (H * i) / bands, W, Math.ceil(H / bands) + 1);
    }
    // 顶栏
    bg.fillStyle(COLOR.hud, 0.92);
    bg.fillRect(0, 0, W, HUD_H);
    bg.lineStyle(1, 0x4a3428, 1);
    bg.lineBetween(0, HUD_H, W, HUD_H);

    // 烤盘：圆角板 + 亮边 + 竖向烤纹
    bg.fillStyle(COLOR.grill, 1);
    bg.fillRoundedRect(PAD - 6, grillTop - 6, W - (PAD - 6) * 2, grillBottom - grillTop + 12, 14);
    bg.lineStyle(2, COLOR.grillRim, 0.9);
    bg.strokeRoundedRect(PAD - 5, grillTop - 5, W - (PAD - 5) * 2, grillBottom - grillTop + 10, 13);
    bg.lineStyle(2, COLOR.grillLine, 1);
    for (let x = PAD + 4; x < W - PAD; x += 14) {
      bg.lineBetween(x, grillTop, x, grillBottom);
    }

    // 烤位
    const inner = 12;
    const gap = 10;
    const slotW = (W - PAD * 2 - inner * 2 - gap) / 2;
    const slotH = (grillBottom - grillTop - inner * 2 - gap * 2) / 3;
    for (let i = 0; i < this.grill.slots.length; i++) {
      const col = i % 2;
      const row = Math.floor(i / 2);
      this.slotRects.push(
        new Phaser.Geom.Rectangle(
          PAD + inner + col * (slotW + gap),
          grillTop + inner + row * (slotH + gap),
          slotW,
          slotH,
        ),
      );
      this.slotLayers.push(this.createMeatLayer(`meat-slot-${i}`, this.slotRects[i]));
    }

    // 火力按钮
    const heatW = 72;
    const heatX0 = (W - (heatW * 3 + 8 * 2)) / 2;
    for (let i = 0; i < 3; i++) {
      const rect = new Phaser.Geom.Rectangle(heatX0 + i * (heatW + 8), heatY, heatW, heatH);
      this.heatRects.push(rect);
      this.heatLabels.push(
        this.add
          .text(rect.centerX, rect.centerY, HEAT_NAMES[(i + 1) as HeatLevel], {
            fontFamily: FONT,
            fontSize: '14px',
            color: COLOR.textBright,
          })
          .setOrigin(0.5, 0.5)
          // 文字必须在每帧重画的 dyn 图形之上，否则会被按钮底色盖住
          .setDepth(10),
      );
    }

    // 托盘
    const trayW = (W - PAD * 2 - gap * 2) / 3;
    MEAT_ORDER.forEach((kind, i) => {
      const rect = new Phaser.Geom.Rectangle(PAD + i * (trayW + gap), trayTop, trayW, trayH);
      this.trayRects.push(rect);
      this.trayLayers.push(this.createMeatLayer(`meat-tray-${i}`, rect));
      this.trayLabels.push(
        this.add
          .text(rect.centerX, rect.bottom - 14, MEATS[kind].name, {
            fontFamily: FONT,
            fontSize: '13px',
            color: COLOR.textBright,
          })
          .setOrigin(0.5, 0.5)
          .setDepth(10),
      );
    });

    // ---------- 顶栏文字 ----------
    this.levelText = this.add
      .text(PAD, 10, '', { fontFamily: FONT, fontSize: '17px', fontStyle: 'bold', color: COLOR.textBright })
      .setDepth(10);

    this.muteRect = new Phaser.Geom.Rectangle(W - PAD - 66, 8, 66, 24);
    this.muteText = this.add
      .text(this.muteRect.centerX, this.muteRect.centerY, '', {
        fontFamily: FONT,
        fontSize: '12px',
        color: COLOR.textDim,
      })
      .setOrigin(0.5, 0.5)
      .setDepth(10);

    this.scoreText = this.add
      .text(W / 2, 49, '', { fontFamily: FONT, fontSize: '12px', fontStyle: 'bold', color: COLOR.textBright })
      .setOrigin(0.5, 0.5)
      .setDepth(10);

    const chipGap = 6;
    const chipW = (W - PAD * 2 - chipGap * 3) / 4;
    for (let i = 0; i < 4; i++) {
      const rect = new Phaser.Geom.Rectangle(PAD + i * (chipW + chipGap), 68, chipW, 26);
      this.chipRects.push(rect);
      const text = this.add
        .text(rect.centerX, rect.centerY, '', { fontFamily: FONT, fontSize: '11px', color: COLOR.textBright })
        .setOrigin(0.5, 0.5)
        .setDepth(10);
      if (i < 3) this.quotaTexts.push(text);
      else this.burntText = text;
    }

    // ---------- 动态层 ----------
    this.dyn = this.add.graphics().setDepth(1);
    // 蒸汽 / 油星要盖在肉上面才看得见
    this.fx = this.add.graphics().setDepth(6);
    this.hintText = this.add
      .text(W / 2, trayTop - 20, '', { fontFamily: FONT, fontSize: '13px', color: '#f0d9c8' })
      .setOrigin(0.5, 0.5)
      .setDepth(10);

    // ---------- 结算面板 ----------
    this.modalGfx = this.add.graphics().setDepth(20);
    this.modalTitle = this.add
      .text(W / 2, H / 2 - 66, '', { fontFamily: FONT, fontSize: '26px', fontStyle: 'bold', color: COLOR.textBright })
      .setOrigin(0.5, 0.5)
      .setDepth(21)
      .setVisible(false);
    this.modalBody = this.add
      .text(W / 2, H / 2 - 12, '', {
        fontFamily: FONT,
        fontSize: '14px',
        color: '#f0d9c8',
        align: 'center',
        lineSpacing: 6,
      })
      .setOrigin(0.5, 0.5)
      .setDepth(21)
      .setVisible(false);

    this.input.on('pointerdown', this.onPointerDown, this);

    if (!visibilityHooked) {
      visibilityHooked = true;
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) sfx.suspend();
        else sfx.resume();
      });
    }

    this.redraw();
  }

  override update(_time: number, delta: number): void {
    const dt = Math.min(delta, 100) / 1000;
    if (this.phase === 'playing') {
      this.grill = advanceGrill(this.grill, dt);
    }
    this.updateEffects(dt);
    this.redraw();
  }

  // ---------------------------------------------------------------- 输入

  private onPointerDown(pointer: Phaser.Input.Pointer): void {
    sfx.unlock();
    const { x, y } = pointer;

    if (this.muteRect.contains(x, y)) {
      sfx.setMuted(!sfx.isMuted());
      sfx.click();
      return;
    }

    if (this.phase !== 'playing') {
      for (const button of this.modalButtons) {
        if (button.rect.contains(x, y)) {
          sfx.click();
          this.startLevel(button.action === 'next' ? this.level + 1 : this.level);
          return;
        }
      }
      return;
    }

    for (let i = 0; i < this.heatRects.length; i++) {
      if (this.heatRects[i].contains(x, y)) {
        if (this.grill.heat !== i + 1) sfx.click();
        this.grill = setHeat(this.grill, (i + 1) as HeatLevel);
        return;
      }
    }
    for (let i = 0; i < this.trayRects.length; i++) {
      if (this.trayRects[i].contains(x, y)) {
        this.takeMeat(MEAT_ORDER[i]);
        return;
      }
    }
    for (let i = 0; i < this.slotRects.length; i++) {
      if (this.slotRects[i].contains(x, y)) {
        this.tapSlot(i);
        return;
      }
    }
  }

  private takeMeat(kind: MeatKind): void {
    const slot = firstEmptySlot(this.grill);
    if (slot < 0) {
      this.say('烤盘满了，先装盘或丢掉烤糊的肉');
      return;
    }
    this.grill = placeMeat(this.grill, kind, slot);
    sfx.place();
    this.puff(this.slotRects[slot].centerX, this.slotRects[slot].centerY, 0xffffff, 0.3, 5, -10, 0.35);
  }

  private tapSlot(slot: number): void {
    const piece = this.grill.slots[slot];
    if (!piece) return;
    const before = this.grill;
    const after = tapMeat(before, slot);
    if (after === before) return;
    this.grill = after;

    const rect = this.slotRects[slot];
    if (piece.status === 'ready') {
      sfx.serve();
      this.addPopup(rect.centerX, rect.y + 14, `+${after.score - before.score}`);
    } else if (piece.status === 'burnt') {
      sfx.burn();
      this.addPopup(rect.centerX, rect.y + 14, '烤糊了');
    } else {
      sfx.flip();
      this.puff(rect.centerX, rect.centerY, 0xffe9a8, 0.5, 4, -16, 0.3);
    }
    this.checkPhase();
  }

  private checkPhase(): void {
    const status = levelStatus(this.grill, levelDef(this.level));
    if (status === this.phase) return;
    this.phase = status;
    if (status === 'passed') sfx.win();
    else if (status === 'failed') sfx.lose();
  }

  private startLevel(level: number): void {
    this.level = level;
    this.grill = createGrill();
    this.phase = 'playing';
    this.puffs = [];
    this.flash = '';
    this.flashUntil = 0;
  }

  private say(message: string): void {
    this.flash = message;
    this.flashUntil = this.time.now + 1600;
  }

  private currentHint(): string {
    if (this.flash && this.time.now < this.flashUntil) return this.flash;
    const def = levelDef(this.level);
    const pieces = this.grill.slots.filter((piece): piece is MeatPiece => piece !== null);
    if (pieces.some((piece) => piece.status === 'burnt')) return '烤糊了，点一下把它丢掉';
    if (pieces.some((piece) => piece.status === 'ready')) return '两面都熟了，点一下装盘';
    const missing = missingQuota(this.grill, def);
    if (missing.length > 0) {
      const need = missing.map((item) => `${MEATS[item.kind].name}×${item.need}`).join(' ');
      return this.grill.score >= def.targetScore ? `分数够了，还差 ${need}` : `本关要烤够：${need}`;
    }
    if (this.grill.score < def.targetScore) return `配额已齐，再烤 ${def.targetScore - this.grill.score} 分过关`;
    if (pieces.some((piece) => piece.status === 'cooking')) return '点肉翻面，别烤太久';
    return '点下方托盘取肉上烤盘';
  }

  // ---------------------------------------------------------------- 特效

  private puff(x: number, y: number, color: number, alpha: number, size: number, vy: number, life: number): void {
    this.puffs.push({
      x,
      y,
      vx: (Math.random() - 0.5) * 14,
      vy,
      age: 0,
      life,
      size,
      color,
      alpha,
    });
  }

  private addPopup(x: number, y: number, content: string): void {
    const text = this.add
      .text(x, y, content, { fontFamily: FONT, fontSize: '15px', fontStyle: 'bold', color: '#fff3c4' })
      .setOrigin(0.5, 0.5)
      .setDepth(15);
    this.popups.push({ text, age: 0 });
  }

  private updateEffects(dt: number): void {
    // 蒸汽 / 油星 / 黑烟：每 0.2 秒按每片肉的状态各冒一次
    this.puffClock += dt;
    if (this.puffClock >= 0.2) {
      this.puffClock = 0;
      for (let i = 0; i < this.slotRects.length; i++) {
        const piece = this.grill.slots[i];
        if (!piece) continue;
        const r = this.slotRects[i];
        const x = r.centerX + (Math.random() - 0.5) * r.width * 0.4;
        const y = r.centerY - 6 + (Math.random() - 0.5) * 8;
        if (piece.status === 'burnt') {
          this.puff(x, y, 0x2a2a2a, 0.4, 6, -26, 1.1);
        } else if (piece.status === 'ready') {
          this.puff(x, y, 0xffffff, 0.22, 5, -22, 0.9);
          if (Math.random() < 0.5) this.puff(x, y + 6, 0xffd35a, 0.7, 2, -40, 0.3);
        } else if (piece.status === 'cooking') {
          this.puff(x, y, 0xffffff, 0.26, 4, -20, 0.9);
        }
      }
    }

    for (const puff of this.puffs) {
      puff.age += dt;
      puff.x += puff.vx * dt;
      puff.y += puff.vy * dt;
    }
    this.puffs = this.puffs.filter((puff) => puff.age < puff.life);

    for (const popup of this.popups) {
      popup.age += dt;
      popup.text.y -= 34 * dt;
      popup.text.setAlpha(Math.max(0, 1 - popup.age / 0.9));
    }
    this.popups = this.popups.filter((popup) => {
      if (popup.age < 0.9) return true;
      popup.text.destroy();
      return false;
    });

    // 滋滋声：跟着「在烤的肉 × 火力」走，偶尔蹦一声油爆
    if (this.phase !== 'playing') {
      sfx.setSizzle(0);
      return;
    }
    let cooking = 0;
    for (const piece of this.grill.slots) {
      if (piece && piece.status !== 'burnt') cooking++;
    }
    const intensity = Math.min(1, (cooking / 4) * (0.55 + this.grill.heat * 0.2));
    sfx.setSizzle(intensity);
    if (intensity > 0 && Math.random() < dt * 7 * intensity) sfx.crackle();
  }

  // ---------------------------------------------------------------- 绘制

  private redraw(): void {
    const g = this.dyn;
    g.clear();
    const def = levelDef(this.level);

    // ---- 顶栏 ----
    this.levelText.setText(`第 ${def.level} 关`);
    this.muteText.setText(sfx.isMuted() ? '音效 关' : '音效 开');
    g.fillStyle(COLOR.chip, 1);
    g.fillRoundedRect(this.muteRect.x, this.muteRect.y, this.muteRect.width, this.muteRect.height, 12);

    const barW = W - PAD * 2;
    const barH = 18;
    const ratio = Math.min(1, this.grill.score / def.targetScore);
    g.fillStyle(COLOR.barTrack, 1);
    g.fillRoundedRect(PAD, 40, barW, barH, 9);
    g.fillStyle(ratio >= 1 ? COLOR.barDone : COLOR.barFill, 1);
    if (ratio > 0) g.fillRoundedRect(PAD, 40, Math.max(18, barW * ratio), barH, 9);
    this.scoreText.setText(`得分 ${this.grill.score} / ${def.targetScore}`);

    for (let i = 0; i < 4; i++) {
      const rect = this.chipRects[i];
      let fill = COLOR.chip;
      let label: string;
      if (i < 3) {
        const kind = MEAT_ORDER[i];
        const have = this.grill.servedByKind[kind];
        const need = def.quota[kind];
        if (have >= need) fill = COLOR.chipDone;
        label = `${MEATS[kind].name} ${have}/${need}`;
        this.quotaTexts[i].setText(label);
      } else {
        if (this.grill.burnt >= def.maxBurnt) fill = COLOR.chipDanger;
        this.burntText.setText(`烤糊 ${this.grill.burnt}/${def.maxBurnt}`);
      }
      g.fillStyle(fill, 1);
      g.fillRoundedRect(rect.x, rect.y, rect.width, rect.height, 13);
    }

    // ---- 火力 ----
    for (let i = 0; i < this.heatRects.length; i++) {
      const r = this.heatRects[i];
      const on = this.grill.heat === i + 1;
      if (on) {
        g.fillStyle(COLOR.ember, 0.25);
        g.fillRoundedRect(r.x - 3, r.y - 3, r.width + 6, r.height + 6, 11);
      }
      g.fillStyle(on ? COLOR.heatOn : COLOR.heatOff, 1);
      g.fillRoundedRect(r.x, r.y, r.width, r.height, 8);
      this.heatLabels[i].setColor(on ? COLOR.textBright : COLOR.textDim);
    }

    // ---- 托盘 ----
    for (let i = 0; i < this.trayRects.length; i++) {
      const r = this.trayRects[i];
      g.fillStyle(0x000000, 0.28);
      g.fillRoundedRect(r.x, r.y + 4, r.width, r.height, 12);
      g.fillStyle(COLOR.tray, 1);
      g.fillRoundedRect(r.x, r.y, r.width, r.height, 12);
      g.lineStyle(2, COLOR.trayRim, 1);
      g.strokeRoundedRect(r.x + 1, r.y + 1, r.width - 2, r.height - 2, 11);
      const kind = MEAT_ORDER[i];
      this.paint(
        this.trayLayers[i],
        { kind, progress: 0, burnLimit: burnRatio(kind), seed: 100 + i * 13 },
        r.width / 2,
        r.height * 0.38,
        r.width * 0.6,
        r.height * 0.38,
      );
    }

    // ---- 烤位 ----
    const emberAlpha = [0, 0.06, 0.12, 0.2][this.grill.heat];
    for (let i = 0; i < this.slotRects.length; i++) {
      const r = this.slotRects[i];
      const piece = this.grill.slots[i];
      const frame = new Phaser.Geom.Rectangle(r.x + 4, r.y + 4, r.width - 8, r.height - 8);
      g.fillStyle(COLOR.slotFill, 0.9);
      g.fillRoundedRect(frame.x, frame.y, frame.width, frame.height, 10);
      if (emberAlpha > 0) {
        g.fillStyle(COLOR.ember, emberAlpha);
        g.fillRoundedRect(frame.x, frame.y, frame.width, frame.height, 10);
      }
      if (!piece) {
        g.lineStyle(2, COLOR.slotIdle, 0.8);
        g.strokeRoundedRect(frame.x, frame.y, frame.width, frame.height, 10);
        this.paint(this.slotLayers[i], null, 0, 0, 0, 0);
        continue;
      }
      const edge =
        piece.status === 'burnt'
          ? COLOR.slotBurnt
          : piece.status === 'ready'
            ? COLOR.slotReady
            : COLOR.slotCooking;
      g.lineStyle(2, edge, 1);
      g.strokeRoundedRect(frame.x, frame.y, frame.width, frame.height, 10);

      // 朝上那面（没在受热的面）决定肉眼看到的颜色；一旦判定烤糊就整片按焦糊画，方便一眼认出来
      const limit = burnRatio(piece.kind);
      const visible = piece.status === 'burnt' ? limit : piece.progress[piece.side === 0 ? 1 : 0];
      this.paint(
        this.slotLayers[i],
        { kind: piece.kind, progress: visible, burnLimit: limit, seed: piece.id * 31 + i * 7 },
        r.width / 2,
        r.height / 2 - 8,
        r.width * 0.74,
        Math.min(r.height * 0.58, 64),
      );
      this.drawBars(g, piece, r);
    }

    // ---- 蒸汽 / 油星 / 黑烟 ----
    this.fx.clear();
    for (const puff of this.puffs) {
      const k = puff.age / puff.life;
      this.fx.fillStyle(puff.color, puff.alpha * (1 - k));
      this.fx.fillCircle(puff.x, puff.y, puff.size * (1 + k * 0.9));
    }

    this.hintText.setText(this.currentHint());
    this.drawModal();
  }

  /** 每片肉下面两条进度条：上 = 面 0，下 = 面 1；橙框标出正在受热的那一面，白线是「熟」的刻度 */
  private drawBars(g: Phaser.GameObjects.Graphics, piece: MeatPiece, r: Phaser.Geom.Rectangle): void {
    const limit = burnRatio(piece.kind);
    const barW = r.width * 0.72;
    const barH = 6;
    const x = r.centerX - barW / 2;
    const y0 = r.bottom - 22;
    for (let side = 0; side < 2; side++) {
      const p = piece.progress[side];
      const y = y0 + side * 11;
      g.fillStyle(0x000000, 0.45);
      g.fillRoundedRect(x, y, barW, barH, 3);
      g.fillStyle(p >= limit ? 0x15100d : p >= 1 ? COLOR.slotReady : COLOR.slotCooking, 1);
      g.fillRoundedRect(x, y, Math.max(2, barW * Math.min(1, p / limit)), barH, 3);
      g.fillStyle(0xffffff, 0.75);
      g.fillRect(x + barW / limit - 1, y - 1, 2, barH + 2);
      if (side === piece.side) {
        g.lineStyle(1.5, 0xff7a2f, 1);
        g.strokeRoundedRect(x - 2, y - 2, barW + 4, barH + 4, 4);
      }
    }
  }

  /** 过关 / 失败面板 */
  private drawModal(): void {
    const g = this.modalGfx;
    g.clear();
    if (this.phase === 'playing') {
      this.modalTitle.setVisible(false);
      this.modalBody.setVisible(false);
      for (const text of this.modalBtnTexts) text.setVisible(false);
      this.modalButtons = [];
      return;
    }

    const H = this.scale.height;
    const def = levelDef(this.level);
    const passed = this.phase === 'passed';
    g.fillStyle(0x000000, 0.62);
    g.fillRect(0, 0, W, H);

    const panelW = 280;
    const panelH = 214;
    const px = (W - panelW) / 2;
    const py = (H - panelH) / 2;
    g.fillStyle(COLOR.panel, 1);
    g.fillRoundedRect(px, py, panelW, panelH, 18);
    g.lineStyle(2, passed ? COLOR.slotReady : COLOR.slotBurnt, 1);
    g.strokeRoundedRect(px + 1, py + 1, panelW - 2, panelH - 2, 17);

    this.modalTitle.setText(passed ? '过关！' : '烤糊太多了');
    this.modalTitle.setColor(passed ? '#8fe36a' : '#ff8a80');
    this.modalTitle.setPosition(W / 2, py + 38).setVisible(true);

    const body = passed
      ? `第 ${def.level} 关完成\n得分 ${this.grill.score} · 烤糊 ${this.grill.burnt}`
      : `本关最多只能烤糊 ${def.maxBurnt} 份\n得分 ${this.grill.score} / ${def.targetScore}`;
    this.modalBody.setText(body).setPosition(W / 2, py + 100).setVisible(true);

    const actions: { action: ModalAction; label: string }[] = passed
      ? [
          { action: 'retry', label: '再玩本关' },
          { action: 'next', label: '下一关' },
        ]
      : [{ action: 'retry', label: '再来一次' }];
    const btnW = 116;
    const btnH = 42;
    const totalW = actions.length * btnW + (actions.length - 1) * 14;
    this.modalButtons = [];
    while (this.modalBtnTexts.length < actions.length) {
      this.modalBtnTexts.push(
        this.add
          .text(0, 0, '', { fontFamily: FONT, fontSize: '15px', fontStyle: 'bold', color: COLOR.textBright })
          .setOrigin(0.5, 0.5)
          .setDepth(21),
      );
    }
    for (let i = 0; i < this.modalBtnTexts.length; i++) {
      const text = this.modalBtnTexts[i];
      if (i >= actions.length) {
        text.setVisible(false);
        continue;
      }
      const rect = new Phaser.Geom.Rectangle(
        (W - totalW) / 2 + i * (btnW + 14),
        py + panelH - 64,
        btnW,
        btnH,
      );
      const primary = actions[i].action === 'next' || actions.length === 1;
      g.fillStyle(primary ? COLOR.heatOn : COLOR.chip, 1);
      g.fillRoundedRect(rect.x, rect.y, rect.width, rect.height, 21);
      text.setText(actions[i].label).setPosition(rect.centerX, rect.centerY).setVisible(true);
      this.modalButtons.push({ rect, action: actions[i].action });
    }
  }

  /** 建一块和 rect 等大的 canvas 贴图，贴在 rect 正上方（深度低于文字、高于底图） */
  private createMeatLayer(key: string, rect: Phaser.Geom.Rectangle): MeatLayer {
    const w = Math.ceil(rect.width);
    const h = Math.ceil(rect.height);
    // Scene 重启时贴图还在，直接复用
    const tex = (this.textures.exists(key) ? this.textures.get(key) : this.textures.createCanvas(key, w, h)) as
      Phaser.Textures.CanvasTexture;
    const img = this.add.image(rect.centerX, rect.centerY, key).setDepth(5);
    return { tex, img, w, h, key: '' };
  }

  /** 内容没变就跳过：熟度量化到 1/60，肉烤的过程中才不会每帧都重传贴图 */
  private paint(layer: MeatLayer, look: MeatLook | null, cx: number, cy: number, w: number, h: number): void {
    const key = look ? `${look.kind}|${look.seed}|${Math.round(look.progress * 60)}` : '';
    if (layer.key === key) return;
    layer.key = key;
    const ctx = layer.tex.context;
    ctx.clearRect(0, 0, layer.w, layer.h);
    if (look) drawMeat(ctx, look, cx, cy, w, h);
    layer.tex.refresh();
    layer.img.setVisible(look !== null);
  }
}
