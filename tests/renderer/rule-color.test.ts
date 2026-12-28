import { describe, expect, it } from 'vitest';
import { RULE_PRESETS } from '../../src/core';
import { getRuleDisplayColor } from '../../src/renderer/rule-color';

describe('getRuleDisplayColor', () => {
  it('決定論的な 24bit 色で、無効ビットは無視する', () => {
    for (const { rule } of RULE_PRESETS) {
      const color = getRuleDisplayColor(rule);
      expect(color).toBe(getRuleDisplayColor(rule | 1));
      expect(color).toBeGreaterThanOrEqual(0);
      expect(color).toBeLessThanOrEqual(0xffffff);
    }
  });

  it('定番ルール同士は異なる色になる', () => {
    const colors = new Set(RULE_PRESETS.map((p) => getRuleDisplayColor(p.rule)));
    expect(colors.size).toBe(RULE_PRESETS.length);
  });
});
