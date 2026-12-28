import type { CellSnapshot } from './types';

/** 固定 8 近傍走査順：NW, N, NE, W, E, SW, S, SE */
export const NEIGHBOR_DX = [-1, 0, 1, -1, 1, -1, 0, 1] as const;
export const NEIGHBOR_DY = [-1, -1, -1, 0, 0, 1, 1, 1] as const;

export const DEAD_CELL: CellSnapshot = Object.freeze({ alive: false, color: 0, rule: 0 });

export function assertInitialStep(initialStep: number): void {
  if (!Number.isSafeInteger(initialStep) || initialStep < 0) {
    throw new RangeError(`開始ステップは 0 以上の整数が必要です: ${initialStep}`);
  }
}

/** `step(count)` の引数と、進めた後の世代数を検証する。 */
export function assertStepCount(count: number, currentStep: number): void {
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new RangeError(`ステップ数は 0 以上の整数が必要です: ${count}`);
  }
  if (count > Number.MAX_SAFE_INTEGER - currentStep) {
    throw new RangeError('世代数が安全な整数の上限を超えます');
  }
}
