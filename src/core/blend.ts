import { blendColors } from './color';
import { cellHash, SALT_PARENT_PICK, SALT_RULE_TIE_BASE } from './hash';
import { maskRule } from './rule';
import type { AggregateMode, RuleBlendMode, WorldOptions } from './types';

/** 判定集約（前提：`totalCount >= 1`）。`majority` は厳密過半数で、同数は不成立。 */
export function aggregate(mode: AggregateMode, allowCount: number, totalCount: number): boolean {
  switch (mode) {
    case 'or':
      return allowCount >= 1;
    case 'and':
      return allowCount === totalCount;
    case 'majority':
      return 2 * allowCount > totalCount;
  }
}

/**
 * `rules` の先頭 `count` 個（`count >= 1`、固定走査順）をブレンドする。
 * 結果には常に `maskRule` を適用する。
 */
export function blendRules(
  rules: Uint32Array | readonly number[],
  count: number,
  mode: RuleBlendMode,
  seed: number,
  step: number,
  x: number,
  y: number,
): number {
  const first = rules[0] as number;
  let same = 1;
  while (same < count && rules[same] === first) same++;
  if (same >= count) return maskRule(first);

  switch (mode) {
    case 'majority': {
      let result = 0;
      for (let b = 1; b <= 17; b++) {
        let ones = 0;
        for (let i = 0; i < count; i++) ones += ((rules[i] as number) >>> b) & 1;
        const bit =
          2 * ones === count
            ? cellHash(seed, step, x, y, SALT_RULE_TIE_BASE + b) & 1
            : Number(2 * ones > count);
        result |= bit << b;
      }
      return maskRule(result);
    }
    case 'or': {
      let result = first;
      for (let i = 1; i < count; i++) result |= rules[i] as number;
      return maskRule(result);
    }
    case 'and': {
      let result = first;
      for (let i = 1; i < count; i++) result &= rules[i] as number;
      return maskRule(result);
    }
    case 'random':
      return maskRule(rules[cellHash(seed, step, x, y, SALT_PARENT_PICK) % count] as number);
  }
}

export interface BirthAttributes {
  color: number;
  rule: number;
}

export type BirthOptions = Pick<
  WorldOptions,
  | 'inheritColor'
  | 'inheritRule'
  | 'defaultColor'
  | 'defaultRule'
  | 'colorBlendMode'
  | 'ruleBlendMode'
  | 'worldSeed'
>;

/**
 * 誕生セルの色とルールを、誕生を許可した親集合（先頭 `count` 個、固定走査順）から決定する。
 * 色・ルールとも `random` で継承 ON なら、同じソルトを使うため同一の親からペア継承される。
 * 結果は `out` に書き込んで返す（ホットパスでは `out` を再利用する）。
 */
export function resolveBirthAttributes(
  parentColors: Uint32Array | readonly number[],
  parentRules: Uint32Array | readonly number[],
  count: number,
  options: BirthOptions,
  step: number,
  x: number,
  y: number,
  out: BirthAttributes = { color: 0, rule: 0 },
): BirthAttributes {
  const seed = options.worldSeed;
  out.color = options.inheritColor
    ? blendColors(parentColors, count, options.colorBlendMode, seed, step, x, y)
    : options.defaultColor;
  out.rule = options.inheritRule
    ? blendRules(parentRules, count, options.ruleBlendMode, seed, step, x, y)
    : maskRule(options.defaultRule);
  return out;
}
