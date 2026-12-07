import Phaser from 'phaser';
import PlayScene from './core/scenes/PlayScene';

/**
 * 逻辑分辨率固定 360 宽，高度按容器比例算，FIT 等比缩放。
 * 高度下限 640，避免横屏/宽容器把烤盘压扁。
 */
const DESIGN_WIDTH = 360;
const MIN_HEIGHT = 640;

const root = document.getElementById('game-root');

function logicalHeight(): number {
  const w = Math.max(1, root?.clientWidth || window.innerWidth || DESIGN_WIDTH);
  const h = Math.max(1, root?.clientHeight || window.innerHeight || MIN_HEIGHT);
  return Math.max(MIN_HEIGHT, Math.round(DESIGN_WIDTH * (h / w)));
}

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game-root',
  backgroundColor: '#2b1b14',
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
    width: DESIGN_WIDTH,
    height: logicalHeight(),
  },
  scene: [PlayScene],
  render: {
    antialias: true,
    roundPixels: true,
  },
  fps: {
    target: 60,
  },
});

/** 容器尺寸变了：改 game size 并重建场景（布局在 create() 里按高度算） */
function syncSize(): void {
  const target = logicalHeight();
  if (Math.abs(game.scale.height - target) <= 2) return;
  game.scale.setGameSize(DESIGN_WIDTH, target);
  for (const scene of game.scene.getScenes(true)) {
    scene.scene.restart();
  }
}

let resizeTimer: number | null = null;
function scheduleSync(): void {
  if (resizeTimer !== null) window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(syncSize, 120);
}

if (root && typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(scheduleSync).observe(root);
} else {
  window.addEventListener('resize', scheduleSync);
}
// 容器可能晚一点才给到正确尺寸
for (const delay of [100, 400, 1200]) {
  window.setTimeout(syncSize, delay);
}

export default game;

// 便于自动化测试访问（只读句柄）
(window as unknown as Record<string, unknown>).__KAOROU_GAME = game;
