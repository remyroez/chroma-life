import { describe, expect, it } from 'vitest';
import {
  allowsBirth,
  allowsSurvival,
  DEFAULT_RULE,
  formatRule,
  maskRule,
  parseRule,
  parseRuleLenient,
  RULE_MASK,
} from '../../src/core';

describe('rule', () => {
  it('maskRule は B0 と bit 18 以上を除去する', () => {
    expect(maskRule(0xffffffff)).toBe(RULE_MASK);
    expect(maskRule(1)).toBe(0);
    expect(maskRule(1 << 18)).toBe(0);
  });

  it('Conway の誕生・生存条件を判定する', () => {
    const counts = [0, 1, 2, 3, 4, 5, 6, 7, 8];
    expect(counts.filter((n) => allowsBirth(DEFAULT_RULE, n))).toEqual([3]);
    expect(counts.filter((n) => allowsSurvival(DEFAULT_RULE, n))).toEqual([2, 3]);
    expect(allowsBirth(0xffffffff, 0)).toBe(false);
    expect(allowsSurvival(parseRule('B/S08'), 0)).toBe(true);
    expect(allowsSurvival(parseRule('B/S08'), 8)).toBe(true);
  });

  it.each([
    ['B3/S23', 0x01808],
    ['b3/s23', 0x01808],
    ['  B 3 / S 3 2 \n', 0x01808],
    ['S23/B3', 0x01808],
    ['B2/S', 0x00004],
    ['B/S', 0],
    ['B12345678/S012345678', RULE_MASK],
  ])('parseRule(%j)', (input, expected) => {
    expect(parseRule(input)).toBe(expected);
  });

  it('formatRule は昇順・B0 なしで出力する', () => {
    expect(formatRule(parseRule('b63/s32'))).toBe('B36/S23');
    expect(formatRule(0xffffffff)).toBe('B12345678/S012345678');
    expect(formatRule(0)).toBe('B/S');
  });

  it('全ルール値で parse / format が往復一致する', () => {
    for (let rule = 0; rule <= RULE_MASK; rule += 2) {
      if (parseRule(formatRule(rule)) !== rule) expect.fail(`往復不一致: ${rule}`);
    }
  });

  it.each(['', 'B3', '3/23', 'B9/S23', 'B3S23', 'B3/S23x', 'B3/B3', 'B03/S23'])(
    'parseRule(%j) はエラー',
    (input) => {
      expect(() => parseRule(input)).toThrow();
    },
  );

  it('parseRuleLenient は B0 を除去して通知し、構文不正はエラーにする', () => {
    expect(parseRuleLenient('B03/S23')).toEqual({ rule: 0x01808, strippedB0: true });
    expect(parseRuleLenient('B3/S023')).toEqual({ rule: 0x01a08, strippedB0: false });
    expect(() => parseRuleLenient('LifeHistory')).toThrow();
  });
});
