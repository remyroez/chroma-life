import { describe, expect, it } from 'vitest';
import { MAX_RLE_CELLS, parseRle, rotateCells90 } from '../../src/core';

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

  it('旧式の S/B 表記（23/3）を読み、B0 も除去する', () => {
    expect(parseRle('x = 1, y = 1, rule = 23/3\no!')).toMatchObject({
      rule: 0x01808,
      strippedB0: false,
    });
    expect(parseRle('x = 1, y = 1, rule = 23/03\no!')).toMatchObject({
      rule: 0x01808,
      strippedB0: true,
    });
  });

  it('上限を超える生存セルは展開せずエラー', () => {
    const n = MAX_RLE_CELLS + 1;
    expect(() => parseRle(`x = ${n}, y = 1\n${n}o!`)).toThrow('上限');
  });

  it.each([
    ['B3/S23', false],
    ['s 2 3 / b 3', false],
    ['2 3 / 3', false],
    ['2 3 / 0 3', true],
    ['S23/B30', true],
  ])('ヘッダ %s とコメント混在の本文を正規化する', (header, strippedB0) => {
    expect(parseRle(`#N Test\rx=1,y=1,rule=${header}\r#C line\r o !`)).toMatchObject({
      name: 'Test',
      cells: [[0, 0]],
      rule: 0x01808,
      strippedB0,
    });
  });

  it('旧式の生存条件側の 0 は S0 として保持する', () => {
    expect(parseRle('x=1,y=1,rule=023/3\no!')).toMatchObject({ rule: 0x01a08, strippedB0: false });
  });

  it('複数ランの合計が上限を超えたら展開前に止める', () => {
    expect(() => parseRle(`x=${MAX_RLE_CELLS},y=2\no$${MAX_RLE_CELLS}o!`)).toThrow('上限');
  });

  it('大規模な列を引数の個数制限を受けずに回転できる', () => {
    const { cells } = parseRle('x=150000,y=1\n150000o!');
    const rotated = rotateCells90(cells, 1);
    expect(rotated).toHaveLength(150000);
    expect(rotated.at(-1)).toEqual([0, 149999]);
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
    ['安全な整数を超えるラン', 'x=2,y=1\n9007199254740992b!'],
    ['安全な整数を超える寸法', 'x=9007199254740992,y=1\no!'],
    ['余分な数値', 'x = 2, y = 1\no3!'],
    ['不正ルール', 'x = 1, y = 1, rule = Foo\no!'],
  ])('%s はエラー', (_label, text) => {
    expect(() => parseRle(text)).toThrow();
  });
});
