import { NEIGHBOR_DX, NEIGHBOR_DY } from './shared';
import type { ChunkView } from './types';

export const CHUNK_SIZE = 32;
export const CHUNK_SHIFT = 5;
export const CHUNK_MASK = CHUNK_SIZE - 1;
export const CHUNK_CELLS = CHUNK_SIZE * CHUNK_SIZE;

export const INT32_MIN = -0x80000000;
export const INT32_MAX = 0x7fffffff;

/** int32 のセル座標を覆うチャンク座標の範囲。端はチャンク境界とちょうど一致する。 */
export const CHUNK_COORD_MIN = INT32_MIN >> CHUNK_SHIFT;
export const CHUNK_COORD_MAX = INT32_MAX >> CHUNK_SHIFT;

/** 無限ワールドのセル座標として有効か（int32 の整数）。 */
export function isWorldCoordinate(value: number): boolean {
  return (value | 0) === value;
}

/** int32 のセル座標 → チャンク座標（負の座標でも床除算になる）。 */
export function toChunkCoordinate(value: number): number {
  return value >> CHUNK_SHIFT;
}

/** int32 のセル座標 → チャンク内インデックス（`ly * 32 + lx`）。 */
export function toLocalIndex(x: number, y: number): number {
  return ((y & CHUNK_MASK) << CHUNK_SHIFT) | (x & CHUNK_MASK);
}

/** 進行方向 `delta` のチャンク端にあるローカル座標か（`0` なら常に真）。 */
function touches(local: number, delta: number): boolean {
  return delta === 0 || local === (delta < 0 ? 0 : CHUNK_MASK);
}

/**
 * セルごとの `borderMask` への寄与。ビット `k` は近傍走査順 `k` 番目の隣接チャンク
 * （NW, N, NE, W, E, SW, S, SE）に影響することを表し、内側のセルでは 0 になる。
 */
export const BORDER_BITS: Uint8Array = Uint8Array.from({ length: CHUNK_CELLS }, (_, i) => {
  let bits = 0;
  for (let k = 0; k < 8; k++) {
    if (
      touches(i & CHUNK_MASK, NEIGHBOR_DX[k] as number) &&
      touches(i >> CHUNK_SHIFT, NEIGHBOR_DY[k] as number)
    ) {
      bits |= 1 << k;
    }
  }
  return bits;
});

/** 外周 1 マスのセルのインデックス（昇順） */
export const EDGE_CELLS: Uint16Array = Uint16Array.from(
  Array.from({ length: CHUNK_CELLS }, (_, i) => i).filter((i) => BORDER_BITS[i] !== 0),
);

/** 32×32 の SoA チャンク。死亡セルの `color` / `rule` は常に 0 に保つ。 */
export class Chunk implements ChunkView {
  readonly width = CHUNK_SIZE;
  readonly height = CHUNK_SIZE;
  readonly alive: Uint8Array;
  readonly color: Uint32Array;
  readonly rule: Uint32Array;
  cx = 0;
  cy = 0;
  originX = 0;
  originY = 0;
  aliveCount = 0;
  /** 生存セルが接している隣接チャンクの方向（ビット割り当ては `BORDER_BITS`） */
  borderMask = 0;
  version = 0;

  constructor() {
    const buffer = new ArrayBuffer(CHUNK_CELLS * 9);
    this.color = new Uint32Array(buffer, 0, CHUNK_CELLS);
    this.rule = new Uint32Array(buffer, CHUNK_CELLS * 4, CHUNK_CELLS);
    this.alive = new Uint8Array(buffer, CHUNK_CELLS * 8, CHUNK_CELLS);
  }

  /** セルの削除後など、`borderMask` を外周から求め直す。 */
  refreshBorderMask(): void {
    let mask = 0;
    for (let e = 0; e < EDGE_CELLS.length; e++) {
      const i = EDGE_CELLS[e] as number;
      if (this.alive[i] === 1) mask |= BORDER_BITS[i] as number;
    }
    this.borderMask = mask;
  }
}

/** ステップごとのアロケーションを避けるためのチャンク再利用プール */
export class ChunkPool {
  private readonly chunks: Chunk[] = [];

  get size(): number {
    return this.chunks.length;
  }

  /** 全セルが死亡したチャンクを返す。 */
  acquire(cx: number, cy: number): Chunk {
    const chunk = this.chunks.pop() ?? new Chunk();
    chunk.cx = cx;
    chunk.cy = cy;
    chunk.originX = cx * CHUNK_SIZE;
    chunk.originY = cy * CHUNK_SIZE;
    return chunk;
  }

  /** 返却後のチャンクを参照してはならない。 */
  release(chunk: Chunk): void {
    if (chunk.aliveCount > 0) {
      chunk.alive.fill(0);
      chunk.color.fill(0);
      chunk.rule.fill(0);
      chunk.aliveCount = 0;
    }
    chunk.borderMask = 0;
    chunk.version = 0;
    this.chunks.push(chunk);
  }

  /** 保持数を `limit` 以下に減らし、余剰を GC に任せる。 */
  trim(limit: number): void {
    if (this.chunks.length > limit) this.chunks.length = limit;
  }
}
