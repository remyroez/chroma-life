import { describe, expect, it } from 'vitest';
import {
  aggregate,
  allowsBirth,
  allowsSurvival,
  type ChunkView,
  createWorldEngine,
  DEFAULT_RULE,
  FiniteWorldEngine,
  parseRule,
  resolveBirthAttributes,
  type WorldEngine,
  type WorldOptions,
} from '../../src/core';

type Cell = [x: number, y: number, color: number, rule: number];

function cellsOf(engine: WorldEngine): Cell[] {
  const cells: Cell[] = [];
  engine.forEachAliveCell((...cell) => cells.push(cell));
  return cells;
}

function coordsOf(engine: WorldEngine): string[] {
  return cellsOf(engine).map(([x, y]) => `${x},${y}`);
}

function place(engine: WorldEngine, coords: number[][], color = 0xff0000, rule = DEFAULT_RULE) {
  for (const [x, y] of coords) engine.setCell(x as number, y as number, color, rule);
}

const GLIDER = [
  [1, 0],
  [2, 1],
  [0, 2],
  [1, 2],
  [2, 2],
];

function versionOf(engine: WorldEngine): number {
  let version = -1;
  engine.forEachVisibleChunk(0, 0, 0, 0, (chunk) => {
    version = chunk.version;
  });
  return version;
}

describe('生成とオプション', () => {
  it('最小サイズ 8x8 と整数を検証する', () => {
    expect(new FiniteWorldEngine({ width: 8, height: 8 }).getOptions().width).toBe(8);
    expect(() => new FiniteWorldEngine({ width: 7 })).toThrow(RangeError);
    expect(() => new FiniteWorldEngine({ height: 8.5 })).toThrow(RangeError);
  });

  it('ファクトリは有限ワールドを生成し、有限エンジンは infinite を拒否する', () => {
    expect(createWorldEngine()).toBeInstanceOf(FiniteWorldEngine);
    expect(() => new FiniteWorldEngine({ topology: 'infinite' })).toThrow();
  });

  it('setOptions は値を正規化し、不正な変更では状態を変えない', () => {
    const engine = createWorldEngine();
    engine.setOptions({ defaultRule: 0xffffffff, boundary: 'fixed', birthMode: undefined });
    expect(engine.getOptions()).toMatchObject({
      defaultRule: 0x3fffe,
      boundary: 'fixed',
      birthMode: 'or',
    });
    const before = engine.getOptions();
    expect(() => engine.setOptions({ boundary: 'torus', width: 64 })).toThrow();
    expect(() => engine.setOptions({ topology: 'infinite' })).toThrow();
    expect(() => engine.setOptions({ birthMode: 'xor' as 'or' })).toThrow();
    expect(engine.getOptions()).toBe(before);
    expect(() => engine.setOptions(before)).not.toThrow();
  });
});

describe('セル編集', () => {
  it('population と version を変更時だけ更新する', () => {
    const engine = createWorldEngine();
    engine.setCell(3, 4, 0xff123456, DEFAULT_RULE | 1);
    expect(engine.getCell(3, 4)).toEqual({ alive: true, color: 0x123456, rule: DEFAULT_RULE });
    const v1 = versionOf(engine);
    engine.setCell(3, 4, 0x123456, DEFAULT_RULE);
    expect(versionOf(engine)).toBe(v1);
    engine.setCell(3, 4, 0x000001, DEFAULT_RULE);
    expect(versionOf(engine)).toBeGreaterThan(v1);
    expect(engine.population).toBe(1);
    engine.deleteCell(3, 4);
    engine.deleteCell(3, 4);
    expect(engine.population).toBe(0);
    expect(engine.getCell(3, 4)).toEqual({ alive: false, color: 0, rule: 0 });
  });

  it.each(['torus', 'fixed'] as const)('%s: 範囲外・非整数の座標を無視する', (boundary) => {
    const engine = createWorldEngine({ width: 8, height: 8, boundary });
    engine.setCell(0, 0, 1, DEFAULT_RULE);
    for (const [x, y] of [
      [-1, 0],
      [8, 0],
      [0, 8],
      [0.5, 0],
      [Number.NaN, 0],
    ] as const) {
      engine.setCell(x, y, 1, DEFAULT_RULE);
      engine.deleteCell(x, y);
      expect(engine.getCell(x, y).alive).toBe(false);
    }
    expect(engine.population).toBe(1);
  });

  it('clear は全消去してステップ数を戻す', () => {
    const engine = createWorldEngine();
    place(engine, GLIDER);
    engine.step(3);
    engine.clear();
    expect([engine.stepCount, engine.population, cellsOf(engine).length]).toEqual([0, 0, 0]);
  });
});

describe('列挙', () => {
  it('forEachAliveCell は (y, x) 昇順', () => {
    const engine = createWorldEngine();
    place(engine, [
      [5, 2],
      [1, 2],
      [9, 0],
    ]);
    expect(coordsOf(engine)).toEqual(['9,0', '1,2', '5,2']);
  });

  it('forEachVisibleChunk は非空かつ交差するときだけ 1 回渡す', () => {
    const engine = createWorldEngine({ width: 16, height: 8 });
    const visit = (...rect: [number, number, number, number]) => {
      const chunks: ChunkView[] = [];
      engine.forEachVisibleChunk(...rect, (chunk) => chunks.push(chunk));
      return chunks;
    };
    expect(visit(0, 0, 15, 7)).toHaveLength(0);
    engine.setCell(2, 1, 0xabcdef, DEFAULT_RULE);
    const [chunk] = visit(-100, -100, 100, 100);
    expect(chunk).toMatchObject({ cx: 0, cy: 0, originX: 0, originY: 0, width: 16, height: 8 });
    expect(chunk?.alive[18]).toBe(1);
    expect(chunk?.color[18]).toBe(0xabcdef);
    expect(visit(15, 7, 20, 20)).toHaveLength(1);
    expect(visit(16, 0, 20, 7)).toHaveLength(0);
    expect(visit(-5, 0, -1, 7)).toHaveLength(0);
  });
});

describe('ステップ', () => {
  it('step(count) を検証し、stepCount を進める', () => {
    const engine = createWorldEngine();
    engine.step();
    engine.step(4);
    engine.step(0);
    expect(engine.stepCount).toBe(5);
    expect(() => engine.step(-1)).toThrow(RangeError);
    expect(() => engine.step(1.5)).toThrow(RangeError);
  });

  it('torus: グライダーが端を跨いで一周し、元の位置に戻る', () => {
    const engine = createWorldEngine({ width: 8, height: 8, boundary: 'torus' });
    place(engine, GLIDER);
    const initial = cellsOf(engine);
    engine.step(16);
    expect(cellsOf(engine)).not.toEqual(initial);
    engine.step(16);
    expect(cellsOf(engine)).toEqual(initial);
  });

  it('fixed: グライダーが隅でブロックになって止まる', () => {
    const engine = createWorldEngine({ width: 8, height: 8, boundary: 'fixed' });
    place(engine, GLIDER);
    engine.step(40);
    expect(coordsOf(engine)).toEqual(['6,6', '7,6', '6,7', '7,7']);
  });

  it.each(['or', 'and', 'majority'] as const)('孤立セルは S0 だけで決まる（%s）', (mode) => {
    const engine = createWorldEngine({ survivalMode: mode });
    engine.setCell(10, 10, 0x111111, parseRule('B/S0'));
    engine.setCell(20, 20, 0x222222, parseRule('B/S12345678'));
    engine.step();
    expect(cellsOf(engine)).toEqual([[10, 10, 0x111111, parseRule('B/S0')]]);
  });

  it('誕生判定：2/4 の許可は or のみ成立し、親は許可したセルに限る', () => {
    for (const [mode, born] of [
      ['or', true],
      ['majority', false],
      ['and', false],
    ] as const) {
      const engine = createWorldEngine({ birthMode: mode, colorBlendMode: 'srgb' });
      engine.setCell(9, 9, 0x000010, parseRule('B4/S'));
      engine.setCell(11, 9, 0xff0000, parseRule('B/S'));
      engine.setCell(9, 11, 0xff0000, parseRule('B/S'));
      engine.setCell(11, 11, 0x000020, parseRule('B4/S'));
      engine.step();
      expect(engine.getCell(10, 10)).toEqual(
        born
          ? { alive: true, color: 0x000018, rule: parseRule('B4/S') }
          : { alive: false, color: 0, rule: 0 },
      );
    }
  });

  it('生存判定は自分自身を含み（1/2 は majority 不成立）、属性を維持する', () => {
    for (const [mode, alive] of [
      ['or', true],
      ['majority', false],
      ['and', false],
    ] as const) {
      const engine = createWorldEngine({ survivalMode: mode });
      engine.setCell(10, 10, 0x123456, parseRule('B/S'));
      engine.setCell(11, 10, 0x654321, parseRule('B/S1'));
      engine.step();
      expect(engine.getCell(10, 10).alive).toBe(alive);
      if (alive) {
        expect(engine.getCell(10, 10)).toEqual({ alive: true, color: 0x123456, rule: 0 });
      }
    }
  });
});

/** 仕様 3.3 / 3.4 を getCell だけで素朴に書き下した参照実装 */
function referenceStep(engine: WorldEngine): Cell[] {
  const o = engine.getOptions();
  const result: Cell[] = [];
  for (let y = 0; y < o.height; y++) {
    for (let x = 0; x < o.width; x++) {
      const neighbors = [];
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const cell =
            o.boundary === 'torus'
              ? engine.getCell((x + dx + o.width) % o.width, (y + dy + o.height) % o.height)
              : engine.getCell(x + dx, y + dy);
          if (cell.alive) neighbors.push(cell);
        }
      }
      const n = neighbors.length;
      const self = engine.getCell(x, y);
      if (self.alive) {
        const allow = [self, ...neighbors].filter((c) => allowsSurvival(c.rule, n)).length;
        if (aggregate(o.survivalMode, allow, n + 1)) result.push([x, y, self.color, self.rule]);
      } else if (n > 0) {
        const parents = neighbors.filter((c) => allowsBirth(c.rule, n));
        if (aggregate(o.birthMode, parents.length, n)) {
          const { color, rule } = resolveBirthAttributes(
            parents.map((p) => p.color),
            parents.map((p) => p.rule),
            parents.length,
            o,
            engine.stepCount,
            x,
            y,
          );
          result.push([x, y, color, rule]);
        }
      }
    }
  }
  return result;
}

function seededSoup(options: Partial<WorldOptions>): WorldEngine {
  const engine = createWorldEngine({ width: 17, height: 11, ...options });
  const rules = ['B3/S23', 'B36/S23', 'B2/S', 'B3678/S34678', 'B1/S012'].map(parseRule);
  let state = 12345;
  const random = () => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return state >>> 8;
  };
  for (let y = 0; y < 11; y++) {
    for (let x = 0; x < 17; x++) {
      if (random() % 100 < 40) {
        engine.setCell(x, y, random() & 0xffffff, rules[random() % rules.length] as number);
      }
    }
  }
  return engine;
}

describe('混在ワールド', () => {
  const variants: Partial<WorldOptions>[] = [
    {},
    { ruleBlendMode: 'random', colorBlendMode: 'random' },
    { ruleBlendMode: 'or', colorBlendMode: 'srgb', survivalMode: 'majority' },
    { ruleBlendMode: 'and', birthMode: 'majority' },
    { birthMode: 'and', survivalMode: 'and' },
    { inheritColor: false, inheritRule: false },
  ];
  for (const boundary of ['torus', 'fixed'] as const) {
    it.each(variants)(`${boundary}: 参照実装と一致する %j`, (variant) => {
      const engine = seededSoup({ boundary, ...variant });
      for (let i = 0; i < 12; i++) {
        const expected = referenceStep(engine);
        engine.step();
        expect(cellsOf(engine)).toEqual(expected);
        expect(engine.population).toBe(expected.length);
      }
    });
  }

  it('同一シードは完全再現し、異なるシードでは結果が変わる', () => {
    const run = (worldSeed: number) => {
      const engine = seededSoup({ worldSeed });
      engine.step(10);
      return cellsOf(engine);
    };
    expect(run(1)).toEqual(run(1));
    expect(run(1)).not.toEqual(run(2));
  });
});
