import type { ChunkView, WorldEngine } from '../core';
import { getRuleDisplayColor } from './rule-color';
import type { Camera, RenderOptions, WorldRenderer } from './types';

/** これ以上のセルサイズ（CSS px）では `fillRect`、未満では `ImageData` で描画する */
const FILL_RECT_MIN_CELL_SIZE = 3;
const GRID_MIN_CELL_SIZE = 6;
const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

/** 0x00RRGGBB → `ImageData` の Uint32 表現（不透明） */
function toPixel(color: number): number {
  const r = (color >>> 16) & 0xff;
  const g = (color >>> 8) & 0xff;
  const b = color & 0xff;
  return (
    (LITTLE_ENDIAN
      ? (0xff << 24) | (b << 16) | (g << 8) | r
      : (r << 24) | (g << 16) | (b << 8) | 0xff) >>> 0
  );
}

function toCss(color: number): string {
  return `#${(color & 0xffffff).toString(16).padStart(6, '0')}`;
}

/** 物理サイズは軸ごとに整数化されるため、実際のバッファ寸法で変換する。 */
function axis(center: number, cellSize: number, cssSize: number, pixels: number) {
  const scale = (cellSize * pixels) / cssSize;
  const edge = (value: number) => Math.round((value - center) * scale + pixels / 2);
  // 1px 未満ではセル中心を含むピクセルを採用し、右端・下端での欠落を防ぐ。
  const start =
    scale >= 1 ? edge : (value: number) => Math.floor((value + 0.5 - center) * scale + pixels / 2);
  return { edge, start };
}

export class Canvas2DRenderer implements WorldRenderer {
  readonly backend = 'canvas2d';

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private width = 0;
  private height = 0;
  private dpr = 1;
  private image: ImageData | null = null;
  /** 色ごとの矩形バッチ（[x, y, w, h, ...]）。配列はフレーム間で再利用する */
  private readonly batches = new Map<number, number[]>();

  constructor(canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas2D コンテキストを取得できません');
    this.canvas = canvas;
    this.ctx = ctx;
  }

  resize(width: number, height: number, dpr: number): void {
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.image = null;
  }

  render(engine: WorldEngine, camera: Camera, options: RenderOptions): void {
    if (this.width <= 0 || this.height <= 0) return;
    if (camera.cellSize >= FILL_RECT_MIN_CELL_SIZE) {
      this.renderRects(engine, camera, options);
    } else {
      this.renderPixels(engine, camera, options);
    }
    if (options.showGrid && camera.cellSize >= GRID_MIN_CELL_SIZE) {
      this.renderGrid(camera, options);
    }
    if (options.finiteBounds) this.renderBounds(camera, options.finiteBounds);
  }

  /** 配置・ブラシ位置の半透明プレビュー。`cells` はワールドのセル座標。 */
  drawPreview(
    camera: Camera,
    cells: readonly (readonly [number, number])[],
    color: number,
    alpha = 0.45,
  ): void {
    const { ctx } = this;
    if (this.width <= 0 || this.height <= 0) return;
    const { x: horizontal, y: vertical } = this.transform(camera);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = toCss(color);
    ctx.beginPath();
    for (const [x, y] of cells) {
      const px = horizontal.start(x);
      const py = vertical.start(y);
      ctx.rect(
        px,
        py,
        Math.max(1, horizontal.edge(x + 1) - px),
        Math.max(1, vertical.edge(y + 1) - py),
      );
    }
    ctx.fill();
    ctx.restore();
  }

  dispose(): void {
    this.batches.clear();
    this.image = null;
  }

  private transform(camera: Camera) {
    return {
      x: axis(camera.x, camera.cellSize, this.width, this.canvas.width),
      y: axis(camera.y, camera.cellSize, this.height, this.canvas.height),
    };
  }

  /** 可視範囲の生存セルを列挙し、物理ピクセル矩形と表示色を渡す。 */
  private forEachVisibleCell(
    engine: WorldEngine,
    camera: Camera,
    mode: RenderOptions['mode'],
    visit: (x: number, y: number, w: number, h: number, color: number) => void,
  ): void {
    const bounds = camera.getVisibleWorldBounds(this.width, this.height);
    const { x: horizontal, y: vertical } = this.transform(camera);
    const minX = Math.floor(bounds.minX);
    const minY = Math.floor(bounds.minY);
    const maxX = Math.ceil(bounds.maxX) - 1;
    const maxY = Math.ceil(bounds.maxY) - 1;

    engine.forEachVisibleChunk(minX, minY, maxX, maxY, (chunk: ChunkView) => {
      const x0 = Math.max(0, minX - chunk.originX);
      const y0 = Math.max(0, minY - chunk.originY);
      const x1 = Math.min(chunk.width - 1, maxX - chunk.originX);
      const y1 = Math.min(chunk.height - 1, maxY - chunk.originY);
      const source = mode === 'rule' ? chunk.rule : chunk.color;
      for (let ly = y0; ly <= y1; ly++) {
        const row = ly * chunk.width;
        const wy = chunk.originY + ly;
        const py = vertical.start(wy);
        const ph = Math.max(1, vertical.edge(wy + 1) - py);
        for (let lx = x0; lx <= x1; lx++) {
          if (chunk.alive[row + lx] !== 1) continue;
          const wx = chunk.originX + lx;
          const px = horizontal.start(wx);
          const pw = Math.max(1, horizontal.edge(wx + 1) - px);
          const value = source[row + lx] as number;
          visit(px, py, pw, ph, mode === 'rule' ? getRuleDisplayColor(value) : value);
        }
      }
    });
  }

  private renderRects(engine: WorldEngine, camera: Camera, options: RenderOptions): void {
    const { ctx, batches } = this;
    ctx.fillStyle = toCss(options.backgroundColor);
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

    // 色の種類が非常に多い場合にマップが肥大化し続けないようにする
    if (batches.size > 512) batches.clear();
    for (const rects of batches.values()) rects.length = 0;

    this.forEachVisibleCell(engine, camera, options.mode, (x, y, w, h, color) => {
      let rects = batches.get(color);
      if (!rects) {
        rects = [];
        batches.set(color, rects);
      }
      rects.push(x, y, w, h);
    });

    for (const [color, rects] of batches) {
      if (rects.length === 0) continue;
      ctx.fillStyle = toCss(color);
      ctx.beginPath();
      for (let i = 0; i < rects.length; i += 4) {
        ctx.rect(rects[i] ?? 0, rects[i + 1] ?? 0, rects[i + 2] ?? 0, rects[i + 3] ?? 0);
      }
      ctx.fill();
    }
  }

  /** ビューポート大の `ImageData` へ直接書き込む。同一ピクセルでは最後の生存セルを採用する。 */
  private renderPixels(engine: WorldEngine, camera: Camera, options: RenderOptions): void {
    const width = this.canvas.width;
    const height = this.canvas.height;
    this.image ??= this.ctx.createImageData(width, height);
    const pixels = new Uint32Array(this.image.data.buffer);
    pixels.fill(toPixel(options.backgroundColor));

    this.forEachVisibleCell(engine, camera, options.mode, (x, y, w, h, color) => {
      const left = Math.max(0, x);
      const right = Math.min(width, x + w);
      if (left >= right) return;
      const pixel = toPixel(color);
      for (let py = Math.max(0, y); py < Math.min(height, y + h); py++) {
        pixels.fill(pixel, py * width + left, py * width + right);
      }
    });
    this.ctx.putImageData(this.image, 0, 0);
  }

  private renderGrid(camera: Camera, options: RenderOptions): void {
    const { ctx } = this;
    const t = this.transform(camera);
    const bounds = camera.getVisibleWorldBounds(this.width, this.height);
    let minX = Math.floor(bounds.minX);
    let minY = Math.floor(bounds.minY);
    let maxX = Math.ceil(bounds.maxX);
    let maxY = Math.ceil(bounds.maxY);
    if (options.finiteBounds) {
      minX = Math.max(0, minX);
      minY = Math.max(0, minY);
      maxX = Math.min(options.finiteBounds.width, maxX);
      maxY = Math.min(options.finiteBounds.height, maxY);
    }
    if (minX > maxX || minY > maxY) return;

    const top = t.y.edge(minY);
    const bottom = t.y.edge(maxY);
    const left = t.x.edge(minX);
    const right = t.x.edge(maxX);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = minX; x <= maxX; x++) {
      const px = t.x.edge(x) + 0.5;
      ctx.moveTo(px, top);
      ctx.lineTo(px, bottom);
    }
    for (let y = minY; y <= maxY; y++) {
      const py = t.y.edge(y) + 0.5;
      ctx.moveTo(left, py);
      ctx.lineTo(right, py);
    }
    ctx.stroke();
  }

  private renderBounds(camera: Camera, size: { width: number; height: number }): void {
    const { ctx } = this;
    const t = this.transform(camera);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
    ctx.lineWidth = Math.max(1, Math.round(this.dpr));
    const line = ctx.lineWidth;
    const left = t.x.edge(0);
    const top = t.y.edge(0);
    ctx.strokeRect(
      left - line / 2,
      top - line / 2,
      t.x.edge(size.width) - left + line,
      t.y.edge(size.height) - top + line,
    );
  }
}
