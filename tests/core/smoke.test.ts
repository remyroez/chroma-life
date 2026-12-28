import { describe, expect, it } from 'vitest';
import { RULE_MASK } from '../../src/core';

describe('RULE_MASK', () => {
  it('B0（bit 0）を含まない', () => {
    expect(RULE_MASK & 1).toBe(0);
  });

  it('B1..B8 / S0..S8（bit 1..17）をすべて含み、bit 18 以上を含まない', () => {
    for (let bit = 1; bit <= 17; bit++) {
      expect((RULE_MASK >>> bit) & 1).toBe(1);
    }
    expect(RULE_MASK >>> 18).toBe(0);
  });

  it('B3/S23 はマスクで変化せず、B0 を加えても除去される', () => {
    const conway = (1 << 3) | (1 << 11) | (1 << 12);
    expect(conway).toBe(0x01808);
    expect(conway & RULE_MASK).toBe(conway);
    expect((conway | 1) & RULE_MASK).toBe(conway);
  });
});
