import { expect, it } from 'vitest';
import {
  cellHash,
  createWorldEngine,
  DEFAULT_RULE,
  deserializeWorldFromJson,
  parseRle,
  parseWorldJson,
  serializeWorldToJson,
} from '../../src/core';

const size = { width: 8, height: 8 };
const offsets = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [-1, 0],
  [1, 0],
  [-1, 1],
  [0, 1],
  [1, 1],
] as const;

it.each([2, 4, 6, 8])('majority: %i 票で同数なら誕生も生存もしない', (total) => {
  for (const alive of [false, true]) {
    const world = createWorldEngine({ ...size, birthMode: 'majority', survivalMode: 'majority' });
    const n = total - Number(alive);
    if (alive) world.setCell(0, 0, 1, 0);
    offsets.slice(0, n).forEach(([x, y], i) => {
      world.setCell((8 + x) % 8, (8 + y) % 8, i, i < total / 2 ? 1 << (alive ? 9 + n : n) : 0);
    });
    world.step();
    expect(world.getCell(0, 0).alive).toBe(false);
  }
});

it('ハッシュを使わない torus の平行移動で全属性が一致する', () => {
  const make = (shift: number) => {
    const world = createWorldEngine({ ...size, ruleBlendMode: 'or', colorBlendMode: 'srgb' });
    for (const [x, y] of [
      [0, -1],
      [1, 0],
      [-1, 1],
      [0, 1],
      [1, 1],
    ] as const)
      world.setCell(
        (8 + x + shift) % 8,
        (8 + y + shift) % 8,
        0x110000 * (x + 2) + y + 1,
        DEFAULT_RULE,
      );
    return world;
  };
  const edge = make(0),
    center = make(4);
  for (let t = 0; t < 16; t++) {
    edge.step();
    center.step();
    expect(edge.population).toBe(5);
    for (let y = 0; y < 8; y++)
      for (let x = 0; x < 8; x++)
        expect(edge.getCell(x, y)).toEqual(center.getCell((x + 4) % 8, (y + 4) % 8));
  }
});

it.each([0, 4])('random: (%i, y) で絶対座標・遷移元世代・許可親順に従う', (x) => {
  for (const skip of [false, true]) {
    const y = x;
    const parents = offsets.map(([dx, dy], i) => ({
      dx,
      dy,
      color: i + 1,
      rule: (skip && i % 3 === 1 ? 0 : 256) | (1 << (9 + i)),
    }));
    const allowed = parents.filter((p) => p.rule & 256);
    const picks = new Set<number>();
    for (let t = 10; t < 138; t++) {
      const world = createWorldEngine(
        { ...size, ruleBlendMode: 'random', colorBlendMode: 'random', worldSeed: 42 },
        t,
      );
      for (const p of parents)
        world.setCell((8 + x + p.dx) % 8, (8 + y + p.dy) % 8, p.color, p.rule);
      const index = cellHash(42, t, x, y, 0x1001) % allowed.length;
      picks.add(index);
      world.step();
      expect(world.getCell(x, y)).toEqual({
        alive: true,
        color: allowed[index]?.color,
        rule: allowed[index]?.rule,
      });
    }
    expect(picks.size).toBe(allowed.length);
  }
});

it('世代上限を超える複数ステップを更新前に拒否する', () => {
  const world = createWorldEngine(size, Number.MAX_SAFE_INTEGER - 1);
  world.setCell(0, 0, 1, 0);
  const before = serializeWorldToJson(world);
  expect(() => world.step(2)).toThrow(RangeError);
  expect(serializeWorldToJson(world)).toEqual(before);
  world.step();
  expect(world.stepCount).toBe(Number.MAX_SAFE_INTEGER);
});

it('無変更操作と設定変更は表示版を維持し、clear 後に旧バッファは復活しない', () => {
  const world = createWorldEngine(size);
  function versions(min = -1, max = 0) {
    const result: number[] = [];
    world.forEachVisibleChunk(min, min, max, max, (c) => result.push(c.version));
    return result;
  }
  world.setCell(7, 7, 1, 512);
  const first = versions();
  expect(first).toHaveLength(1);
  expect(versions(7, 8)).toEqual(first);
  expect(versions(8, 9)).toEqual([]);
  world.setCell(7, 7, 1, 513);
  world.deleteCell(0, 0);
  world.step(0);
  expect(() => world.step(-1)).toThrow();
  world.setOptions({ boundary: 'fixed' });
  expect(versions()).toEqual(first);
  expect(world.population).toBe(1);
  world.step();
  expect(versions()).not.toEqual(first);
  world.clear();
  expect(world.stepCount).toBe(0);
  world.step();
  expect(world.population).toBe(0);
  expect(versions()).toEqual([]);
});

it('空の JSON 盤面は往復できる', () => {
  const json = serializeWorldToJson(createWorldEngine(size));
  expect(serializeWorldToJson(deserializeWorldFromJson(json).engine)).toEqual(json);
});

it.each(['colors', 'rules', 'cells'] as const)('JSON オブジェクトの疎配列 %s は拒否する', (key) => {
  const world = createWorldEngine(size);
  world.setCell(1, 1, 1, 2);
  const json = serializeWorldToJson(world);
  if (key === 'cells') json.cells.length++;
  else json.palette[key] = new Array(1);
  expect(() => parseWorldJson(json)).toThrow();
});

it('有限盤面の容量を超えるセル配列と int32 添字を超える寸法を拒否する', () => {
  const json = serializeWorldToJson(createWorldEngine(size));
  expect(() => parseWorldJson({ ...json, cells: new Array(1000000) })).toThrow(/cells/);
  expect(() => parseWorldJson({ ...json, world: { ...json.world, width: 2 ** 29 } })).toThrow();
});

it.each([
  [NaN, 0, 0, 0],
  [0, -1, 0, 0],
  [0, 0, -1, 0],
  [0, 0, 0, 1],
])('不正なタプル %j,%j,%j,%j の復元失敗で元盤面を変更しない', (...cell) => {
  const world = createWorldEngine(size);
  world.setCell(1, 1, 1, 2);
  const json = serializeWorldToJson(world);
  expect(() => deserializeWorldFromJson({ ...json, cells: [...json.cells, cell] })).toThrow();
  expect(serializeWorldToJson(world)).toEqual(json);
});

it('RLE: 空行、暗黙の死亡、連続改行、逆順ルールと B0', () => {
  expect(parseRle('#C a\n#C b\n\nx=5,y=4,rule=S23/B03\no$$$\n\nbo\n!')).toMatchObject({
    cells: [
      [0, 0],
      [1, 3],
    ],
    rule: DEFAULT_RULE,
    strippedB0: true,
  });
  expect(() => parseRle('x=5,y=4\n123')).toThrow();
});
it.each(['x=9007199254740993,y=1\n!', 'x=1,y=1\n9007199254740993b!'])(
  'RLE の整数精度超過を拒否する %s',
  (input) => {
    expect(() => parseRle(input)).toThrow();
  },
);
