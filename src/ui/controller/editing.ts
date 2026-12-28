export const BRUSH_SIZES = [1, 2, 3, 5] as const;
export type BrushSize = (typeof BRUSH_SIZES)[number];

/** 2 点を結ぶ線分上のセルを列挙する（両端を含む Bresenham）。 */
export function forEachLineCell(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  visit: (x: number, y: number) => void,
): void {
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let error = dx + dy;
  let x = x0;
  let y = y0;
  for (;;) {
    visit(x, y);
    if (x === x1 && y === y1) return;
    const doubled = 2 * error;
    if (doubled >= dy) {
      error += dy;
      x += sx;
    }
    if (doubled <= dx) {
      error += dx;
      y += sy;
    }
  }
}

/** `(x, y)` を中心（偶数サイズは右下寄り）とする正方ブラシのセル */
export function brushCells(x: number, y: number, size: number): [number, number][] {
  const start = -Math.floor((size - 1) / 2);
  const cells: [number, number][] = [];
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) cells.push([x + start + dx, y + start + dy]);
  }
  return cells;
}
