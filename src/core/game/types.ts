/** 三种肉：牛排 / 牛五花 / 牛肉卷 */
export type MeatKind = 'steak' | 'belly' | 'roll';

/** 肉的哪一面：0 = 先烤的那一面，1 = 另一面 */
export type Side = 0 | 1;

export interface MeatDef {
  kind: MeatKind;
  name: string;
  /** 标准火力下，单面从生到熟所需秒数 */
  cookSeconds: number;
  /** 标准火力下，单面从生到烤糊所需秒数 */
  burnSeconds: number;
  /** 装盘基础分 */
  score: number;
}

export const MEATS: Record<MeatKind, MeatDef> = {
  // 牛排：厚，难熟，容错窗口最宽
  steak: { kind: 'steak', name: '牛排', cookSeconds: 6, burnSeconds: 12, score: 30 },
  // 牛五花：薄，油多，中等容错
  belly: { kind: 'belly', name: '牛五花', cookSeconds: 3.5, burnSeconds: 7, score: 15 },
  // 牛肉卷：最薄，熟得最快，最容易烤糊
  roll: { kind: 'roll', name: '牛肉卷', cookSeconds: 2, burnSeconds: 4.5, score: 10 },
};

/** 托盘上的摆放顺序 */
export const MEAT_ORDER: readonly MeatKind[] = ['steak', 'belly', 'roll'];

/** 火力档位：只影响加热速度，不改变判定口径 */
export type HeatLevel = 1 | 2 | 3;

export const HEAT_RATE: Record<HeatLevel, number> = {
  1: 0.6,
  2: 1,
  3: 1.8,
};

export const HEAT_NAMES: Record<HeatLevel, string> = {
  1: '小火',
  2: '中火',
  3: '猛火',
};

/**
 * raw      刚上烤盘，两面都没动
 * cooking  至少一面开始受热，还没两面都熟
 * ready    两面都熟，可以装盘（继续放着还会烤糊）
 * burnt    任意一面烤糊，只能丢掉
 */
export type MeatStatus = 'raw' | 'cooking' | 'ready' | 'burnt';

export interface MeatPiece {
  id: number;
  kind: MeatKind;
  /** 当前朝下、正在受热的那一面 */
  side: Side;
  /** 两面各自的熟度：0 = 生，1 = 熟，>= burnRatio 即糊 */
  progress: [number, number];
  status: MeatStatus;
}

export interface GrillState {
  slots: (MeatPiece | null)[];
  heat: HeatLevel;
  nextId: number;
  /** 已装盘数 */
  served: number;
  /** 每种肉各装盘了几份（关卡配额用） */
  servedByKind: Record<MeatKind, number>;
  /** 烤糊丢弃数 */
  burnt: number;
  score: number;
}
