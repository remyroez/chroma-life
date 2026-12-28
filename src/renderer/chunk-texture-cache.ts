import { CHUNK_SIZE, type ChunkView } from '../core';
import { getRuleDisplayColor } from './rule-color';
import { toPixel } from './screen';
import type { RenderMode } from './types';

/** 32×32 チャンクをまとめるアトラスの一辺（1024 = 32×32 チャンク分） */
const ATLAS_SIZE = 1024;
/** チャンク単位（32 セル）が 1 テクセルになるまでのミップ段数 */
const MIP_LEVELS = 6;
export const MAX_LOD = MIP_LEVELS - 1;
/** このフレーム数を超えて参照されないチャンクを破棄する */
export const UNUSED_FRAME_LIMIT = 120;
const EVICTION_INTERVAL = 30;

/**
 * 同じ大きさのスロットに区切った 1 枚のテクスチャ。`bytes` は GPU 側と同じ内容の写しで、
 * 変更された複数のスロットを行ごとに 1 回の転送へまとめるために保持する。
 */
export interface TexturePage {
  readonly texture: WebGLTexture;
  readonly width: number;
  readonly height: number;
  readonly slotWidth: number;
  readonly slotHeight: number;
  readonly bytes: Uint8Array;
  readonly pixels: Uint32Array;
  readonly freeSlots: number[];
  readonly capacity: number;
  /** 未転送のスロット範囲（スロット行 → [最小列, 最大列]） */
  readonly dirtyRows: Map<number, [first: number, last: number]>;
  mipsStale: boolean;
  /** 今フレームで描画するインスタンスの頂点属性 */
  readonly instances: number[];
}

export interface TextureTile {
  readonly page: TexturePage;
  readonly slot: number;
  /** スロット左上のテクセル座標 */
  readonly x: number;
  readonly y: number;
  version: number;
  mode: RenderMode;
  lastFrame: number;
}

/** `ChunkView` の内容を GPU テクスチャへ同期する。変化のないチャンクは転送しない。 */
export class ChunkTextureCache {
  readonly pages = new Set<TexturePage>();
  private readonly gl: WebGL2RenderingContext;
  /** `cy -> cx -> TextureTile` */
  private readonly tiles = new Map<number, Map<number, TextureTile>>();
  private frame = 0;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
  }

  beginFrame(): void {
    this.frame++;
    for (const page of this.pages) page.instances.length = 0;
  }

  /** `chunk` に対応するタイルを返す。内容が変わっていれば書き込み、`flush` 時に転送する。 */
  sync(chunk: ChunkView, mode: RenderMode): TextureTile {
    let row = this.tiles.get(chunk.cy);
    if (!row) {
      row = new Map();
      this.tiles.set(chunk.cy, row);
    }
    let tile = row.get(chunk.cx);
    if (!tile) {
      tile = this.allocate(chunk);
      row.set(chunk.cx, tile);
    }
    tile.lastFrame = this.frame;
    if (tile.version !== chunk.version || tile.mode !== mode) {
      tile.version = chunk.version;
      tile.mode = mode;
      this.write(tile, chunk);
    }
    return tile;
  }

  /** `page` をバインドし、変更されたスロットだけを転送する。 */
  flush(page: TexturePage, needsMips: boolean): void {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, page.texture);
    if (page.dirtyRows.size > 0) {
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, page.width);
      for (const [row, [first, last]] of page.dirtyRows) {
        const x = first * page.slotWidth;
        const y = row * page.slotHeight;
        gl.texSubImage2D(
          gl.TEXTURE_2D,
          0,
          x,
          y,
          (last - first + 1) * page.slotWidth,
          page.slotHeight,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          page.bytes,
          (y * page.width + x) * 4,
        );
      }
      page.dirtyRows.clear();
      page.mipsStale = true;
    }
    if (needsMips && page.mipsStale) {
      gl.generateMipmap(gl.TEXTURE_2D);
      page.mipsStale = false;
    }
  }

  /** しばらく参照されていないタイルを破棄し、空になったテクスチャを削除する。 */
  evictUnused(): void {
    if (this.frame % EVICTION_INTERVAL !== 0) return;
    for (const [cy, row] of this.tiles) {
      for (const [cx, tile] of row) {
        if (this.frame - tile.lastFrame <= UNUSED_FRAME_LIMIT) continue;
        row.delete(cx);
        tile.page.freeSlots.push(tile.slot);
        if (tile.page.freeSlots.length === tile.page.capacity) this.deletePage(tile.page);
      }
      if (row.size === 0) this.tiles.delete(cy);
    }
  }

  /** すべてのテクスチャを削除する。 */
  clear(): void {
    for (const page of this.pages) this.deletePage(page);
    this.tiles.clear();
  }

  private deletePage(page: TexturePage): void {
    this.gl.deleteTexture(page.texture);
    this.pages.delete(page);
  }

  private allocate(chunk: ChunkView): TextureTile {
    let page: TexturePage | undefined;
    if (chunk.width === CHUNK_SIZE && chunk.height === CHUNK_SIZE) {
      for (const candidate of this.pages) {
        if (candidate.capacity > 1 && candidate.freeSlots.length > 0) {
          page = candidate;
          break;
        }
      }
      page ??= this.createPage(ATLAS_SIZE, ATLAS_SIZE, CHUNK_SIZE, CHUNK_SIZE);
    } else {
      // 端数セルがミップから漏れないよう、寸法を 32 の倍数に切り上げる（余白は透明のまま）
      const width = Math.ceil(chunk.width / CHUNK_SIZE) * CHUNK_SIZE;
      const height = Math.ceil(chunk.height / CHUNK_SIZE) * CHUNK_SIZE;
      page = this.createPage(width, height, width, height);
    }
    const slot = page.freeSlots.pop() as number;
    const columns = page.width / page.slotWidth;
    return {
      page,
      slot,
      x: (slot % columns) * page.slotWidth,
      y: Math.floor(slot / columns) * page.slotHeight,
      version: Number.NaN,
      mode: 'color',
      lastFrame: this.frame,
    };
  }

  private createPage(
    width: number,
    height: number,
    slotWidth: number,
    slotHeight: number,
  ): TexturePage {
    const { gl } = this;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, MIP_LEVELS, gl.RGBA8, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const pixels = new Uint32Array(width * height);
    const capacity = (width / slotWidth) * (height / slotHeight);
    const page: TexturePage = {
      texture,
      width,
      height,
      slotWidth,
      slotHeight,
      bytes: new Uint8Array(pixels.buffer),
      pixels,
      // 末尾から取り出すため、降順に並べて先頭のスロットから使う
      freeSlots: Array.from({ length: capacity }, (_, i) => capacity - 1 - i),
      capacity,
      dirtyRows: new Map(),
      mipsStale: true,
      instances: [],
    };
    this.pages.add(page);
    return page;
  }

  private write(tile: TextureTile, chunk: ChunkView): void {
    const { page } = tile;
    const { alive, width, height } = chunk;
    const source = tile.mode === 'rule' ? chunk.rule : chunk.color;
    // 同じ値が続くことが多いため、直前の変換結果を使い回す
    let lastValue = -1;
    let lastPixel = 0;
    for (let ly = 0, i = 0; ly < height; ly++) {
      let target = (tile.y + ly) * page.width + tile.x;
      for (let lx = 0; lx < width; lx++, i++, target++) {
        if (alive[i] !== 1) {
          page.pixels[target] = 0;
          continue;
        }
        const value = source[i] as number;
        if (value !== lastValue) {
          lastValue = value;
          lastPixel = toPixel(tile.mode === 'rule' ? getRuleDisplayColor(value) : value);
        }
        page.pixels[target] = lastPixel;
      }
    }

    const column = tile.x / page.slotWidth;
    const row = tile.y / page.slotHeight;
    const dirty = page.dirtyRows.get(row);
    if (dirty) {
      dirty[0] = Math.min(dirty[0], column);
      dirty[1] = Math.max(dirty[1], column);
    } else {
      page.dirtyRows.set(row, [column, column]);
    }
  }
}
