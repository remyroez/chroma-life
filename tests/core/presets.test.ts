import { describe, expect, it } from 'vitest';
import { DEFAULT_RULE, findRulePresetByMask, formatRule, RULE_PRESETS } from '../../src/core';

describe('RULE_PRESETS', () => {
  it('9 種が正規化表記と一致し、重複しない', () => {
    expect(RULE_PRESETS).toHaveLength(9);
    for (const preset of RULE_PRESETS) expect(formatRule(preset.rule)).toBe(preset.notation);
    expect(new Set(RULE_PRESETS.map((p) => p.rule)).size).toBe(9);
  });

  it('ルール値から検索でき、無効ビットは無視する', () => {
    expect(findRulePresetByMask(DEFAULT_RULE)?.name).toBe("Conway's Life");
    expect(findRulePresetByMask(DEFAULT_RULE | 1)?.name).toBe("Conway's Life");
    expect(findRulePresetByMask(0)).toBeUndefined();
  });
});
