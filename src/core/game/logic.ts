import {
  HEAT_RATE,
  MEATS,
  type GrillState,
  type HeatLevel,
  type MeatKind,
  type MeatPiece,
  type MeatStatus,
} from './types';

/** 烤盘位数 */
export const SLOT_COUNT = 6;

/** 单面熟度落在 [1, PERFECT_MAX) 算「火候完美」，装盘有加分 */
export const PERFECT_MAX = 1.25;

/** 单面熟度到多少算烤糊 */
export function burnRatio(kind: MeatKind): number {
  const def = MEATS[kind];
  return def.burnSeconds / def.cookSeconds;
}

export function meatStatus(piece: MeatPiece): MeatStatus {
  const limit = burnRatio(piece.kind);
  const [a, b] = piece.progress;
  if (a >= limit || b >= limit) return 'burnt';
  if (a >= 1 && b >= 1) return 'ready';
  if (a <= 0 && b <= 0) return 'raw';
  return 'cooking';
}

function withStatus(piece: MeatPiece): MeatPiece {
  return { ...piece, status: meatStatus(piece) };
}

function replaceSlot(state: GrillState, slot: number, piece: MeatPiece | null): GrillState {
  const slots = state.slots.slice();
  slots[slot] = piece;
  return { ...state, slots };
}

export function createGrill(slotCount: number = SLOT_COUNT): GrillState {
  return {
    slots: Array.from({ length: slotCount }, () => null),
    heat: 2,
    nextId: 1,
    served: 0,
    servedByKind: { steak: 0, belly: 0, roll: 0 },
    burnt: 0,
    score: 0,
  };
}

export function firstEmptySlot(state: GrillState): number {
  return state.slots.findIndex((piece) => piece === null);
}

/** 放一片生肉到指定烤位；烤位被占或越界时原样返回 */
export function placeMeat(state: GrillState, kind: MeatKind, slot: number): GrillState {
  if (slot < 0 || slot >= state.slots.length || state.slots[slot] !== null) return state;
  const piece: MeatPiece = { id: state.nextId, kind, side: 0, progress: [0, 0], status: 'raw' };
  return { ...replaceSlot(state, slot, piece), nextId: state.nextId + 1 };
}

/** 推进 dt 秒：只有朝下那一面在受热；熟了的肉继续放着也会烤糊 */
export function advanceGrill(state: GrillState, dt: number): GrillState {
  if (dt <= 0) return state;
  const rate = HEAT_RATE[state.heat];
  let changed = false;
  const slots = state.slots.map((piece) => {
    if (!piece || piece.status === 'burnt') return piece;
    const progress: [number, number] = [piece.progress[0], piece.progress[1]];
    progress[piece.side] += (dt * rate) / MEATS[piece.kind].cookSeconds;
    changed = true;
    return withStatus({ ...piece, progress });
  });
  return changed ? { ...state, slots } : state;
}

/** 翻面：只有还没熟、也没糊的肉能翻 */
export function flipMeat(state: GrillState, slot: number): GrillState {
  const piece = state.slots[slot];
  if (!piece || (piece.status !== 'raw' && piece.status !== 'cooking')) return state;
  return replaceSlot(state, slot, { ...piece, side: piece.side === 0 ? 1 : 0 });
}

/** 装盘得分：基础分 ×(1 + 0.5 × 完美面数) */
export function serveScore(piece: MeatPiece): number {
  const perfect = piece.progress.filter((p) => p >= 1 && p < PERFECT_MAX).length;
  return Math.round(MEATS[piece.kind].score * (1 + perfect * 0.5));
}

/** 装盘：只有两面都熟（ready）的肉能装 */
export function serveMeat(state: GrillState, slot: number): GrillState {
  const piece = state.slots[slot];
  if (!piece || piece.status !== 'ready') return state;
  return {
    ...replaceSlot(state, slot, null),
    served: state.served + 1,
    servedByKind: { ...state.servedByKind, [piece.kind]: state.servedByKind[piece.kind] + 1 },
    score: state.score + serveScore(piece),
  };
}

/** 丢掉烤糊的肉 */
export function discardMeat(state: GrillState, slot: number): GrillState {
  const piece = state.slots[slot];
  if (!piece || piece.status !== 'burnt') return state;
  return { ...replaceSlot(state, slot, null), burnt: state.burnt + 1 };
}

/** 点一下烤位上的肉：没熟 → 翻面，熟了 → 装盘，糊了 → 丢掉 */
export function tapMeat(state: GrillState, slot: number): GrillState {
  const piece = state.slots[slot];
  if (!piece) return state;
  if (piece.status === 'burnt') return discardMeat(state, slot);
  if (piece.status === 'ready') return serveMeat(state, slot);
  return flipMeat(state, slot);
}

export function setHeat(state: GrillState, heat: HeatLevel): GrillState {
  return { ...state, heat };
}
