import { DEFAULT_COLOR } from './color';
import { DEFAULT_RULE, maskRule } from './rule';
import type {
  AggregateMode,
  BoundaryMode,
  ColorBlendMode,
  RuleBlendMode,
  WorldOptions,
  WorldTopology,
} from './types';

/** 有限ワールドの一辺の最小サイズ */
export const MIN_FINITE_SIZE = 8;

const AGGREGATE_MODES: readonly AggregateMode[] = ['or', 'and', 'majority'];

/** 列挙型オプションの許容値 */
export const OPTION_VALUES = {
  topology: ['finite', 'infinite'] as readonly WorldTopology[],
  boundary: ['torus', 'fixed'] as readonly BoundaryMode[],
  birthMode: AGGREGATE_MODES,
  survivalMode: AGGREGATE_MODES,
  ruleBlendMode: ['majority', 'or', 'and', 'random'] as readonly RuleBlendMode[],
  colorBlendMode: ['oklab', 'srgb', 'random'] as readonly ColorBlendMode[],
};

const DEFAULTS: Readonly<WorldOptions> = {
  topology: 'finite',
  width: 128,
  height: 128,
  boundary: 'torus',
  birthMode: 'or',
  survivalMode: 'or',
  inheritColor: true,
  inheritRule: true,
  defaultColor: DEFAULT_COLOR,
  defaultRule: DEFAULT_RULE,
  ruleBlendMode: 'majority',
  colorBlendMode: 'oklab',
  worldSeed: 1,
};

/**
 * `base` に `patch` を重ねて検証・正規化した新しいオプションを返す（入力は変更しない）。
 * `undefined` の項目は無視する。色は 24bit、ルールは `maskRule`、シードは uint32 に正規化する。
 */
export function mergeWorldOptions(
  base: Readonly<WorldOptions>,
  patch: Partial<WorldOptions>,
): WorldOptions {
  const defined = Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined),
  ) as Partial<WorldOptions>;
  const merged: WorldOptions = { ...base, ...defined };

  for (const key of Object.keys(OPTION_VALUES) as (keyof typeof OPTION_VALUES)[]) {
    if (!(OPTION_VALUES[key] as readonly string[]).includes(merged[key])) {
      throw new Error(`オプション ${key} の値が不正です: ${String(merged[key])}`);
    }
  }
  if (merged.topology === 'finite') {
    for (const key of ['width', 'height'] as const) {
      if (!Number.isInteger(merged[key]) || merged[key] < MIN_FINITE_SIZE) {
        throw new RangeError(
          `${key} は ${MIN_FINITE_SIZE} 以上の整数が必要です: ${String(merged[key])}`,
        );
      }
    }
  }
  // 近傍の絶対添字を Int32Array に保持する。
  if (merged.topology === 'finite' && merged.width * merged.height > 0x80000000) {
    throw new RangeError('有限盤面のセル数が int32 添字の範囲を超えます');
  }
  merged.defaultColor &= 0xffffff;
  merged.defaultRule = maskRule(merged.defaultRule);
  merged.worldSeed >>>= 0;
  return merged;
}

/** 既定のワールドオプションに `overrides` を適用して返す。 */
export function createDefaultWorldOptions(overrides: Partial<WorldOptions> = {}): WorldOptions {
  return mergeWorldOptions(DEFAULTS, overrides);
}
