import { parseHexColor } from '../color';
import { parseRule } from '../rule';
import type { WorldEngine, WorldOptions } from '../types';

/** パターン内の相対セル座標 `[x, y]` */
export type CellOffset = readonly [x: number, y: number];

export interface PatternStamp {
  readonly id: string;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  /** 原点（左上）基準の生存セル */
  readonly cells: readonly CellOffset[];
}

export interface ScenarioPlacement {
  readonly stampId: string;
  /** スタンプ左上の配置座標 */
  readonly x: number;
  readonly y: number;
  /** 時計回り 90° 回転の回数 */
  readonly rotation?: number;
  /** 回転前に左右反転する */
  readonly flipX?: boolean;
  /** 0x00RRGGBB */
  readonly color: number;
  readonly rule: number;
}

export interface DemoScenario {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly options: Partial<WorldOptions> & { width: number; height: number };
  readonly placements: readonly ScenarioPlacement[];
}

/** 最小座標が (0, 0) になるように平行移動する。 */
function normalizeCells(cells: readonly CellOffset[]): CellOffset[] {
  if (cells.length === 0) return [];
  // 大きなパターンでは `Math.min(...array)` が引数の上限を超える
  let minX = Infinity;
  let minY = Infinity;
  for (const [x, y] of cells) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
  }
  return cells.map(([x, y]) => [x - minX, y - minY] as const);
}

/** 時計回りに 90° × `steps` 回転し、原点を正規化する（`steps` は負でもよい）。 */
export function rotateCells90(cells: readonly CellOffset[], steps: number): CellOffset[] {
  const turns = ((Math.trunc(steps) % 4) + 4) % 4;
  let result: readonly CellOffset[] = cells;
  for (let i = 0; i < turns; i++) {
    // +y が下向きの座標系で時計回り：(x, y) → (-y, x)
    result = result.map(([x, y]) => [-y, x] as const);
  }
  return normalizeCells(result);
}

/** `O` を生存セルとする行配列からスタンプを生成する。 */
function stamp(id: string, name: string, rows: readonly string[]): PatternStamp {
  const cells: CellOffset[] = [];
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (row[x] === 'O') cells.push([x, y]);
    }
  });
  return {
    id,
    name,
    width: Math.max(...rows.map((row) => row.length)),
    height: rows.length,
    cells,
  };
}

export const PATTERN_STAMPS: readonly PatternStamp[] = [
  stamp('glider', 'Glider', ['.O.', '..O', 'OOO']),
  stamp('lwss', 'LWSS', ['.O..O', 'O....', 'O...O', 'OOOO.']),
  stamp('gosper-glider-gun', 'Gosper Glider Gun', [
    '........................O...........',
    '......................O.O...........',
    '............OO......OO............OO',
    '...........O...O....OO............OO',
    'OO........O.....O...OO..............',
    'OO........O...O.OO....O.O...........',
    '..........O.....O.......O...........',
    '...........O...O....................',
    '............OO......................',
  ]),
  stamp('acorn', 'Acorn', ['.O.....', '...O...', 'OO..OOO']),
  stamp('r-pentomino', 'R-pentomino', ['.OO', 'OO.', '.O.']),
  stamp('replicator', 'Replicator (HighLife)', ['..OOO', '.O..O', 'O...O', 'O..O.', 'OOO..']),
  stamp('pulsar', 'Pulsar', [
    '..OOO...OOO..',
    '.............',
    'O....O.O....O',
    'O....O.O....O',
    'O....O.O....O',
    '..OOO...OOO..',
    '.............',
    '..OOO...OOO..',
    'O....O.O....O',
    'O....O.O....O',
    'O....O.O....O',
    '.............',
    '..OOO...OOO..',
  ]),
];

export function findPatternStamp(id: string): PatternStamp | undefined {
  return PATTERN_STAMPS.find((p) => p.id === id);
}

const BLUE = parseHexColor('#38BDF8');
const RED = parseHexColor('#F43F5E');
const MAGENTA = parseHexColor('#E879F9');
const YELLOW = parseHexColor('#FACC15');
const CONWAY = parseRule('B3/S23');
const HIGHLIFE = parseRule('B36/S23');
const DAY_AND_NIGHT = parseRule('B3678/S34678');

export const DEMO_SCENARIOS: readonly DemoScenario[] = [
  {
    id: 'conway-vs-highlife',
    name: 'Conway 青 vs HighLife 赤',
    description: '青と赤の種族が中央で衝突し、色とルールが混ざり合います。',
    options: { width: 96, height: 64, boundary: 'torus' },
    placements: [
      { stampId: 'r-pentomino', x: 36, y: 30, color: BLUE, rule: CONWAY },
      { stampId: 'replicator', x: 54, y: 29, color: RED, rule: HIGHLIFE },
      { stampId: 'glider', x: 16, y: 14, color: BLUE, rule: CONWAY },
      { stampId: 'glider', x: 22, y: 8, color: BLUE, rule: CONWAY },
      { stampId: 'glider', x: 77, y: 47, rotation: 2, color: RED, rule: HIGHLIFE },
      { stampId: 'glider', x: 71, y: 53, rotation: 2, color: RED, rule: HIGHLIFE },
      { stampId: 'lwss', x: 8, y: 46, flipX: true, color: BLUE, rule: CONWAY },
      { stampId: 'lwss', x: 83, y: 12, color: RED, rule: HIGHLIFE },
    ],
  },
  {
    id: 'dueling-guns',
    name: '対向グライダー砲',
    description: '青とマゼンタの弾が中央で衝突し、両親のルールを OR 合成します。',
    options: { width: 88, height: 54, boundary: 'fixed', ruleBlendMode: 'or' },
    // 砲の動きに影響しない B8 / S8 をそれぞれ持たせ、交配を Rule Hash で識別する。
    placements: [
      { stampId: 'gosper-glider-gun', x: 4, y: 4, color: BLUE, rule: parseRule('B38/S23') },
      {
        stampId: 'gosper-glider-gun',
        x: 48,
        y: 4,
        flipX: true,
        color: MAGENTA,
        rule: parseRule('B3/S238'),
      },
    ],
  },
  {
    id: 'majority-vs-and',
    name: 'Majority / AND 実験',
    description:
      '中央の誕生に青と赤は賛成、黄は反対。誕生の集約を AND に変えて 1 世代目を比較できます。',
    options: { width: 40, height: 32, boundary: 'fixed', birthMode: 'majority' },
    placements: [
      { stampId: 'glider', x: 17, y: 13, color: BLUE, rule: CONWAY },
      { stampId: 'glider', x: 21, y: 13, flipX: true, color: RED, rule: HIGHLIFE },
      { stampId: 'glider', x: 17, y: 17, rotation: 3, color: YELLOW, rule: parseRule('B2/S') },
    ],
  },
  {
    id: 'three-species',
    name: '三種族の混戦',
    description: 'Conway・HighLife・Day & Night の三色が近接して競合します。',
    options: { width: 80, height: 60, boundary: 'torus' },
    placements: [
      { stampId: 'r-pentomino', x: 36, y: 24, color: BLUE, rule: CONWAY },
      { stampId: 'r-pentomino', x: 41, y: 25, rotation: 1, color: RED, rule: HIGHLIFE },
      { stampId: 'r-pentomino', x: 38, y: 28, rotation: 2, color: YELLOW, rule: DAY_AND_NIGHT },
      { stampId: 'pulsar', x: 8, y: 8, color: BLUE, rule: CONWAY },
      { stampId: 'pulsar', x: 59, y: 39, color: RED, rule: HIGHLIFE },
    ],
  },
];

/** シナリオの配置をエンジンへ書き込む（盤面外のセルは無視される）。 */
export function applyScenario(engine: WorldEngine, scenario: DemoScenario): void {
  for (const p of scenario.placements) {
    const pattern = findPatternStamp(p.stampId);
    if (!pattern) throw new Error(`未知のスタンプです: ${p.stampId}`);
    const base = p.flipX
      ? pattern.cells.map(([x, y]) => [pattern.width - 1 - x, y] as const)
      : pattern.cells;
    for (const [x, y] of rotateCells90(base, p.rotation ?? 0)) {
      engine.setCell(p.x + x, p.y + y, p.color, p.rule);
    }
  }
}
