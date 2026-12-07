import { describe, expect, it } from 'vitest';
import {
  advanceGrill,
  burnRatio,
  createGrill,
  discardMeat,
  firstEmptySlot,
  flipMeat,
  meatStatus,
  placeMeat,
  serveMeat,
  serveScore,
  setHeat,
  tapMeat,
} from '../src/core/game/logic';
import { levelDef, levelStatus, missingQuota } from '../src/core/game/level';
import { MEATS, type GrillState, type MeatKind, type MeatPiece } from '../src/core/game/types';

/** 标准火力下把第一片肉烤 seconds 秒 */
function cook(state: GrillState, seconds: number): GrillState {
  return advanceGrill(state, seconds);
}

function pieceOf(kind: MeatKind, progress: [number, number]): MeatPiece {
  return { id: 1, kind, side: 0, progress, status: 'cooking' };
}

function placeFirst(kind: MeatKind): GrillState {
  return placeMeat(createGrill(), kind, 0);
}

describe('三种肉的参数', () => {
  it('牛排、牛五花、牛肉卷的烤糊时间依次变短（越薄越容易糊）', () => {
    expect(MEATS.steak.burnSeconds).toBeGreaterThan(MEATS.belly.burnSeconds);
    expect(MEATS.belly.burnSeconds).toBeGreaterThan(MEATS.roll.burnSeconds);
  });

  it('每种肉都是「熟」早于「糊」', () => {
    for (const def of Object.values(MEATS)) {
      expect(def.burnSeconds).toBeGreaterThan(def.cookSeconds);
    }
  });
});

describe('放肉与翻面', () => {
  it('放到空位成功，被占的位子放不进去', () => {
    const state = placeFirst('steak');
    expect(state.slots[0]?.kind).toBe('steak');
    expect(state.slots[0]?.status).toBe('raw');
    const again = placeMeat(state, 'roll', 0);
    expect(again).toBe(state);
  });

  it('越界的位子原样返回', () => {
    const state = createGrill();
    expect(placeMeat(state, 'steak', -1)).toBe(state);
    expect(placeMeat(state, 'steak', state.slots.length)).toBe(state);
  });

  it('firstEmptySlot 找到第一个空位，满了返回 -1', () => {
    let state = createGrill(2);
    expect(firstEmptySlot(state)).toBe(0);
    state = placeMeat(state, 'steak', 1);
    expect(firstEmptySlot(state)).toBe(0);
    state = placeMeat(state, 'roll', 0);
    expect(firstEmptySlot(state)).toBe(-1);
  });

  it('只有朝下那一面受热，翻面后换另一面', () => {
    let state = placeFirst('steak');
    state = cook(state, 3);
    expect(state.slots[0]?.progress[0]).toBeCloseTo(0.5);
    expect(state.slots[0]?.progress[1]).toBe(0);
    state = flipMeat(state, 0);
    expect(state.slots[0]?.side).toBe(1);
    state = cook(state, 3);
    expect(state.slots[0]?.progress[0]).toBeCloseTo(0.5);
    expect(state.slots[0]?.progress[1]).toBeCloseTo(0.5);
  });
});

describe('火力', () => {
  it('猛火比小火熟得快', () => {
    const base = placeFirst('belly');
    const low = cook(setHeat(base, 1), 2);
    const high = cook(setHeat(base, 3), 2);
    expect(high.slots[0]!.progress[0]).toBeGreaterThan(low.slots[0]!.progress[0] * 2);
  });
});

describe('熟与装盘', () => {
  it('只烤一面不算熟，不能装盘', () => {
    const state = cook(placeFirst('steak'), MEATS.steak.cookSeconds);
    expect(state.slots[0]?.status).toBe('cooking');
    expect(serveMeat(state, 0)).toBe(state);
  });

  it('两面都熟后可以装盘并得分', () => {
    let state = placeFirst('steak');
    state = cook(state, MEATS.steak.cookSeconds);
    state = flipMeat(state, 0);
    state = cook(state, MEATS.steak.cookSeconds);
    expect(state.slots[0]?.status).toBe('ready');
    const served = serveMeat(state, 0);
    expect(served.slots[0]).toBeNull();
    expect(served.served).toBe(1);
    expect(served.score).toBeGreaterThan(0);
  });

  it('装盘会计入对应种类的份数', () => {
    let state = placeFirst('belly');
    state = cook(state, MEATS.belly.cookSeconds);
    state = flipMeat(state, 0);
    state = cook(state, MEATS.belly.cookSeconds);
    const served = serveMeat(state, 0);
    expect(served.servedByKind).toEqual({ steak: 0, belly: 1, roll: 0 });
  });

  it('火候完美（刚好熟）比烤过头得分高', () => {
    const perfect = serveScore(pieceOf('steak', [1.05, 1.05]));
    const overdone = serveScore(pieceOf('steak', [1.4, 1.4]));
    expect(perfect).toBeGreaterThan(overdone);
  });

  it('完美面数只算落在完美窗口内的面', () => {
    expect(serveScore(pieceOf('roll', [1.1, 1.5]))).toBe(Math.round(MEATS.roll.score * 1.5));
  });
});

describe('烤糊', () => {
  it('一直不翻面会把朝下那面烤糊', () => {
    const state = cook(placeFirst('roll'), MEATS.roll.burnSeconds);
    expect(state.slots[0]?.status).toBe('burnt');
  });

  it('熟了不装盘继续放着也会烤糊', () => {
    let state = placeFirst('belly');
    state = cook(state, MEATS.belly.cookSeconds);
    state = flipMeat(state, 0);
    state = cook(state, MEATS.belly.cookSeconds);
    expect(state.slots[0]?.status).toBe('ready');
    state = cook(state, MEATS.belly.burnSeconds);
    expect(state.slots[0]?.status).toBe('burnt');
  });

  it('烤糊的肉不能翻面、不能装盘，只能丢掉', () => {
    const burnt = cook(placeFirst('roll'), MEATS.roll.burnSeconds);
    expect(flipMeat(burnt, 0)).toBe(burnt);
    expect(serveMeat(burnt, 0)).toBe(burnt);
    const discarded = discardMeat(burnt, 0);
    expect(discarded.slots[0]).toBeNull();
    expect(discarded.burnt).toBe(1);
    expect(discarded.score).toBe(0);
  });

  it('糊了以后不再继续加热', () => {
    const burnt = cook(placeFirst('roll'), MEATS.roll.burnSeconds);
    const after = cook(burnt, 10);
    expect(after.slots[0]).toBe(burnt.slots[0]);
  });

  it('没糊的肉不能被丢掉', () => {
    const state = cook(placeFirst('steak'), 1);
    expect(discardMeat(state, 0)).toBe(state);
  });
});

describe('tapMeat 按状态分发', () => {
  it('没熟 → 翻面', () => {
    const state = cook(placeFirst('steak'), 2);
    expect(tapMeat(state, 0).slots[0]?.side).toBe(1);
  });

  it('熟了 → 装盘', () => {
    let state = placeFirst('belly');
    state = cook(state, MEATS.belly.cookSeconds);
    state = flipMeat(state, 0);
    state = cook(state, MEATS.belly.cookSeconds);
    const tapped = tapMeat(state, 0);
    expect(tapped.slots[0]).toBeNull();
    expect(tapped.served).toBe(1);
  });

  it('糊了 → 丢掉', () => {
    const state = cook(placeFirst('roll'), MEATS.roll.burnSeconds);
    expect(tapMeat(state, 0).burnt).toBe(1);
  });

  it('空位点一下没有任何效果', () => {
    const state = createGrill();
    expect(tapMeat(state, 0)).toBe(state);
  });
});

describe('meatStatus / burnRatio', () => {
  it('burnRatio = 烤糊秒数 / 熟秒数', () => {
    expect(burnRatio('steak')).toBeCloseTo(MEATS.steak.burnSeconds / MEATS.steak.cookSeconds);
  });

  it('刚放上去是 raw', () => {
    expect(meatStatus(placeFirst('belly').slots[0]!)).toBe('raw');
  });
});

/** 直接构造一个「已经装盘若干」的烤盘状态 */
function servedState(score: number, byKind: Partial<Record<MeatKind, number>>, burnt = 0): GrillState {
  return {
    ...createGrill(),
    score,
    burnt,
    served: Object.values(byKind).reduce((sum, n) => sum + (n ?? 0), 0),
    servedByKind: { steak: byKind.steak ?? 0, belly: byKind.belly ?? 0, roll: byKind.roll ?? 0 },
  };
}

describe('关卡规则', () => {
  it('关卡越高目标分越高、配额越多', () => {
    const l1 = levelDef(1);
    const l3 = levelDef(3);
    const l5 = levelDef(5);
    expect(l3.targetScore).toBeGreaterThan(l1.targetScore);
    expect(l5.targetScore).toBeGreaterThan(l3.targetScore);
    expect(l3.quota.steak).toBeGreaterThan(l1.quota.steak);
    expect(l5.quota.steak).toBeGreaterThan(l3.quota.steak);
  });

  it('非法关卡号按第 1 关算', () => {
    expect(levelDef(0)).toEqual(levelDef(1));
    expect(levelDef(-3)).toEqual(levelDef(1));
    expect(levelDef(2.7).level).toBe(2);
  });

  it('配额只占目标分的一部分，剩下的可以自由组合', () => {
    for (const level of [1, 2, 3, 5, 8]) {
      const def = levelDef(level);
      const minQuotaScore = (Object.keys(def.quota) as MeatKind[]).reduce(
        (sum, kind) => sum + def.quota[kind] * MEATS[kind].score,
        0,
      );
      expect(minQuotaScore).toBeLessThan(def.targetScore);
    }
  });

  it('每种肉都要一些：三种肉都有配额', () => {
    for (const level of [1, 4, 9]) {
      const def = levelDef(level);
      expect(def.quota.steak).toBeGreaterThan(0);
      expect(def.quota.belly).toBeGreaterThan(0);
      expect(def.quota.roll).toBeGreaterThan(0);
    }
  });

  it('分数不够就是没过关', () => {
    const def = levelDef(1);
    expect(levelStatus(servedState(50, { steak: 1, belly: 1, roll: 1 }), def)).toBe('playing');
  });

  it('分数够了但配额没齐还要继续烤', () => {
    const def = levelDef(1);
    const state = servedState(def.targetScore + 50, { steak: 2, belly: 1, roll: 0 });
    expect(levelStatus(state, def)).toBe('playing');
    expect(missingQuota(state, def)).toEqual([{ kind: 'roll', need: 1 }]);
  });

  it('分数达标且每种肉都够份数就过关', () => {
    const def = levelDef(1);
    const state = servedState(def.targetScore, { steak: 1, belly: 1, roll: 1 });
    expect(levelStatus(state, def)).toBe('passed');
    expect(missingQuota(state, def)).toEqual([]);
  });

  it('烤糊不超过上限不失败，超过就失败', () => {
    const def = levelDef(1);
    expect(levelStatus(servedState(0, {}, def.maxBurnt), def)).toBe('playing');
    expect(levelStatus(servedState(0, {}, def.maxBurnt + 1), def)).toBe('failed');
  });

  it('烤糊超限优先判失败，哪怕分数和配额都够了', () => {
    const def = levelDef(1);
    const state = servedState(def.targetScore + 10, { steak: 1, belly: 1, roll: 1 }, def.maxBurnt + 1);
    expect(levelStatus(state, def)).toBe('failed');
  });
});
