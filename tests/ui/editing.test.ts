import { describe, expect, it } from 'vitest';
import { brushCells, forEachLineCell } from '../../src/ui/controller/editing';

describe('editing', () => {
  it('Bresenham は両端を含み隙間がない', () => {
    const cells: [number, number][] = [];
    forEachLineCell(3, 1, -2, -1, (x, y) => cells.push([x, y]));
    expect(cells[0]).toEqual([3, 1]);
    expect(cells.at(-1)).toEqual([-2, -1]);
    for (let i = 1; i < cells.length; i++) {
      const [ax, ay] = cells[i - 1] as [number, number];
      const [bx, by] = cells[i] as [number, number];
      expect(Math.max(Math.abs(ax - bx), Math.abs(ay - by))).toBe(1);
    }
  });

  it('ブラシはサイズ分の正方形', () => {
    expect(brushCells(5, 5, 1)).toEqual([[5, 5]]);
    expect(brushCells(5, 5, 2)).toContainEqual([6, 6]);
    expect(brushCells(5, 5, 3)).toContainEqual([4, 4]);
    expect(brushCells(5, 5, 5)).toHaveLength(25);
  });
});
