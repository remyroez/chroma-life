import type { CellSnapshot } from '../../core';

export const HISTORY_LIMIT = 50;

export interface CellChange {
  readonly x: number;
  readonly y: number;
  readonly before: CellSnapshot;
  readonly after: CellSnapshot;
}

/** 1 回の操作分の差分。`step` はクリアのように世代数も変える操作でのみ持つ。 */
export interface Patch {
  readonly cells: readonly CellChange[] | UniformChanges;
  readonly step?: { readonly before: number; readonly after: number };
}

function isSameCell(a: CellSnapshot, b: CellSnapshot): boolean {
  return a.alive === b.alive && a.color === b.color && a.rule === b.rule;
}

/**
 * クリア・RLE 直接配置は座標が重複せず、変更後の値も全セル共通。
 * 変更前だけを [x, y, color (死亡は -1), rule] の 16 bytes/セルで保存する。
 */
export class UniformChanges implements Iterable<CellChange> {
  private data: Int32Array;
  private used = 0;
  private readonly after: CellSnapshot;

  constructor(capacity: number, after: CellSnapshot) {
    this.data = new Int32Array(capacity * 4);
    this.after = after;
  }

  add(x: number, y: number, before: CellSnapshot): void {
    if (isSameCell(before, this.after)) return;
    if (this.used === this.data.length) throw new RangeError('セル差分の容量を超えています');
    this.data[this.used++] = x;
    this.data[this.used++] = y;
    this.data[this.used++] = before.alive ? before.color : -1;
    this.data[this.used++] = before.rule;
  }

  get length(): number {
    return this.used / 4;
  }

  compact(): void {
    if (this.used < this.data.length) this.data = this.data.slice(0, this.used);
  }

  *[Symbol.iterator](): Iterator<CellChange> {
    for (let i = 0; i < this.used; i += 4) {
      const x = this.data[i] as number;
      const y = this.data[i + 1] as number;
      const color = this.data[i + 2] as number;
      const rule = this.data[i + 3] as number;
      const before = { alive: color !== -1, color: color === -1 ? 0 : color, rule };
      yield { x, y, before, after: this.after };
    }
  }
}

/** セル差分パッチ方式の Undo / Redo スタック。盤面全体のコピーは持たない。 */
export class History {
  private readonly undoStack: Patch[] = [];
  private redoStack: Patch[] = [];
  private readonly pending = new Map<string, CellChange>();
  private pendingStep: Patch['step'];

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** 未確定パッチへ変更を追加する。同じ座標は最初の `before` と最後の `after` に統合する。 */
  record(x: number, y: number, before: CellSnapshot, after: CellSnapshot): void {
    if (isSameCell(before, after)) return;
    const key = `${x},${y}`;
    const first = this.pending.get(key);
    if (first && isSameCell(first.before, after)) this.pending.delete(key);
    else this.pending.set(key, { x, y, before: first ? first.before : before, after });
  }

  recordStep(before: number, after: number): void {
    this.pendingStep = { before: this.pendingStep?.before ?? before, after };
  }

  /** 未確定パッチを確定する。実質的な変化がなければ何も積まない。 */
  commit(batch?: UniformChanges): void {
    if (batch && this.pending.size) throw new Error('先にストロークを確定してください');
    const cells = batch ?? Array.from(this.pending.values());
    batch?.compact();
    const step =
      this.pendingStep && this.pendingStep.before !== this.pendingStep.after
        ? this.pendingStep
        : undefined;
    this.pending.clear();
    this.pendingStep = undefined;
    if (cells.length === 0 && !step) return;
    this.undoStack.push(step ? { cells, step } : { cells });
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
    this.redoStack = [];
  }

  /** 取り消すパッチを返す。適用（`before` へ戻す）は呼び出し側の責務。 */
  undo(): Patch | undefined {
    const patch = this.undoStack.pop();
    if (patch) this.redoStack.push(patch);
    return patch;
  }

  /** やり直すパッチを返す。適用（`after` にする）は呼び出し側の責務。 */
  redo(): Patch | undefined {
    const patch = this.redoStack.pop();
    if (patch) this.undoStack.push(patch);
    return patch;
  }

  clear(): void {
    this.undoStack.length = 0;
    this.redoStack = [];
    this.pending.clear();
    this.pendingStep = undefined;
  }
}
