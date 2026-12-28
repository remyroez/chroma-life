import type { PatternStamp, RlePattern } from '../../core';

export const CUSTOM_STAMP_ID = 'custom';
/** プレビューを毎フレーム描くため、スタンプ化できるセル数には上限を設ける */
export const MAX_STAMP_CELLS = 100_000;

export interface CustomStamp extends PatternStamp {
  /** RLE ヘッダのルールを採用した場合のみ持つ。なければ配置時のブラシルールを使う */
  readonly rule?: number;
}

/** 直接配置では正規化したセル配列を複製せず、余白だけを差し引く。 */
export function getPatternBounds(pattern: RlePattern) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of pattern.cells) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  if (pattern.cells.length === 0) throw new Error('生存セルがありません');
  return { minX, minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/** RLE の余白を切り詰めて、回転・中央合わせが生存セル基準になるスタンプにする。 */
export function createCustomStamp(pattern: RlePattern, rule?: number): CustomStamp {
  if (pattern.cells.length > MAX_STAMP_CELLS) {
    throw new RangeError(`スタンプの上限（${MAX_STAMP_CELLS} セル）を超えています`);
  }
  const { minX, minY, width, height } = getPatternBounds(pattern);
  return {
    id: CUSTOM_STAMP_ID,
    name: pattern.name ?? 'RLE パターン',
    width,
    height,
    cells: pattern.cells.map(([x, y]) => [x - minX, y - minY] as const),
    ...(rule !== undefined && { rule }),
  };
}
