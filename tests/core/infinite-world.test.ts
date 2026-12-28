import { describe, expect, it } from 'vitest';
import {
  BORDER_BITS,
  type ChunkView,
  cellHash,
  createWorldEngine,
  DEFAULT_RULE,
  deserializeWorldFromJson,
  FiniteWorldEngine,
  INT32_MAX,
  INT32_MIN,
  InfiniteWorldEngine,
  parseRule,
  serializeWorldToJson,
  toChunkCoordinate,
  toLocalIndex,
  type WorldEngine,
  type WorldOptions,
} from '../../src/core';

type Cell = [x: number, y: number, color: number, rule: number];

const COLOR = 0x336699;

function cellsOf(engine: WorldEngine, dx = 0, dy = 0): Cell[] {
  const cells: Cell[] = [];
  engine.forEachAliveCell((x, y, color, rule) => cells.push([x + dx, y + dy, color, rule]));
  return cells.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}

function place(
  engine: WorldEngine,
  coords: readonly (readonly [number, number])[],
  dx = 0,
  dy = 0,
) {
  for (const [x, y] of coords) engine.setCell(x + dx, y + dy, COLOR, DEFAULT_RULE);
}

function visibleChunks(engine: WorldEngine, ...rect: [number, number, number, number]) {
  const chunks: Pick<ChunkView, 'cx' | 'cy' | 'version'>[] = [];
  engine.forEachVisibleChunk(...rect, ({ cx, cy, version }) => chunks.push({ cx, cy, version }));
  return chunks.sort((a, b) => a.cy - b.cy || a.cx - b.cx);
}

const keysOf = (chunks: { cx: number; cy: number }[]) => chunks.map(({ cx, cy }) => [cx, cy]);
const EVERYWHERE = [-Infinity, -Infinity, Infinity, Infinity] as const;

const GLIDER = [
  [1, 0],
  [2, 1],
  [0, 2],
  [1, 2],
  [2, 2],
] as const;
const BLOCK = [
  [0, 0],
  [1, 0],
  [0, 1],
  [1, 1],
] as const;

describe('チャンク座標', () => {
  it.each([
    [0, 0, 0],
    [31, 0, 31],
    [32, 1, 0],
    [-1, -1, 31],
    [-32, -1, 0],
    [-33, -2, 31],
    [INT32_MIN, -67108864, 0],
    [INT32_MAX, 67108863, 31],
  ])('%i は床除算でチャンク %i・ローカル %i になる', (value, chunk, local) => {
    expect(toChunkCoordinate(value)).toBe(chunk);
    expect(toLocalIndex(value, 0)).toBe(local);
    expect(toLocalIndex(0, value)).toBe(local * 32);
  });

  it('BORDER_BITS は辺で 1 方向、隅で 3 方向、内側で 0', () => {
    const count = (x: number, y: number) =>
      (BORDER_BITS[toLocalIndex(x, y)] as number).toString(2).replaceAll('0', '').length;
    expect([count(0, 0), count(31, 0), count(0, 31), count(31, 31)]).toEqual([3, 3, 3, 3]);
    expect([count(5, 0), count(5, 31), count(0, 5), count(31, 5)]).toEqual([1, 1, 1, 1]);
    expect([count(1, 1), count(30, 30)]).toEqual([0, 0]);
  });
});

describe('InfiniteWorldEngine: 編集', () => {
  it('ファクトリで生成し、トポロジの変更と不正な引数を拒否する', () => {
    const engine = createWorldEngine({ topology: 'infinite' }, 7);
    expect(engine).toBeInstanceOf(InfiniteWorldEngine);
    expect(engine.stepCount).toBe(7);
    const before = engine.getOptions();
    expect(() => engine.setOptions({ topology: 'finite' })).toThrow();
    expect(() => engine.setOptions({ birthMode: 'xor' as 'or' })).toThrow();
    expect(engine.getOptions()).toBe(before);
    engine.setOptions({ birthMode: 'and' });
    expect(engine.getOptions().birthMode).toBe('and');
    expect(() => new InfiniteWorldEngine({ topology: 'finite' })).toThrow();
    expect(() => new InfiniteWorldEngine({}, -1)).toThrow(RangeError);
    expect(() => engine.step(-1)).toThrow(RangeError);
    expect(() => engine.step(0.5)).toThrow(RangeError);
  });

  it('負座標と int32 の両端を読み書きし、値を正規化する', () => {
    const engine = new InfiniteWorldEngine();
    const corners = [
      [-1, -1],
      [INT32_MIN, INT32_MIN],
      [INT32_MAX, INT32_MAX],
      [INT32_MIN, INT32_MAX],
    ] as const;
    for (const [x, y] of corners) engine.setCell(x, y, 0xff123456, 0xffffffff);
    for (const [x, y] of corners) {
      expect(engine.getCell(x, y)).toEqual({ alive: true, color: 0x123456, rule: 0x3fffe });
    }
    expect([engine.population, engine.chunkCount]).toEqual([4, 4]);
    for (const [x, y] of corners) engine.deleteCell(x, y);
    expect([engine.population, engine.chunkCount]).toEqual([0, 0]);
  });

  it('範囲外・非整数の座標は折り返さずに無視する', () => {
    const engine = new InfiniteWorldEngine();
    engine.setCell(INT32_MIN, 0, COLOR, DEFAULT_RULE);
    for (const x of [INT32_MAX + 1, INT32_MIN - 1, 2 ** 32, 0.5, Number.NaN, Infinity]) {
      engine.setCell(x, 0, COLOR, DEFAULT_RULE);
      engine.deleteCell(x, 0);
      expect(engine.getCell(x, 0).alive).toBe(false);
    }
    expect(engine.population).toBe(1);
  });

  it('version は内容が変わったときだけ増え、チャンクを作り直しても重複しない', () => {
    const engine = new InfiniteWorldEngine();
    const version = () => visibleChunks(engine, 0, 0, 0, 0)[0]?.version ?? -1;
    const seen = [];
    engine.setCell(0, 0, COLOR, DEFAULT_RULE);
    seen.push(version());
    engine.setCell(0, 0, COLOR, DEFAULT_RULE);
    expect(version()).toBe(seen[0]);
    engine.setCell(0, 0, COLOR + 1, DEFAULT_RULE);
    seen.push(version());
    engine.deleteCell(0, 0);
    engine.setCell(0, 0, COLOR, DEFAULT_RULE);
    seen.push(version());
    engine.clear();
    engine.setCell(0, 0, COLOR, DEFAULT_RULE);
    seen.push(version());
    expect(new Set(seen).size).toBe(4);
  });

  it('外周のセルを消したあとは隣のチャンクへ影響せず、再利用したチャンクに古いセルが残らない', () => {
    const engine = new InfiniteWorldEngine();
    place(engine, [
      [30, 5],
      [31, 5],
      [31, 6],
      [31, 7],
    ]);
    engine.deleteCell(31, 5);
    engine.deleteCell(31, 6);
    engine.deleteCell(31, 7);
    engine.step();
    expect([engine.population, engine.chunkCount]).toEqual([0, 0]);
    engine.setCell(100, 100, COLOR, DEFAULT_RULE);
    expect(cellsOf(engine)).toEqual([[100, 100, COLOR, DEFAULT_RULE]]);
  });
});

describe('InfiniteWorldEngine: 列挙', () => {
  it('forEachVisibleChunk は交差する非空チャンクだけを渡す', () => {
    const engine = new InfiniteWorldEngine();
    place(engine, [
      [-1, -1],
      [0, 0],
      [40, 0],
      [0, 100],
    ]);
    expect(keysOf(visibleChunks(engine, 0, 0, 31, 31))).toEqual([[0, 0]]);
    expect(keysOf(visibleChunks(engine, -1, -1, 32, 0))).toEqual([
      [-1, -1],
      [0, 0],
      [1, 0],
    ]);
    expect(keysOf(visibleChunks(engine, 31.5, 0.5, 31.9, 0.9))).toEqual([[0, 0]]);
    // 範囲が極端に広くても既存チャンク数だけの走査で終わる
    const all = [
      [-1, -1],
      [0, 0],
      [1, 0],
      [0, 3],
    ];
    expect(keysOf(visibleChunks(engine, ...EVERYWHERE))).toEqual(all);
    expect(keysOf(visibleChunks(engine, INT32_MIN, INT32_MIN, INT32_MAX, INT32_MAX))).toEqual(all);
    expect(visibleChunks(engine, 64, 0, 90, 31)).toEqual([]);
    expect(visibleChunks(engine, 63, 63, 0, 0)).toEqual([]);
    expect(visibleChunks(engine, Number.NaN, 0, 10, 10)).toEqual([]);
  });

  it('forEachAliveCell は配置順によらず (cy, cx, ly, lx) 昇順', () => {
    const coords = [
      [-1, -1],
      [-40, 0],
      [31, 0],
      [3, 1],
      [32, 0],
      [0, 32],
    ] as const;
    const list = (order: readonly (readonly [number, number])[]) => {
      const engine = new InfiniteWorldEngine();
      place(engine, order);
      const result: number[][] = [];
      engine.forEachAliveCell((x, y) => result.push([x, y]));
      return result;
    };
    expect(list(coords)).toEqual(coords);
    expect(list([...coords].reverse())).toEqual(coords);
  });
});

describe('InfiniteWorldEngine: ステップ', () => {
  it('グライダーが負方向へチャンクを渡り、通過したチャンクは解放される', () => {
    const engine = new InfiniteWorldEngine();
    // 180° 回転したグライダーは左上へ進む
    place(
      engine,
      GLIDER.map(([x, y]) => [2 - x, 2 - y] as const),
    );
    const initial = cellsOf(engine);
    engine.step(400);
    expect(cellsOf(engine, 100, 100)).toEqual(initial);
    expect(engine.population).toBe(5);
    expect(engine.chunkCount).toBeLessThanOrEqual(4);
  });

  it('静止したチャンクは version を保ち、動いたチャンクだけを更新する', () => {
    const engine = new InfiniteWorldEngine();
    place(engine, BLOCK, 31, 31);
    place(engine, GLIDER, 200, 200);
    const still = visibleChunks(engine, 0, 0, 63, 63);
    expect(still).toHaveLength(4);
    const moving = visibleChunks(engine, 200, 200, 200, 200);
    engine.step(3);
    expect(visibleChunks(engine, 0, 0, 63, 63)).toEqual(still);
    expect(visibleChunks(engine, 200, 200, 200, 200)).not.toEqual(moving);
  });

  it('全滅するとチャンクを残さず、clear でステップ数も戻る', () => {
    const engine = new InfiniteWorldEngine();
    engine.setCell(-1, -1, COLOR, DEFAULT_RULE);
    engine.step();
    expect([engine.population, engine.chunkCount, engine.stepCount]).toEqual([0, 0, 1]);
    place(engine, GLIDER);
    engine.clear();
    expect([engine.population, engine.chunkCount, engine.stepCount]).toEqual([0, 0, 0]);
    engine.step();
    expect(engine.population).toBe(0);
  });

  it.each([
    ['左上', INT32_MIN, 1],
    ['右下', INT32_MAX, -1],
  ] as const)('int32 の%s端は壁として扱い、反対側へ回り込まない', (_, corner, inward) => {
    const infinite = new InfiniteWorldEngine();
    const finite = new FiniteWorldEngine({ width: 48, height: 48, boundary: 'fixed' });
    const rule = parseRule('B1/S012345678');
    // 有限ワールドの対応する隅に置き、広がりを比べる
    const local = inward === 1 ? 0 : 47;
    infinite.setCell(corner, corner, COLOR, rule);
    finite.setCell(local, local, COLOR, rule);
    infinite.step(20);
    finite.step(20);
    const shift = corner - local;
    expect(cellsOf(infinite, -shift, -shift)).toEqual(cellsOf(finite));
    expect(infinite.getCell(corner === INT32_MIN ? INT32_MAX : INT32_MIN, corner).alive).toBe(
      false,
    );
  });
});

describe('有限（fixed）ワールドとの一致', () => {
  const variants: Partial<WorldOptions>[] = [
    {},
    { ruleBlendMode: 'random', colorBlendMode: 'random', worldSeed: 99 },
    { ruleBlendMode: 'or', colorBlendMode: 'srgb', survivalMode: 'majority' },
    { ruleBlendMode: 'and', birthMode: 'majority' },
    { birthMode: 'and', survivalMode: 'and' },
    { inheritColor: false, inheritRule: false },
  ];

  it.each(variants)('複数種族がチャンク境界を跨いでも全セルが一致する %j', (variant) => {
    // ハッシュはワールド座標に依存するため、平行移動せず同じ座標で比較する
    const size = 200;
    const steps = 50;
    const finite = createWorldEngine({ width: size, height: size, boundary: 'fixed', ...variant });
    const infinite = createWorldEngine({ topology: 'infinite', ...variant });
    const rules = ['B3/S23', 'B36/S23', 'B3678/S34678', 'B2/S'].map(parseRule);
    let state = 2024;
    const random = () => {
      state = (Math.imul(state, 1103515245) + 12345) >>> 0;
      return state >>> 8;
    };
    // 50 ステップで端に届かない中央に、チャンク境界（64, 96, 128）を含めて配置する
    for (let y = 60; y < 132; y++) {
      for (let x = 60; x < 132; x++) {
        if (random() % 100 >= 30) continue;
        const color = random() & 0xffffff;
        const rule = rules[random() % rules.length] as number;
        finite.setCell(x, y, color, rule);
        infinite.setCell(x, y, color, rule);
      }
    }
    for (let i = 0; i < steps; i += 10) {
      finite.step(10);
      infinite.step(10);
      expect(cellsOf(infinite)).toEqual(cellsOf(finite));
      expect(infinite.population).toBe(finite.population);
    }
  });

  it('原点を跨ぐ負座標でも、平行移動した有限ワールドと一致する', () => {
    // 座標依存のハッシュを使わないブレンド方式なら、平行移動しても結果は変わらない
    const blend = { ruleBlendMode: 'or', colorBlendMode: 'oklab' } as const;
    const finite = createWorldEngine({ width: 160, height: 160, boundary: 'fixed', ...blend });
    const infinite = createWorldEngine({ topology: 'infinite', ...blend });
    const rules = ['B3/S23', 'B36/S23', 'B38/S238'].map(parseRule);
    for (let y = -20; y < 20; y++) {
      for (let x = -20; x < 20; x++) {
        const h = cellHash(3, 0, x, y, 0);
        if (h % 100 >= 35) continue;
        const rule = rules[(h >>> 8) % 3] as number;
        infinite.setCell(x, y, h >>> 8, rule);
        finite.setCell(x + 80, y + 80, h >>> 8, rule);
      }
    }
    infinite.step(50);
    finite.step(50);
    expect(finite.population).toBeGreaterThan(50);
    expect(cellsOf(infinite, 80, 80)).toEqual(cellsOf(finite));
  });
});

describe('JSON 往復', () => {
  it('負座標・世代数・設定を保ち、復元後の進行も一致する', () => {
    const engine = createWorldEngine(
      { topology: 'infinite', colorBlendMode: 'random', ruleBlendMode: 'random', worldSeed: 5 },
      12,
    );
    place(engine, GLIDER, -2, -2);
    engine.setCell(-3, 0, 0xff0000, parseRule('B36/S23'));
    engine.setCell(INT32_MIN, INT32_MAX, 0x00ff00, parseRule('B/S0'));
    const json = serializeWorldToJson(engine, { name: 'inf' });
    expect(json.world).toEqual({ topology: 'infinite', step: 12 });
    const restored = deserializeWorldFromJson(JSON.stringify(json));
    expect(restored.meta).toEqual({ name: 'inf' });
    expect(restored.engine.topology).toBe('infinite');
    expect(serializeWorldToJson(restored.engine, { name: 'inf' })).toEqual(json);
    engine.step(20);
    restored.engine.step(20);
    expect(cellsOf(restored.engine)).toEqual(cellsOf(engine));
  });
});
