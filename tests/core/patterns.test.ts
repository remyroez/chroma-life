import { describe, expect, it } from 'vitest';
import {
  applyScenario,
  type CellOffset,
  createWorldEngine,
  DEFAULT_RULE,
  DEMO_SCENARIOS,
  findPatternStamp,
  PATTERN_STAMPS,
  parseRule,
  rotateCells90,
  type WorldEngine,
} from '../../src/core';

describe('rotateCells90', () => {
  it('時計回りに回転して原点を正規化する', () => {
    expect(
      rotateCells90(
        [
          [0, 0],
          [1, 0],
          [2, 0],
          [2, 1],
        ],
        1,
      ),
    ).toEqual([
      [1, 0],
      [1, 1],
      [1, 2],
      [0, 2],
    ]);
    const cells = findPatternStamp('lwss')?.cells ?? [];
    expect(rotateCells90(cells, 4)).toEqual(cells);
    expect(rotateCells90(cells, -1)).toEqual(rotateCells90(cells, 3));
  });
});

function place(id: string, rule = DEFAULT_RULE) {
  const engine = createWorldEngine({ width: 80, height: 64, boundary: 'fixed' });
  const stamp = findPatternStamp(id);
  if (!stamp) throw new Error(id);
  for (const [x, y] of stamp.cells) engine.setCell(x + 12, y + 12, 0xabcdef, rule);
  return { engine, cells: stamp.cells };
}

function expectShape(engine: WorldEngine, cells: readonly CellOffset[], dx = 0, dy = 0) {
  for (const [x, y] of cells) {
    expect(engine.getCell(12 + x + dx, 12 + y + dy).alive, `(${x}, ${y})`).toBe(true);
  }
}

describe('定番スタンプ', () => {
  it.each(PATTERN_STAMPS)('$id は四辺まで使い、重複しない', ({ cells, width, height }) => {
    const xs = cells.map(([x]) => x);
    const ys = cells.map(([, y]) => y);
    expect([Math.min(...xs), Math.min(...ys)]).toEqual([0, 0]);
    expect([Math.max(...xs), Math.max(...ys)]).toEqual([width - 1, height - 1]);
    expect(new Set(cells.map(String)).size).toBe(cells.length);
  });

  it.each([
    ['glider', 5, 4, 1, 1],
    ['lwss', 9, 4, -2, 0],
    ['pulsar', 48, 3, 0, 0],
  ] as const)('%s は周期ごとに同じ形を再現する', (id, count, period, dx, dy) => {
    const { engine, cells } = place(id);
    expect(engine.population).toBe(count);
    engine.step();
    expect(cells.some(([x, y]) => !engine.getCell(12 + x, 12 + y).alive)).toBe(true);
    engine.step(period - 1);
    expect(engine.population).toBe(count);
    expectShape(engine, cells, dx, dy);
  });

  it('Gosper Glider Gun は本体を再現しながら 30 世代ごとに 1 機発射する', () => {
    const { engine, cells } = place('gosper-glider-gun');
    expect(engine.population).toBe(36);
    const shot: CellOffset[] = [
      [23, 9],
      [24, 10],
      [25, 10],
      [23, 11],
      [24, 11],
    ];
    for (let cycle = 1; cycle <= 3; cycle++) {
      engine.step(30);
      expect(engine.population).toBe(36 + cycle * 5);
      expectShape(engine, cells);
      expectShape(engine, shot);
    }
    // 最初の機体は 60 世代で右下に 15 セル移動
    expectShape(engine, shot, 15, 15);
  });

  it('HighLife の Replicator は 12 世代で 2 個に複製される', () => {
    const { engine, cells } = place('replicator', parseRule('B36/S23'));
    engine.step(12);
    expect(engine.population).toBe(24);
    expectShape(engine, cells, -2, -2);
    expectShape(engine, cells, 2, 2);
  });

  it.each([
    ['acorn', 7, 30],
    ['r-pentomino', 5, 11],
  ] as const)('%s の初期の個体数推移', (id, start, after) => {
    const { engine } = place(id);
    expect(engine.population).toBe(start);
    engine.step(10);
    expect(engine.population).toBe(after);
  });
});

function scenarioWorld(id: string) {
  const scenario = DEMO_SCENARIOS.find((s) => s.id === id);
  if (!scenario) throw new Error(id);
  const engine = createWorldEngine(scenario.options);
  applyScenario(engine, scenario);
  return engine;
}

describe('DEMO_SCENARIOS', () => {
  it('対向砲の弾が中央で衝突し、B8 と S8 の両方を持つ子が生まれる', () => {
    const engine = scenarioWorld('dueling-guns');
    engine.step(60);
    expect(engine.population).toBe(92);
    engine.step(27);
    for (const x of [43, 44]) {
      expect(engine.getCell(x, 27)).toMatchObject({ alive: true, rule: parseRule('B38/S238') });
    }
  });

  it('実験盤の中央は 2/3 票で Majority だけが誕生を許可する', () => {
    const majority = scenarioWorld('majority-vs-and');
    const and = scenarioWorld('majority-vs-and');
    and.setOptions({ birthMode: 'and' });
    expect(majority.getCell(20, 16).alive).toBe(false);
    majority.step();
    and.step();
    expect(majority.getCell(20, 16).alive).toBe(true);
    expect(and.getCell(20, 16).alive).toBe(false);
  });
  it.each(DEMO_SCENARIOS)('$id は盤面内に収まり、色とルールが遺伝・混合する', (scenario) => {
    const engine = createWorldEngine(scenario.options);
    applyScenario(engine, scenario);
    const expected = scenario.placements.reduce(
      (sum, p) => sum + (findPatternStamp(p.stampId)?.cells.length ?? 0),
      0,
    );
    expect(engine.population).toBe(expected);

    const colors = new Set(scenario.placements.map((p) => p.color));
    let mixed = false;
    for (let i = 0; i < 90 && !mixed; i++) {
      engine.step();
      engine.forEachAliveCell((_x, _y, color) => {
        if (!colors.has(color)) mixed = true;
      });
    }
    expect(mixed).toBe(true);
  });
});
