import type { Camera as CameraState } from './types';

export const MIN_CELL_SIZE = 0.25;
export const MAX_CELL_SIZE = 48;
export const DEFAULT_CELL_SIZE = 8;

export interface Point {
  x: number;
  y: number;
}

export interface WorldPoint extends Point {
  /** `Math.floor` したセル整数座標 */
  cellX: number;
  cellY: number;
}

export interface WorldBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function clampCellSize(cellSize: number): number {
  return Math.min(MAX_CELL_SIZE, Math.max(MIN_CELL_SIZE, cellSize));
}

// 逆変換の丸め誤差だけで整数境界のひとつ前のセルを拾わないようにする。
function worldAxis(center: number, screen: number, extent: number, size: number): number {
  const value = center + (screen - extent / 2) / size;
  const nearest = Math.round(value);
  const tolerance = Number.EPSILON * (Math.abs(center) + (Math.abs(screen) + extent) / size);
  return Math.abs(value - nearest) <= tolerance ? nearest || 0 : value;
}

/** スクリーン座標はビューポート左上原点の CSS px。 */
export class Camera implements CameraState {
  x: number;
  y: number;
  cellSize: number;

  constructor(x = 0, y = 0, cellSize = DEFAULT_CELL_SIZE) {
    this.x = x;
    this.y = y;
    this.cellSize = clampCellSize(cellSize);
  }

  screenToWorld(sx: number, sy: number, vpWidth: number, vpHeight: number): WorldPoint {
    const x = worldAxis(this.x, sx, vpWidth, this.cellSize);
    const y = worldAxis(this.y, sy, vpHeight, this.cellSize);
    return { x, y, cellX: Math.floor(x), cellY: Math.floor(y) };
  }

  worldToScreen(wx: number, wy: number, vpWidth: number, vpHeight: number): Point {
    return {
      x: (wx - this.x) * this.cellSize + vpWidth / 2,
      y: (wy - this.y) * this.cellSize + vpHeight / 2,
    };
  }

  getVisibleWorldBounds(vpWidth: number, vpHeight: number): WorldBounds {
    const halfW = vpWidth / 2 / this.cellSize;
    const halfH = vpHeight / 2 / this.cellSize;
    return {
      minX: this.x - halfW,
      minY: this.y - halfH,
      maxX: this.x + halfW,
      maxY: this.y + halfH,
    };
  }

  /** ドラッグ量（CSS px）だけ盤面を指に追従させて動かす。 */
  panByScreenDelta(dx: number, dy: number): void {
    this.x -= dx / this.cellSize;
    this.y -= dy / this.cellSize;
  }

  /** `(sx, sy)` 直下のワールド座標を固定したまま倍率を `factor` 倍する。 */
  zoomAtScreenPoint(
    factor: number,
    sx: number,
    sy: number,
    vpWidth: number,
    vpHeight: number,
  ): void {
    const size = clampCellSize(this.cellSize * factor);
    if (size === this.cellSize || Number.isNaN(size)) return;
    const anchor = this.screenToWorld(sx, sy, vpWidth, vpHeight);
    this.cellSize = size;
    this.x = anchor.x - (sx - vpWidth / 2) / this.cellSize;
    this.y = anchor.y - (sy - vpHeight / 2) / this.cellSize;
  }

  /** 有限ワールド全体が中央に収まるようにする。`padding` は各辺の余白（CSS px）。 */
  fitFiniteWorld(
    worldWidth: number,
    worldHeight: number,
    vpWidth: number,
    vpHeight: number,
    padding = 24,
  ): void {
    this.fitBounds(
      { minX: 0, minY: 0, maxX: worldWidth, maxY: worldHeight },
      vpWidth,
      vpHeight,
      padding,
    );
  }

  /** 矩形（`maxX` / `maxY` は右端・下端のセルの外側の辺）が中央に収まるようにする。 */
  fitBounds(bounds: WorldBounds, vpWidth: number, vpHeight: number, padding = 24): void {
    this.x = (bounds.minX + bounds.maxX) / 2;
    this.y = (bounds.minY + bounds.maxY) / 2;
    this.cellSize = clampCellSize(
      Math.min(
        Math.max(1, vpWidth - padding * 2) / (bounds.maxX - bounds.minX),
        Math.max(1, vpHeight - padding * 2) / (bounds.maxY - bounds.minY),
      ),
    );
  }

  /** ワールド座標 `(x, y)` を標準倍率で中央に表示する。 */
  centerOn(x: number, y: number): void {
    this.x = x;
    this.y = y;
    this.cellSize = DEFAULT_CELL_SIZE;
  }
}
