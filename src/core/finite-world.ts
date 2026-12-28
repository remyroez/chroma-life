import { aggregate, type BirthAttributes, resolveBirthAttributes } from './blend';
import { createDefaultWorldOptions, mergeWorldOptions } from './options';
import { allowsBirth, allowsSurvival, maskRule } from './rule';
import type { CellSnapshot, ChunkView, WorldEngine, WorldOptions } from './types';

/** 固定 8 近傍走査順：NW, N, NE, W, E, SW, S, SE */
const NEIGHBOR_DX = [-1, 0, 1, -1, 1, -1, 0, 1] as const;
const NEIGHBOR_DY = [-1, -1, -1, 0, 0, 1, 1, 1] as const;

const DEAD_CELL: CellSnapshot = Object.freeze({ alive: false, color: 0, rule: 0 });

interface CellBuffer {
  readonly alive: Uint8Array;
  readonly color: Uint32Array;
  readonly rule: Uint32Array;
}

function createBuffer(size: number): CellBuffer {
  return {
    alive: new Uint8Array(size),
    color: new Uint32Array(size),
    rule: new Uint32Array(size),
  };
}

/**
 * 有限ワールド（SoA ダブルバッファ）。死亡セルの `color` / `rule` は常に 0 に保つ。
 *
 * 座標は `boundary` によらずラップしない。範囲外（および非整数）の座標に対し、
 * `getCell` は死亡セルを返し、`setCell` / `deleteCell` は何もしない。
 */
export class FiniteWorldEngine implements WorldEngine {
  readonly topology = 'finite';

  private options: Readonly<WorldOptions>;
  private readonly width: number;
  private readonly height: number;
  private current: CellBuffer;
  private next: CellBuffer;
  private steps: number;
  private alivePopulation = 0;
  private version = 0;

  /** 内側セル用：自セルからの相対インデックス（固定走査順） */
  private readonly innerOffsets: Int32Array;
  // 以下は step() 内のアロケーションを避けるための作業領域
  private readonly edgeNeighbors = new Int32Array(8);
  private readonly aliveNeighbors = new Int32Array(8);
  private readonly parentColors = new Uint32Array(8);
  private readonly parentRules = new Uint32Array(8);
  private readonly birth: BirthAttributes = { color: 0, rule: 0 };

  constructor(options: Partial<WorldOptions> = {}, initialStep = 0) {
    const resolved = createDefaultWorldOptions(options);
    if (resolved.topology !== 'finite') {
      throw new Error('FiniteWorldEngine には topology: "finite" が必要です');
    }
    if (!Number.isSafeInteger(initialStep) || initialStep < 0) {
      throw new RangeError(`開始ステップは 0 以上の整数が必要です: ${initialStep}`);
    }
    this.options = Object.freeze(resolved);
    this.width = resolved.width;
    this.height = resolved.height;
    this.steps = initialStep;
    this.current = createBuffer(this.width * this.height);
    this.next = createBuffer(this.width * this.height);
    this.innerOffsets = Int32Array.from(
      NEIGHBOR_DX,
      (dx, k) => (NEIGHBOR_DY[k] as number) * this.width + dx,
    );
  }

  get stepCount(): number {
    return this.steps;
  }

  get population(): number {
    return this.alivePopulation;
  }

  /** 現在のオプションの不変スナップショットを返す。 */
  getOptions(): Readonly<WorldOptions> {
    return this.options;
  }

  /**
   * 実行時オプションを変更する。不正値ならエラーを投げ、既存の設定は変わらない。
   * `topology` / `width` / `height` を現在と異なる値にする指定はエラー（新しいエンジンを生成すること）。
   */
  setOptions(patch: Partial<WorldOptions>): void {
    for (const key of ['topology', 'width', 'height'] as const) {
      if (patch[key] !== undefined && patch[key] !== this.options[key]) {
        throw new Error(`${key} は実行中に変更できません。新しいエンジンを生成してください`);
      }
    }
    this.options = Object.freeze(mergeWorldOptions(this.options, patch));
  }

  step(count = 1): void {
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new RangeError(`ステップ数は 0 以上の整数が必要です: ${count}`);
    }
    if (count > Number.MAX_SAFE_INTEGER - this.steps) {
      throw new RangeError('世代数が安全な整数の上限を超えます');
    }
    for (let i = 0; i < count; i++) this.stepOnce();
  }

  /** 全セルを消去し、ステップ数を 0 に戻す。 */
  clear(): void {
    this.current.alive.fill(0);
    this.current.color.fill(0);
    this.current.rule.fill(0);
    this.steps = 0;
    this.alivePopulation = 0;
    this.version++;
  }

  getCell(x: number, y: number): CellSnapshot {
    if (!this.contains(x, y)) return DEAD_CELL;
    const i = y * this.width + x;
    if (this.current.alive[i] === 0) return DEAD_CELL;
    return {
      alive: true,
      color: this.current.color[i] as number,
      rule: this.current.rule[i] as number,
    };
  }

  setCell(x: number, y: number, color: number, rule: number): void {
    if (!this.contains(x, y)) return;
    const i = y * this.width + x;
    const cells = this.current;
    const newColor = color & 0xffffff;
    const newRule = maskRule(rule);
    if (cells.alive[i] === 1) {
      if (cells.color[i] === newColor && cells.rule[i] === newRule) return;
    } else {
      cells.alive[i] = 1;
      this.alivePopulation++;
    }
    cells.color[i] = newColor;
    cells.rule[i] = newRule;
    this.version++;
  }

  deleteCell(x: number, y: number): void {
    if (!this.contains(x, y)) return;
    const i = y * this.width + x;
    const cells = this.current;
    if (cells.alive[i] === 0) return;
    cells.alive[i] = 0;
    cells.color[i] = 0;
    cells.rule[i] = 0;
    this.alivePopulation--;
    this.version++;
  }

  /**
   * 盤面全体を 1 枚のチャンクとして渡す。可視矩形（両端を含む）と交差しない場合や、
   * 生存セルがない場合は呼ばない。バッファは次の `step()` で入れ替わるため、保持せず毎回取得すること。
   */
  forEachVisibleChunk(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    visitor: (chunk: ChunkView) => void,
  ): void {
    if (this.alivePopulation === 0) return;
    if (!(maxX >= 0 && maxY >= 0 && minX < this.width && minY < this.height)) return;
    visitor({
      cx: 0,
      cy: 0,
      originX: 0,
      originY: 0,
      width: this.width,
      height: this.height,
      alive: this.current.alive,
      color: this.current.color,
      rule: this.current.rule,
      version: this.version,
    });
  }

  /** 全生存セルを `(y, x)` 昇順で列挙する。 */
  forEachAliveCell(visitor: (x: number, y: number, color: number, rule: number) => void): void {
    const { alive, color, rule } = this.current;
    for (let y = 0, i = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++, i++) {
        if (alive[i] === 1) visitor(x, y, color[i] as number, rule[i] as number);
      }
    }
  }

  private contains(x: number, y: number): boolean {
    return (
      Number.isInteger(x) &&
      Number.isInteger(y) &&
      x >= 0 &&
      y >= 0 &&
      x < this.width &&
      y < this.height
    );
  }

  private stepOnce(): void {
    const { width, height, innerOffsets } = this;
    let population = 0;
    for (let y = 0; y < height; y++) {
      const row = y * width;
      if (y === 0 || y === height - 1) {
        for (let x = 0; x < width; x++) population += this.updateEdgeCell(x, y);
        continue;
      }
      population += this.updateEdgeCell(0, y);
      for (let x = 1; x < width - 1; x++) {
        population += this.updateCell(row + x, x, y, innerOffsets, 8, row + x);
      }
      population += this.updateEdgeCell(width - 1, y);
    }

    const previous = this.current;
    this.current = this.next;
    this.next = previous;
    this.alivePopulation = population;
    this.steps++;
    this.version++;
  }

  /** 外周セル：境界条件を適用した近傍インデックスを走査順に集めてから更新する。 */
  private updateEdgeCell(x: number, y: number): number {
    const { width, height, edgeNeighbors } = this;
    const torus = this.options.boundary === 'torus';
    let count = 0;
    for (let k = 0; k < 8; k++) {
      let nx = x + (NEIGHBOR_DX[k] as number);
      let ny = y + (NEIGHBOR_DY[k] as number);
      if (torus) {
        nx = (nx + width) % width;
        ny = (ny + height) % height;
      } else if (nx < 0 || ny < 0 || nx >= width || ny >= height) {
        continue;
      }
      edgeNeighbors[count++] = ny * width + nx;
    }
    return this.updateCell(y * width + x, x, y, edgeNeighbors, count, 0);
  }

  /**
   * 1 セルの次状態を `next` に書き込み、生存なら 1、死亡なら 0 を返す。
   * 近傍のインデックスは `base + neighbors[k]`（`k < neighborCount`、固定走査順）。
   */
  private updateCell(
    i: number,
    x: number,
    y: number,
    neighbors: Int32Array,
    neighborCount: number,
    base: number,
  ): number {
    const { current, next, options, aliveNeighbors } = this;
    let n = 0;
    for (let k = 0; k < neighborCount; k++) {
      const ni = base + (neighbors[k] as number);
      if (current.alive[ni] === 1) aliveNeighbors[n++] = ni;
    }

    if (current.alive[i] === 1) {
      const ownRule = current.rule[i] as number;
      let allowCount = allowsSurvival(ownRule, n) ? 1 : 0;
      for (let k = 0; k < n; k++) {
        if (allowsSurvival(current.rule[aliveNeighbors[k] as number] as number, n)) allowCount++;
      }
      if (aggregate(options.survivalMode, allowCount, n + 1)) {
        next.alive[i] = 1;
        next.color[i] = current.color[i] as number;
        next.rule[i] = ownRule;
        return 1;
      }
    } else if (n > 0) {
      const { parentColors, parentRules, birth } = this;
      let parentCount = 0;
      for (let k = 0; k < n; k++) {
        const ni = aliveNeighbors[k] as number;
        const rule = current.rule[ni] as number;
        if (allowsBirth(rule, n)) {
          parentColors[parentCount] = current.color[ni] as number;
          parentRules[parentCount] = rule;
          parentCount++;
        }
      }
      if (aggregate(options.birthMode, parentCount, n)) {
        resolveBirthAttributes(
          parentColors,
          parentRules,
          parentCount,
          options,
          this.steps,
          x,
          y,
          birth,
        );
        next.alive[i] = 1;
        next.color[i] = birth.color;
        next.rule[i] = birth.rule;
        return 1;
      }
    }

    next.alive[i] = 0;
    next.color[i] = 0;
    next.rule[i] = 0;
    return 0;
  }
}
