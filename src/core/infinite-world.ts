import { aggregate, type BirthAttributes, resolveBirthAttributes } from './blend';
import {
  BORDER_BITS,
  CHUNK_COORD_MAX,
  CHUNK_COORD_MIN,
  CHUNK_MASK,
  CHUNK_SHIFT,
  CHUNK_SIZE,
  Chunk,
  ChunkPool,
  EDGE_CELLS,
  isWorldCoordinate,
  toChunkCoordinate,
  toLocalIndex,
} from './chunk';
import { createDefaultWorldOptions, mergeWorldOptions } from './options';
import { allowsBirth, allowsSurvival, maskRule } from './rule';
import { assertInitialStep, assertStepCount, DEAD_CELL, NEIGHBOR_DX, NEIGHBOR_DY } from './shared';
import type { CellSnapshot, ChunkView, WorldEngine, WorldOptions } from './types';

/** 活動が収まったあともプールに残すチャンク数の下限 */
const MIN_POOL_SIZE = 64;

/** 内側セル用：自セルからの相対インデックス（固定走査順） */
const INNER_OFFSETS = Int32Array.from(
  NEIGHBOR_DX,
  (dx, k) => (NEIGHBOR_DY[k] as number) * CHUNK_SIZE + dx,
);

/**
 * 外周セル用：`EDGE_CELLS[e]` の近傍 `k` が属するチャンク（3×3 の行優先スロット、中央 = 4）と、
 * そのチャンク内のインデックス。いずれも添字は `e * 8 + k`。
 */
const EDGE_NEIGHBOR_SLOTS = new Uint8Array(EDGE_CELLS.length * 8);
const EDGE_NEIGHBOR_INDICES = new Uint16Array(EDGE_CELLS.length * 8);
EDGE_CELLS.forEach((cell, e) => {
  for (let k = 0; k < 8; k++) {
    const x = (cell & CHUNK_MASK) + (NEIGHBOR_DX[k] as number);
    const y = (cell >> CHUNK_SHIFT) + (NEIGHBOR_DY[k] as number);
    EDGE_NEIGHBOR_SLOTS[e * 8 + k] = ((y >> CHUNK_SHIFT) + 1) * 3 + (x >> CHUNK_SHIFT) + 1;
    EDGE_NEIGHBOR_INDICES[e * 8 + k] = toLocalIndex(x, y);
  }
});

/** 存在しない隣接チャンクの代わりに参照する、書き込み禁止の空チャンク */
const EMPTY_CHUNK = new Chunk();

function ascending(a: number, b: number): number {
  return a - b;
}

/** 整数範囲 `[min, max]` と `map` のキーの共通部分を、少ない方の件数で走査する。 */
function forEachInRange<T>(
  map: ReadonlyMap<number, T>,
  min: number,
  max: number,
  visit: (value: T) => void,
): void {
  if (max - min < map.size) {
    for (let key = min; key <= max; key++) {
      const value = map.get(key);
      if (value !== undefined) visit(value);
    }
  } else {
    for (const [key, value] of map) if (key >= min && key <= max) visit(value);
  }
}

/**
 * 無限ワールド（32×32 疎チャンク）。座標は int32 で、範囲外は常に死亡セルとして扱う。
 *
 * 範囲外（および非整数）の座標に対し、`getCell` は死亡セルを返し、`setCell` / `deleteCell` は何もしない。
 * `options` の `width` / `height` / `boundary` は保持するだけで参照しない。
 */
export class InfiniteWorldEngine implements WorldEngine {
  readonly topology = 'infinite';

  private options: Readonly<WorldOptions>;
  private steps: number;
  private alivePopulation = 0;
  /** `cy -> cx -> Chunk`。ステップ処理中を除き、非空のチャンクだけを保持する。 */
  private readonly rows = new Map<number, Map<number, Chunk>>();
  private readonly pool = new ChunkPool();
  /** 全チャンク共通の通し番号。同じ座標にチャンクが再生成されても `version` は重複しない。 */
  private versionCounter = 0;

  // 以下は step() 内のアロケーションを避けるための作業領域
  private readonly evaluated: Chunk[] = [];
  private readonly results: (Chunk | null)[] = [];
  /** 評価中のチャンクを中央（4）とする 3×3 チャンク */
  private readonly around: Chunk[] = new Array<Chunk>(9).fill(EMPTY_CHUNK);
  private readonly neighborColors = new Uint32Array(8);
  private readonly neighborRules = new Uint32Array(8);
  private readonly birth: BirthAttributes = { color: 0, rule: 0 };

  constructor(options: Partial<WorldOptions> = {}, initialStep = 0) {
    const resolved = createDefaultWorldOptions({ topology: 'infinite', ...options });
    if (resolved.topology !== 'infinite') {
      throw new Error('InfiniteWorldEngine には topology: "infinite" が必要です');
    }
    assertInitialStep(initialStep);
    this.options = Object.freeze(resolved);
    this.steps = initialStep;
  }

  get stepCount(): number {
    return this.steps;
  }

  get population(): number {
    return this.alivePopulation;
  }

  /** 保持している非空チャンク数 */
  get chunkCount(): number {
    let count = 0;
    for (const row of this.rows.values()) count += row.size;
    return count;
  }

  /** 現在のオプションの不変スナップショットを返す。 */
  getOptions(): Readonly<WorldOptions> {
    return this.options;
  }

  /**
   * 実行時オプションを変更する。不正値ならエラーを投げ、既存の設定は変わらない。
   * `topology` を変える指定はエラー（新しいエンジンを生成すること）。
   */
  setOptions(patch: Partial<WorldOptions>): void {
    if (patch.topology !== undefined && patch.topology !== 'infinite') {
      throw new Error('topology は実行中に変更できません。新しいエンジンを生成してください');
    }
    this.options = Object.freeze(mergeWorldOptions(this.options, patch));
  }

  step(count = 1): void {
    assertStepCount(count, this.steps);
    for (let i = 0; i < count; i++) this.stepOnce();
  }

  /** 全セルを消去し、ステップ数を 0 に戻す。 */
  clear(): void {
    this.rows.clear();
    this.pool.trim(MIN_POOL_SIZE);
    this.steps = 0;
    this.alivePopulation = 0;
  }

  getCell(x: number, y: number): CellSnapshot {
    const chunk = this.chunkAt(x, y);
    if (!chunk) return DEAD_CELL;
    const i = toLocalIndex(x, y);
    if (chunk.alive[i] === 0) return DEAD_CELL;
    return { alive: true, color: chunk.color[i] as number, rule: chunk.rule[i] as number };
  }

  setCell(x: number, y: number, color: number, rule: number): void {
    if (!isWorldCoordinate(x) || !isWorldCoordinate(y)) return;
    const chunk = this.ensureChunk(toChunkCoordinate(x), toChunkCoordinate(y));
    const i = toLocalIndex(x, y);
    const newColor = color & 0xffffff;
    const newRule = maskRule(rule);
    if (chunk.alive[i] === 1) {
      if (chunk.color[i] === newColor && chunk.rule[i] === newRule) return;
    } else {
      chunk.alive[i] = 1;
      chunk.aliveCount++;
      chunk.borderMask |= BORDER_BITS[i] as number;
      this.alivePopulation++;
    }
    chunk.color[i] = newColor;
    chunk.rule[i] = newRule;
    chunk.version = ++this.versionCounter;
  }

  deleteCell(x: number, y: number): void {
    const chunk = this.chunkAt(x, y);
    if (!chunk) return;
    const i = toLocalIndex(x, y);
    if (chunk.alive[i] === 0) return;
    chunk.alive[i] = 0;
    chunk.color[i] = 0;
    chunk.rule[i] = 0;
    chunk.aliveCount--;
    this.alivePopulation--;
    if (chunk.aliveCount === 0) {
      this.removeChunk(chunk);
      return;
    }
    if (BORDER_BITS[i] !== 0) chunk.refreshBorderMask();
    chunk.version = ++this.versionCounter;
  }

  /**
   * 可視矩形（両端を含む）と交差する非空チャンクを順不同で渡す。
   * チャンクは編集・`step()` で書き換え・再利用されるため、保持せず毎回取得すること。
   */
  forEachVisibleChunk(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    visitor: (chunk: ChunkView) => void,
  ): void {
    if (minX > maxX || minY > maxY) return;
    const minCx = Math.max(CHUNK_COORD_MIN, Math.floor(minX / CHUNK_SIZE));
    const minCy = Math.max(CHUNK_COORD_MIN, Math.floor(minY / CHUNK_SIZE));
    const maxCx = Math.min(CHUNK_COORD_MAX, Math.floor(maxX / CHUNK_SIZE));
    const maxCy = Math.min(CHUNK_COORD_MAX, Math.floor(maxY / CHUNK_SIZE));
    if (!(minCx <= maxCx && minCy <= maxCy)) return;
    forEachInRange(this.rows, minCy, maxCy, (row) => {
      forEachInRange(row, minCx, maxCx, visitor);
    });
  }

  /** 全生存セルを `(cy, cx, ly, lx)` 昇順で列挙する。 */
  forEachAliveCell(visitor: (x: number, y: number, color: number, rule: number) => void): void {
    for (const cy of [...this.rows.keys()].sort(ascending)) {
      const row = this.rows.get(cy) as Map<number, Chunk>;
      for (const cx of [...row.keys()].sort(ascending)) {
        const { alive, color, rule, originX, originY } = row.get(cx) as Chunk;
        for (let i = 0; i < alive.length; i++) {
          if (alive[i] === 0) continue;
          visitor(
            originX + (i & CHUNK_MASK),
            originY + (i >> CHUNK_SHIFT),
            color[i] as number,
            rule[i] as number,
          );
        }
      }
    }
  }

  private chunkAt(x: number, y: number): Chunk | undefined {
    if (!isWorldCoordinate(x) || !isWorldCoordinate(y)) return undefined;
    return this.rows.get(toChunkCoordinate(y))?.get(toChunkCoordinate(x));
  }

  private ensureChunk(cx: number, cy: number): Chunk {
    let row = this.rows.get(cy);
    if (!row) {
      row = new Map();
      this.rows.set(cy, row);
    }
    let chunk = row.get(cx);
    if (!chunk) {
      chunk = this.pool.acquire(cx, cy);
      row.set(cx, chunk);
    }
    return chunk;
  }

  private removeChunk(chunk: Chunk): void {
    const row = this.rows.get(chunk.cy);
    if (row?.delete(chunk.cx) && row.size === 0) this.rows.delete(chunk.cy);
    this.pool.release(chunk);
  }

  private stepOnce(): void {
    const { evaluated, results, pool } = this;
    this.collectEvaluated();

    // 全チャンクの評価が終わるまで現世代のチャンクを書き換えない（完全同時更新）
    for (const chunk of evaluated) {
      const next = pool.acquire(chunk.cx, chunk.cy);
      const changed = this.evaluate(chunk, next);
      if (changed && next.aliveCount > 0) {
        results.push(next);
      } else {
        // 変化なし（元のチャンクを維持）または全滅
        results.push(changed ? null : chunk);
        pool.release(next);
      }
    }

    let population = 0;
    for (let i = 0; i < evaluated.length; i++) {
      const chunk = evaluated[i] as Chunk;
      const next = results[i] as Chunk | null;
      if (next === null || next.aliveCount === 0) {
        this.removeChunk(chunk);
        continue;
      }
      population += next.aliveCount;
      if (next === chunk) continue;
      next.version = ++this.versionCounter;
      this.rows.get(chunk.cy)?.set(chunk.cx, next);
      pool.release(chunk);
    }

    // 次のステップに必要な量（現世代の候補 + 書き込み先）を目安に余剰を手放す
    pool.trim(evaluated.length * 2 + MIN_POOL_SIZE);
    evaluated.length = 0;
    results.length = 0;
    this.around.fill(EMPTY_CHUNK);
    this.alivePopulation = population;
    this.steps++;
  }

  /**
   * 評価対象（非空チャンクと、その境界の生存セルに接する隣接チャンク）を `evaluated` に集める。
   * 未生成の隣接チャンクは空のまま `rows` に登録し、重複排除と近傍参照を兼ねる。
   */
  private collectEvaluated(): void {
    const { evaluated, rows } = this;
    for (const row of rows.values()) for (const chunk of row.values()) evaluated.push(chunk);
    const occupied = evaluated.length;
    for (let i = 0; i < occupied; i++) {
      const { cx, cy, borderMask } = evaluated[i] as Chunk;
      if (borderMask === 0) continue;
      for (let k = 0; k < 8; k++) {
        if (((borderMask >>> k) & 1) === 0) continue;
        const nx = cx + (NEIGHBOR_DX[k] as number);
        const ny = cy + (NEIGHBOR_DY[k] as number);
        if (nx < CHUNK_COORD_MIN || nx > CHUNK_COORD_MAX) continue;
        if (ny < CHUNK_COORD_MIN || ny > CHUNK_COORD_MAX) continue;
        if (rows.get(ny)?.has(nx)) continue;
        evaluated.push(this.ensureChunk(nx, ny));
      }
    }
  }

  /** `chunk` の次状態を空の `next` に書き込み、誕生または死亡があれば `true` を返す。 */
  private evaluate(chunk: Chunk, next: Chunk): boolean {
    const { around, neighborColors, neighborRules, rows } = this;
    const { alive, color, rule, originX, originY } = chunk;
    let survivors = 0;
    let births = 0;

    // 空のチャンクの内側には近傍に生存セルがないため、外周だけを評価すればよい
    if (chunk.aliveCount > 0) {
      for (let ly = 1; ly < CHUNK_MASK; ly++) {
        let i = ly * CHUNK_SIZE + 1;
        // 縦 3 セルの和を横にずらし、3×3 の生存数を更新する
        let left = (alive[i - 33] as number) + (alive[i - 1] as number) + (alive[i + 31] as number);
        let middle = (alive[i - 32] as number) + (alive[i] as number) + (alive[i + 32] as number);
        for (let lx = 1; lx < CHUNK_MASK; lx++, i++) {
          const right =
            (alive[i - 31] as number) + (alive[i + 1] as number) + (alive[i + 33] as number);
          const total = left + middle + right;
          left = middle;
          middle = right;
          if (total === 0) continue;

          let n = 0;
          for (let k = 0; k < 8; k++) {
            const ni = i + (INNER_OFFSETS[k] as number);
            if (alive[ni] === 1) {
              neighborColors[n] = color[ni] as number;
              neighborRules[n++] = rule[ni] as number;
            }
          }
          if (alive[i] === 1) {
            if (this.survives(rule[i] as number, n)) {
              next.alive[i] = 1;
              next.color[i] = color[i] as number;
              next.rule[i] = rule[i] as number;
              survivors++;
            }
          } else if (this.tryBirth(n, originX + lx, originY + ly)) {
            next.alive[i] = 1;
            next.color[i] = this.birth.color;
            next.rule[i] = this.birth.rule;
            births++;
          }
        }
      }
    }

    const { cx, cy } = chunk;
    for (let dy = -1; dy <= 1; dy++) {
      const row = rows.get(cy + dy);
      for (let dx = -1; dx <= 1; dx++) {
        around[(dy + 1) * 3 + dx + 1] = row?.get(cx + dx) ?? EMPTY_CHUNK;
      }
    }
    let borderMask = 0;
    for (let e = 0; e < EDGE_CELLS.length; e++) {
      const i = EDGE_CELLS[e] as number;
      let n = 0;
      for (let k = e * 8; k < e * 8 + 8; k++) {
        const neighbor = around[EDGE_NEIGHBOR_SLOTS[k] as number] as Chunk;
        const ni = EDGE_NEIGHBOR_INDICES[k] as number;
        if (neighbor.alive[ni] === 1) {
          neighborColors[n] = neighbor.color[ni] as number;
          neighborRules[n++] = neighbor.rule[ni] as number;
        }
      }
      if (alive[i] === 1) {
        if (!this.survives(rule[i] as number, n)) continue;
        next.alive[i] = 1;
        next.color[i] = color[i] as number;
        next.rule[i] = rule[i] as number;
        survivors++;
      } else {
        if (n === 0) continue;
        if (!this.tryBirth(n, originX + (i & CHUNK_MASK), originY + (i >> CHUNK_SHIFT))) continue;
        next.alive[i] = 1;
        next.color[i] = this.birth.color;
        next.rule[i] = this.birth.rule;
        births++;
      }
      borderMask |= BORDER_BITS[i] as number;
    }

    next.aliveCount = survivors + births;
    next.borderMask = borderMask;
    // 生存セルは色・ルールを維持するため、誕生も死亡もなければ内容は同一
    return births > 0 || survivors !== chunk.aliveCount;
  }

  /** `neighborRules` の先頭 `n` 個を周囲とする生存セルの生存判定 */
  private survives(ownRule: number, n: number): boolean {
    let allowCount = allowsSurvival(ownRule, n) ? 1 : 0;
    for (let k = 0; k < n; k++) {
      if (allowsSurvival(this.neighborRules[k] as number, n)) allowCount++;
    }
    return aggregate(this.options.survivalMode, allowCount, n + 1);
  }

  /** 周囲 `n >= 1` 個からの誕生判定。成立したら属性を `birth` に書き込む。 */
  private tryBirth(n: number, x: number, y: number): boolean {
    const { neighborColors, neighborRules, options } = this;
    // 許可した親だけを、走査順を保って先頭へ詰める
    let parentCount = 0;
    for (let k = 0; k < n; k++) {
      const rule = neighborRules[k] as number;
      if (!allowsBirth(rule, n)) continue;
      neighborColors[parentCount] = neighborColors[k] as number;
      neighborRules[parentCount++] = rule;
    }
    if (!aggregate(options.birthMode, parentCount, n)) return false;
    resolveBirthAttributes(
      neighborColors,
      neighborRules,
      parentCount,
      options,
      this.steps,
      x,
      y,
      this.birth,
    );
    return true;
  }
}
