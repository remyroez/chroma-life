import { describe, expect, it } from 'vitest';
import { parseRle } from '../../src/core';

describe('parseRle', () => {
  it('グライダーを名前・コメント・ルール付きで解析する', () => {
    const text = '#N Glider\r\n#C comment\r\nx = 3, y = 3, rule = b3/s23\r\nbob$2bo$3o!\r\nignored';
    expect(parseRle(text)).toEqual({
      width: 3,
      height: 3,
      name: 'Glider',
      rule: 0x01808,
      strippedB0: false,
      cells: [
        [1, 0],
        [2, 1],
        [0, 2],
        [1, 2],
        [2, 2],
      ],
    });
  });

  it('連続 $、行を跨ぐランレングス、空白を処理する', () => {
    const { cells, name, rule } = parseRle('x=12,y=4\no 3$ 1\n0b 2o\n!');
    expect(cells).toEqual([
      [0, 0],
      [10, 3],
      [11, 3],
    ]);
    expect(name).toBeUndefined();
    expect(rule).toBeUndefined();
  });

  it('B0 を除去して通知する', () => {
    expect(parseRle('x = 1, y = 1, rule = B03/S23\no!')).toMatchObject({
      rule: 0x01808,
      strippedB0: true,
    });
  });

  it('空パターンを受理する', () => {
    expect(parseRle('x = 0, y = 0\n!').cells).toEqual([]);
  });

  it.each([
    ['ヘッダなし', 'bob$2bo$3o!'],
    ['空文字列', ''],
    ['終端なし', 'x = 3, y = 1\n3o'],
    ['不正トークン', 'x = 3, y = 1\n3A!'],
    ['寸法超過', 'x = 2, y = 1\n3o!'],
    ['行数超過', 'x = 2, y = 1\n$o!'],
    ['ランレングス 0', 'x = 2, y = 1\n0o!'],
    ['余分な数値', 'x = 2, y = 1\no3!'],
    ['不正ルール', 'x = 1, y = 1, rule = Foo\no!'],
  ])('%s はエラー', (_label, text) => {
    expect(() => parseRle(text)).toThrow();
  });
});
