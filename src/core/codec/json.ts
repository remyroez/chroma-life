import { INT32_MAX, INT32_MIN } from '../chunk';
import { formatHexColor, parseHexColor } from '../color';
import { createWorldEngine } from '../engine';
import { createDefaultWorldOptions, OPTION_VALUES } from '../options';
import { formatRule, parseRule } from '../rule';
import type { WorldEngine, WorldOptions } from '../types';

export const JSON_FORMAT = 'chroma-life';
export const JSON_VERSION = 1;

export interface WorldMeta {
  name?: string;
  /** ISO 8601 日時（時刻取得は呼び出し側の責務） */
  createdAt?: string;
}

/** `[x, y, colorIndex, ruleIndex]` */
export type WorldJsonCell = [x: number, y: number, colorIndex: number, ruleIndex: number];

export interface WorldJson {
  format: typeof JSON_FORMAT;
  version: typeof JSON_VERSION;
  meta: WorldMeta;
  /** `width` / `height` / `boundary` は有限ワールドのみ */
  world: Pick<WorldOptions, 'topology'> &
    Partial<Pick<WorldOptions, 'width' | 'height' | 'boundary'>> & { step: number };
  options: Pick<
    WorldOptions,
    | 'birthMode'
    | 'survivalMode'
    | 'inheritColor'
    | 'inheritRule'
    | 'ruleBlendMode'
    | 'colorBlendMode'
    | 'worldSeed'
  > & { defaultColor: string; defaultRule: string };
  palette: { colors: string[]; rules: string[] };
  cells: WorldJsonCell[];
}

/** 検証済みの復元データ。`cells` は `[x, y, color, rule]`（パレット解決済み）。 */
export interface ParsedWorld {
  meta: WorldMeta;
  options: WorldOptions;
  step: number;
  cells: Array<[x: number, y: number, color: number, rule: number]>;
}

/** 値に初出順の連番を割り当てる重複排除パレット */
function createPalette(format: (value: number) => string) {
  const indices = new Map<number, number>();
  const entries: string[] = [];
  return {
    entries,
    indexOf(value: number): number {
      let index = indices.get(value);
      if (index === undefined) {
        index = entries.length;
        indices.set(value, index);
        entries.push(format(value));
      }
      return index;
    },
  };
}

/** ワールドを JSON v1 のオブジェクトに変換する。文字列が必要なら `JSON.stringify` に渡す。 */
export function serializeWorldToJson(engine: WorldEngine, meta: WorldMeta = {}): WorldJson {
  const o = engine.getOptions();
  const colors = createPalette(formatHexColor);
  const rules = createPalette(formatRule);
  const cells: WorldJsonCell[] = [];
  engine.forEachAliveCell((x, y, color, rule) => {
    cells.push([x, y, colors.indexOf(color), rules.indexOf(rule)]);
  });
  const step = engine.stepCount;
  return {
    format: JSON_FORMAT,
    version: JSON_VERSION,
    meta: { ...meta },
    world:
      o.topology === 'finite'
        ? { topology: o.topology, width: o.width, height: o.height, boundary: o.boundary, step }
        : { topology: o.topology, step },
    options: {
      birthMode: o.birthMode,
      survivalMode: o.survivalMode,
      inheritColor: o.inheritColor,
      inheritRule: o.inheritRule,
      ruleBlendMode: o.ruleBlendMode,
      colorBlendMode: o.colorBlendMode,
      defaultColor: formatHexColor(o.defaultColor),
      defaultRule: formatRule(o.defaultRule),
      worldSeed: o.worldSeed,
    },
    palette: { colors: colors.entries, rules: rules.entries },
    cells,
  };
}

function fail(path: string, expected: string): never {
  throw new Error(`Chroma Life JSON が不正です: ${path} は${expected}が必要です`);
}

function asRecord(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(path, 'オブジェクト');
  }
  return value as Record<string, unknown>;
}

function asArray(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) fail(path, '配列');
  return value;
}

function asString(value: unknown, path: string): string {
  if (typeof value !== 'string') fail(path, '文字列');
  return value;
}

function asBoolean(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') fail(path, '真偽値');
  return value;
}

/** `min..max`（両端を含む）の整数 */
function asInteger(value: unknown, min: number, max: number, path: string): number {
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) {
    fail(path, ` ${min}..${max} の整数`);
  }
  return value as number;
}

function asEnum<T extends string>(value: unknown, allowed: readonly T[], path: string): T {
  if (!allowed.includes(value as T)) fail(path, ` ${allowed.join(' / ')} のいずれか`);
  return value as T;
}

function parseAt(value: unknown, parse: (text: string) => number, path: string): number {
  const text = asString(value, path);
  try {
    return parse(text);
  } catch (error) {
    throw new Error(`Chroma Life JSON が不正です: ${path}: ${(error as Error).message}`);
  }
}

function parseMeta(value: unknown): WorldMeta {
  if (value === undefined) return {};
  const raw = asRecord(value, 'meta');
  const meta: WorldMeta = {};
  if (raw.name !== undefined) meta.name = asString(raw.name, 'meta.name');
  if (raw.createdAt !== undefined) meta.createdAt = asString(raw.createdAt, 'meta.createdAt');
  return meta;
}

/**
 * JSON v1（文字列またはパース済みオブジェクト）を検証し、エンジンを生成せずに復元データを返す。
 * `B0` を含むルール、範囲外の座標・インデックス、重複座標はすべてエラー。
 */
export function parseWorldJson(input: unknown, maxCells = Infinity): ParsedWorld {
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch (error) {
      throw new Error(`JSON として解析できません: ${(error as Error).message}`);
    }
  }
  const root = asRecord(data, 'ルート');
  if (root.format !== JSON_FORMAT) fail('format', ` "${JSON_FORMAT}" `);
  if (root.version !== JSON_VERSION) fail('version', ` ${JSON_VERSION} `);

  // パレット解決や重複検査でセル数に比例する領域を確保する前に判定する。
  const rawCells = asArray(root.cells, 'cells');
  if (rawCells.length > maxCells) {
    throw new RangeError(`セル数が上限（${maxCells} 個）を超えています`);
  }

  const meta = parseMeta(root.meta);
  const world = asRecord(root.world, 'world');
  const opts = asRecord(root.options, 'options');
  const topology = asEnum(world.topology, OPTION_VALUES.topology, 'world.topology');
  const maxInt = Number.MAX_SAFE_INTEGER;
  const step = asInteger(world.step, 0, maxInt, 'world.step');

  const options = createDefaultWorldOptions({
    topology,
    ...(topology === 'finite' && {
      width: asInteger(world.width, 0, maxInt, 'world.width'),
      height: asInteger(world.height, 0, maxInt, 'world.height'),
      boundary: asEnum(world.boundary, OPTION_VALUES.boundary, 'world.boundary'),
    }),
    birthMode: asEnum(opts.birthMode, OPTION_VALUES.birthMode, 'options.birthMode'),
    survivalMode: asEnum(opts.survivalMode, OPTION_VALUES.survivalMode, 'options.survivalMode'),
    inheritColor: asBoolean(opts.inheritColor, 'options.inheritColor'),
    inheritRule: asBoolean(opts.inheritRule, 'options.inheritRule'),
    ruleBlendMode: asEnum(opts.ruleBlendMode, OPTION_VALUES.ruleBlendMode, 'options.ruleBlendMode'),
    colorBlendMode: asEnum(
      opts.colorBlendMode,
      OPTION_VALUES.colorBlendMode,
      'options.colorBlendMode',
    ),
    defaultColor: parseAt(opts.defaultColor, parseHexColor, 'options.defaultColor'),
    defaultRule: parseAt(opts.defaultRule, parseRule, 'options.defaultRule'),
    worldSeed: asInteger(opts.worldSeed, 0, 0xffffffff, 'options.worldSeed'),
  });

  const palette = asRecord(root.palette, 'palette');
  const colors = Array.from(asArray(palette.colors, 'palette.colors'), (value, i) =>
    parseAt(value, parseHexColor, `palette.colors[${i}]`),
  );
  const rules = Array.from(asArray(palette.rules, 'palette.rules'), (value, i) =>
    parseAt(value, parseRule, `palette.rules[${i}]`),
  );

  const finite = topology === 'finite';
  const [minX, maxX] = finite ? [0, options.width - 1] : [INT32_MIN, INT32_MAX];
  const [minY, maxY] = finite ? [0, options.height - 1] : [INT32_MIN, INT32_MAX];
  const seen = new Map<number, Set<number>>();
  if (finite && rawCells.length > options.width * options.height)
    fail('cells', '盤面の容量以内の配列');
  const cells = Array.from(rawCells, (value, i): ParsedWorld['cells'][number] => {
    const path = `cells[${i}]`;
    const cell = asArray(value, path);
    if (cell.length !== 4) fail(path, '長さ 4 の配列');
    const x = asInteger(cell[0], minX, maxX, `${path}[0]`);
    const y = asInteger(cell[1], minY, maxY, `${path}[1]`);
    // パレットが空なら、どのインデックスも範囲外としてエラーになる
    const color = colors[asInteger(cell[2], 0, colors.length - 1, `${path}[2]`)] as number;
    const rule = rules[asInteger(cell[3], 0, rules.length - 1, `${path}[3]`)] as number;
    let row = seen.get(y);
    if (!row) {
      row = new Set();
      seen.set(y, row);
    }
    if (row.has(x)) fail(path, `重複しない座標（(${x}, ${y}) が重複）`);
    row.add(x);
    return [x, y, color, rule];
  });

  return { meta, options, step, cells };
}

/**
 * JSON v1 から新しいエンジンを復元する。不正な入力ではエラーを投げる。
 * 常に新規エンジンを返すため、失敗しても既存のエンジンには影響しない。
 */
export function deserializeWorldFromJson(input: unknown): { engine: WorldEngine; meta: WorldMeta } {
  const { meta, options, step, cells } = parseWorldJson(input);
  const engine = createWorldEngine(options, step);
  for (const [x, y, color, rule] of cells) engine.setCell(x, y, color, rule);
  return { engine, meta };
}
