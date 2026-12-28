import { maskRule, parseRule } from '../rule';

export interface RulePreset {
  readonly name: string;
  /** 正規化済みの B/S 表記 */
  readonly notation: string;
  readonly rule: number;
}

function preset(name: string, notation: string): RulePreset {
  return { name, notation, rule: parseRule(notation) };
}

/** 定番ルール（docs/spec.md 6.5） */
export const RULE_PRESETS: readonly RulePreset[] = [
  preset("Conway's Life", 'B3/S23'),
  preset('HighLife', 'B36/S23'),
  preset('Seeds', 'B2/S'),
  preset('Day & Night', 'B3678/S34678'),
  preset('Life Without Death', 'B3/S012345678'),
  preset('Diamoeba', 'B35678/S5678'),
  preset('Anneal', 'B4678/S35678'),
  preset('Maze', 'B3/S12345'),
  preset('Morley', 'B368/S245'),
];

/** ルール値が一致する定番プリセットを返す（B0 等の無効ビットは無視）。 */
export function findRulePresetByMask(rule: number): RulePreset | undefined {
  const masked = maskRule(rule);
  return RULE_PRESETS.find((p) => p.rule === masked);
}
