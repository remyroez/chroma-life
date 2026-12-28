import { describe, expect, it } from 'vitest';
import {
  aggregate,
  blendRules,
  cellHash,
  createDefaultWorldOptions,
  parseRule,
  RULE_MASK,
  resolveBirthAttributes,
  SALT_RULE_TIE_BASE,
} from '../../src/core';

describe('aggregate', () => {
  it.each([
    ['or', 0, 3, false],
    ['or', 1, 3, true],
    ['and', 2, 3, false],
    ['and', 3, 3, true],
    ['majority', 1, 2, false],
    ['majority', 2, 4, false],
    ['majority', 2, 3, true],
    ['majority', 1, 1, true],
  ] as const)('%s: %i/%i → %s', (mode, allow, total, expected) => {
    expect(aggregate(mode, allow, total)).toBe(expected);
  });
});

describe('blendRules', () => {
  const conway = parseRule('B3/S23');
  const highLife = parseRule('B36/S23');
  const seeds = parseRule('B2/S');

  it('単一・同一ルールは maskRule のみ適用する', () => {
    for (const mode of ['majority', 'or', 'and', 'random'] as const) {
      expect(blendRules([conway | 1], 1, mode, 1, 0, 0, 0)).toBe(conway);
      expect(blendRules([conway, conway], 2, mode, 1, 0, 0, 0)).toBe(conway);
    }
  });

  it('majority は奇数親でビットごとの多数決', () => {
    expect(blendRules([conway, highLife, seeds], 3, 'majority', 1, 0, 0, 0)).toBe(conway);
    expect(blendRules([highLife, conway, highLife], 3, 'majority', 1, 0, 0, 0)).toBe(highLife);
  });

  it('majority の同数ビットだけをハッシュで決め、シードで結果が変わる', () => {
    const results = new Set<number>();
    for (let seed = 0; seed < 32; seed++) {
      const tie = cellHash(seed, 9, -3, 4, SALT_RULE_TIE_BASE + 6) & 1;
      const result = blendRules([conway, highLife], 2, 'majority', seed, 9, -3, 4);
      expect(result).toBe(conway | (tie << 6));
      results.add(result);
    }
    expect(results).toEqual(new Set([conway, highLife]));
  });

  it('or / and はビット合成し、無効ビットを除去する', () => {
    expect(blendRules([conway, seeds], 2, 'or', 1, 0, 0, 0)).toBe(parseRule('B23/S23'));
    expect(blendRules([conway, highLife], 2, 'and', 1, 0, 0, 0)).toBe(conway);
    expect(blendRules([0xffffffff, 1], 2, 'or', 1, 0, 0, 0)).toBe(RULE_MASK);
    expect(blendRules([0xffffffff, 1], 2, 'and', 1, 0, 0, 0)).toBe(0);
  });
});

describe('resolveBirthAttributes', () => {
  const colors = [0x000001, 0x000002, 0x000003];
  const rules = [parseRule('B1/S'), parseRule('B2/S'), parseRule('B3/S')];

  it('random × random は同一の親からペア継承する', () => {
    const options = createDefaultWorldOptions({
      colorBlendMode: 'random',
      ruleBlendMode: 'random',
    });
    const picked = new Set<number>();
    for (let x = 0; x < 50; x++) {
      const { color, rule } = resolveBirthAttributes(colors, rules, 3, options, 0, x, 0);
      expect(rules.indexOf(rule)).toBe(colors.indexOf(color));
      picked.add(color);
    }
    expect(picked.size).toBe(3);
  });

  it('継承 OFF の属性だけが既定値になる', () => {
    const base = { defaultColor: 0xabcdef, defaultRule: parseRule('B36/S23') };
    const none = createDefaultWorldOptions({ ...base, inheritColor: false, inheritRule: false });
    expect(resolveBirthAttributes(colors, rules, 3, none, 0, 0, 0)).toEqual({
      color: 0xabcdef,
      rule: base.defaultRule,
    });
    const colorOnly = createDefaultWorldOptions({ ...base, inheritRule: false });
    expect(resolveBirthAttributes(colors, rules, 1, colorOnly, 0, 0, 0)).toEqual({
      color: 0x000001,
      rule: base.defaultRule,
    });
  });
});
