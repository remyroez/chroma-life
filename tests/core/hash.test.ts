import { describe, expect, it } from 'vitest';
import { cellHash, SALT_PARENT_PICK, SALT_RULE_TIE_BASE } from '../../src/core';

describe('cellHash', () => {
  // 期待値は任意精度整数による別実装（BigInt）で算出したもの
  it.each([
    [1, 0, 0, 0, SALT_PARENT_PICK, 0xd6acf775],
    [1, 5, -1, -32, SALT_PARENT_PICK, 0x49a1727c],
    [0xffffffff, 123, 2147483647, -2147483648, SALT_RULE_TIE_BASE + 3, 0x8d721587],
  ])('cellHash(%i, %i, %i, %i, %i)', (seed, step, x, y, salt, expected) => {
    expect(cellHash(seed, step, x, y, salt)).toBe(expected);
  });

  it('どの引数を 1 つ変えても結果が変わる', () => {
    const base = cellHash(1, 1, 1, 1, 1);
    expect(cellHash(2, 1, 1, 1, 1)).not.toBe(base);
    expect(cellHash(1, 2, 1, 1, 1)).not.toBe(base);
    expect(cellHash(1, 1, 2, 1, 1)).not.toBe(base);
    expect(cellHash(1, 1, 1, 2, 1)).not.toBe(base);
    expect(cellHash(1, 1, 1, 1, 2)).not.toBe(base);
  });

  it('seed と step の交換や同じ XOR 値で衝突しない例', () => {
    expect(cellHash(1, 2, 5, 6, 7)).not.toBe(cellHash(2, 1, 5, 6, 7));
    expect(cellHash(1, 2, 5, 6, 7)).not.toBe(cellHash(3, 0, 5, 6, 7));
  });
});
