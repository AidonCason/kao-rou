/**
 * 关卡规则：每关有一个目标分数，每种肉都要烤够份数，烤糊太多直接失败。
 *
 * 配额故意只占目标分的一小部分——剩下的分数玩家可以自由选择烤什么，
 * 所以「每种肉都要一些」不会把玩法锁死。
 */
import { MEAT_ORDER, type GrillState, type MeatKind } from './types';

export interface LevelDef {
  level: number;
  /** 过关需要的分数 */
  targetScore: number;
  /** 每种肉至少装盘几份 */
  quota: Record<MeatKind, number>;
  /** 烤糊丢弃数超过这个值就失败 */
  maxBurnt: number;
}

export type LevelStatus = 'playing' | 'passed' | 'failed';

/** 第 level 关的规则（1 起；越高目标分越高、配额越多，烤糊上限不变） */
export function levelDef(level: number): LevelDef {
  const n = Math.max(1, Math.floor(level));
  const need = 1 + Math.floor((n - 1) / 2);
  return {
    level: n,
    targetScore: 100 + 60 * (n - 1),
    quota: { steak: need, belly: need, roll: need },
    maxBurnt: 3,
  };
}

/** 还差哪些肉各几份 */
export function missingQuota(state: GrillState, def: LevelDef): { kind: MeatKind; need: number }[] {
  return MEAT_ORDER.map((kind) => ({ kind, need: Math.max(0, def.quota[kind] - state.servedByKind[kind]) })).filter(
    (item) => item.need > 0,
  );
}

/**
 * 本关状态：
 * - failed   烤糊超过上限
 * - passed   分数达标且每种肉都够份数
 * - playing  还没到上面两种情况（分数够了但配额没齐也要继续烤）
 */
export function levelStatus(state: GrillState, def: LevelDef): LevelStatus {
  if (state.burnt > def.maxBurnt) return 'failed';
  if (state.score >= def.targetScore && missingQuota(state, def).length === 0) return 'passed';
  return 'playing';
}
