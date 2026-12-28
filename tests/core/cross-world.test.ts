import { describe, expect, it } from 'vitest';
import {
  BORDER_BITS,
  ChunkPool,
  DEFAULT_RULE,
  deserializeWorldFromJson,
  FiniteWorldEngine,
  INT32_MAX,
  INT32_MIN,
  InfiniteWorldEngine,
  OPTION_VALUES,
  parseRule,
  serializeWorldToJson,
  type WorldEngine,
  type WorldOptions,
} from '../../src/core';

type Cell = [x: number, y: number, color: number, rule: number];

function cells(world: WorldEngine, dx = 0, dy = 0) {
  const result: Cell[] = [];
  world.forEachAliveCell((x, y, color, rule) => result.push([x + dx, y + dy, color, rule]));
  return result.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}

function compare(finite: WorldEngine, infinite: WorldEngine, step: number, dx = 0, dy = 0) {
  const expected = cells(finite);
  expect([finite.stepCount, infinite.stepCount, finite.population, infinite.population]).toEqual([
    step,
    step,
    expected.length,
    expected.length,
  ]);
  expect(cells(infinite, dx, dy), `step ${step}`).toEqual(expected);
  return expected;
}

const variants: Partial<WorldOptions>[] = [];
for (const birthMode of OPTION_VALUES.birthMode)
  for (const survivalMode of OPTION_VALUES.survivalMode)
    for (const ruleBlendMode of OPTION_VALUES.ruleBlendMode)
      for (const colorBlendMode of OPTION_VALUES.colorBlendMode)
        for (const inheritColor of [false, true])
          for (const inheritRule of [false, true])
            variants.push({
              birthMode,
              survivalMode,
              ruleBlendMode,
              colorBlendMode,
              inheritColor,
              inheritRule,
            });

const highLife = parseRule('B36/S23');
const other = parseRule('B38/S238');
const mixed: Cell[] = [
  // 縦横のチャンク境界を交互にまたぐ 3 色のブリンカー。
  [30, 31, 0xff0000, DEFAULT_RULE],
  [31, 31, 0x00ff00, highLife],
  [32, 31, 0x0000ff, other],
  // 誕生・生存の許可が分かれる集団と、境界を横切るグライダー。
  [31, 20, 0x888800, 0],
  [32, 20, 0x00ccff, highLife],
  [33, 20, 0xff0044, DEFAULT_RULE],
  [21, 30, 0xffaa00, highLife],
  [22, 31, 0xffccff, other],
  [20, 32, 0xff00ff, DEFAULT_RULE],
  [21, 32, 0x00ff00, highLife],
  [22, 32, 0x0000ff, other],
];

describe('fixed と無限の全属性・全世代照合', () => {
  it.each(variants)('50 世代 %j', (variant) => {
    const options = {
      ...variant,
      worldSeed: 0xfedcba98,
      defaultColor: 0x247ace,
      defaultRule: highLife,
    };
    const finite = new FiniteWorldEngine({ ...options, boundary: 'fixed', width: 64, height: 64 });
    const infinite = new InfiniteWorldEngine(options);
    for (const cell of mixed) finite.setCell(...cell);
    for (const cell of [...mixed].reverse()) infinite.setCell(...cell);
    for (let t = 1; t <= 50; t++) {
      finite.step();
      infinite.step();
      const alive = compare(finite, infinite, t);
      expect(alive.length).toBeGreaterThan(0);
      expect(alive.every(([x, y]) => x > 0 && y > 0 && x < 63 && y < 63)).toBe(true);
    }
  });

  it('静止中の判定を途中で変更すると次世代から誕生を再評価し version が変わる', () => {
    const options = { birthMode: 'and', survivalMode: 'or' } as const;
    const finite = new FiniteWorldEngine({ ...options, boundary: 'fixed', width: 64, height: 64 });
    const infinite = new InfiniteWorldEngine(options);
    const version = () => {
      let result = -1;
      infinite.forEachVisibleChunk(31, 31, 31, 31, (chunk) => {
        result = chunk.version;
      });
      return result;
    };
    for (const world of [finite, infinite]) {
      world.setCell(31, 31, 1, parseRule('B2/S1'));
      world.setCell(32, 31, 2, 0);
    }
    const original = version();
    for (let t = 1; t <= 50; t++) {
      for (const world of [finite, infinite]) {
        if (t === 11)
          world.setOptions({ birthMode: 'or', inheritRule: false, defaultRule: DEFAULT_RULE });
        if (t === 13) world.setOptions({ survivalMode: 'majority', colorBlendMode: 'random' });
        world.step();
      }
      compare(finite, infinite, t);
      if (t <= 10) expect(version()).toBe(original);
      if (t === 11) {
        expect(version()).toBeGreaterThan(original);
        expect(infinite.getCell(31, 32)).toEqual({ alive: true, color: 1, rule: DEFAULT_RULE });
      }
    }
  });

  it('負の境界 -33/-32 と -1/0 を横断する（座標ハッシュを使わない設定）', () => {
    const options = { ruleBlendMode: 'or', colorBlendMode: 'oklab' } as const;
    const finite = new FiniteWorldEngine({
      ...options,
      boundary: 'fixed',
      width: 160,
      height: 160,
    });
    const infinite = new InfiniteWorldEngine(options);
    for (const offset of [32, 64]) {
      for (const [x, y, color, rule] of mixed) {
        infinite.setCell(x - offset, y - offset, color, rule);
        finite.setCell(96 + x - offset, 96 + y - offset, color, rule);
      }
    }
    for (let t = 1; t <= 50; t++) {
      finite.step();
      infinite.step();
      compare(finite, infinite, t, 96, 96);
    }
  });
});

describe('疎チャンクと座標の端', () => {
  it.each([
    [0, 0, 0b00001011],
    [31, 0, 0b00010110],
    [0, 31, 0b01101000],
    [31, 31, 0b11010000],
    [10, 0, 2],
    [0, 10, 8],
    [31, 10, 16],
    [10, 31, 64],
  ])('端 (%i,%i) の 1 セルから隣接する全方向へ誕生する', (x, y, bits) => {
    expect(BORDER_BITS[y * 32 + x]).toBe(bits);
    const world = new InfiniteWorldEngine();
    const rule = parseRule('B1/S');
    world.setCell(x, y, 0x123456, rule);
    world.step();
    expect(world.population).toBe(8);
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++)
        if (dx || dy)
          expect(world.getCell(x + dx, y + dy)).toEqual({ alive: true, color: 0x123456, rule });
  });

  it('int32 四隅の異種族が反対端に干渉せず、巨大矩形の列挙と JSON 復元も一致する', () => {
    const options = { ruleBlendMode: 'or', colorBlendMode: 'srgb' } as const;
    const infinite = new InfiniteWorldEngine(options);
    const finite = new FiniteWorldEngine({ ...options, boundary: 'fixed', width: 64, height: 64 });
    const project = (v: number) => (v < 0 ? v - INT32_MIN : v - INT32_MAX + 63);
    for (const x of [INT32_MIN, INT32_MAX]) {
      for (const y of [INT32_MIN, INT32_MAX]) {
        const dx = x < 0 ? 1 : -1;
        const dy = y < 0 ? 1 : -1;
        const seed: Cell[] = [
          [x + dx, y, 0xff0000, DEFAULT_RULE],
          [x, y + dy, 0xff00, highLife],
          [x + dx, y + dy, 0xff, other],
        ];
        for (const cell of seed) infinite.setCell(...cell);
      }
    }
    infinite.forEachAliveCell((x, y, c, r) => finite.setCell(project(x), project(y), c, r));
    finite.step();
    infinite.step();
    const visible: number[][] = [];
    infinite.forEachVisibleChunk(-1e100, -1e100, 1e100, 1e100, ({ cx, cy }) =>
      visible.push([cx, cy]),
    );
    expect(visible.sort()).toEqual([
      [-67108864, -67108864],
      [-67108864, 67108863],
      [67108863, -67108864],
      [67108863, 67108863],
    ]);
    const json = serializeWorldToJson(infinite);
    const { engine } = deserializeWorldFromJson(JSON.stringify(json));
    expect(serializeWorldToJson(engine)).toEqual(json);
    expect(engine.population).toBe(16);
    expect(cells(engine).map(([x, y, c, r]) => [project(x), project(y), c, r])).toEqual(
      cells(finite),
    );
  });

  it.each(['finite', 'infinite'] as const)(
    '%s は同一チャンク内でも逆転した矩形を空とする',
    (topology) => {
      const world = topology === 'finite' ? new FiniteWorldEngine() : new InfiniteWorldEngine();
      world.setCell(1, 1, 1, DEFAULT_RULE);
      const hits: number[] = [];
      world.forEachVisibleChunk(2, 0, 1, 3, (c) => hits.push(c.cx));
      world.forEachVisibleChunk(0, 2, 3, 1, (c) => hits.push(c.cy));
      expect(hits).toEqual([]);
    },
  );

  it('プールへ返却したチャンクの全バッファと管理値を初期化する', () => {
    const pool = new ChunkPool();
    const chunk = pool.acquire(-1, 1);
    chunk.alive.fill(1);
    chunk.color.fill(0xffffff);
    chunk.rule.fill(DEFAULT_RULE);
    chunk.aliveCount = 1024;
    chunk.borderMask = 255;
    chunk.version = 123;
    pool.release(chunk);
    const next = pool.acquire(4, -2);
    expect(next).toBe(chunk);
    expect(next).toMatchObject({
      originX: 128,
      originY: -64,
      aliveCount: 0,
      borderMask: 0,
      version: 0,
    });
    for (const buffer of [next.alive, next.color, next.rule])
      expect(buffer.some(Boolean)).toBe(false);
  });

  it('同じ座標で全滅・再生成を繰り返しても空行と過去世代のデータを残さない', () => {
    const world = new InfiniteWorldEngine();
    let version = 0;
    for (let t = 0; t < 32; t++) {
      const y = 32 * (t % 4);
      world.setCell(-1, y, t, DEFAULT_RULE);
      world.forEachVisibleChunk(-1, y, -1, y, (c) => {
        expect(c.version).toBeGreaterThan(version);
        version = c.version;
      });
      expect(cells(world)).toEqual([[-1, y, t, DEFAULT_RULE]]);
      if (t % 2) world.deleteCell(-1, y);
      else world.step();
      expect([world.population, world.chunkCount]).toEqual([0, 0]);
      expect(world).toHaveProperty('rows.size', 0);
    }
  });
});
