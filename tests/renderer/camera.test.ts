import { describe, expect, it } from 'vitest';
import { Camera, MAX_CELL_SIZE, MIN_CELL_SIZE } from '../../src/renderer/camera';

describe('Camera', () => {
  it('小数倍率・奇数ビューポートで負の整数境界と小数位置を往復する', () => {
    const camera = new Camera(3.1, -3.1, 2.7);
    for (const n of [-10, -5, -1.0000001, -0.25, 0, 1, 5, 6.125]) {
      const p = camera.worldToScreen(n, -n, 201, 137);
      const w = camera.screenToWorld(p.x, p.y, 201, 137);
      expect(w.x).toBeCloseTo(n, 12);
      expect(w.y).toBeCloseTo(-n, 12);
      expect([w.cellX, w.cellY]).toEqual([Math.floor(n), Math.floor(-n) || 0]);
    }
  });

  it('上限・下限へのズームでも整数境界上のセルを変えない', () => {
    const camera = new Camera(14.25, -11.25, 8);
    for (const [factor, size] of [
      [100, 48],
      [100, 48],
      [0.001, 0.25],
      [0.1, 0.25],
    ] as const) {
      camera.zoomAtScreenPoint(factor, 2, 198, 200, 200);
      expect(camera.cellSize).toBe(size);
      expect(camera.screenToWorld(2, 198, 200, 200)).toEqual({ x: 2, y: 1, cellX: 2, cellY: 1 });
    }
  });

  it('負の小数座標でも表示範囲が四隅に一致する', () => {
    const camera = new Camera(-11.75, 3.25, 4);
    expect(camera.getVisibleWorldBounds(19, 13)).toEqual({
      minX: -14.125,
      minY: 1.625,
      maxX: -9.375,
      maxY: 4.875,
    });
  });
  it('スクリーン座標とワールド座標を往復できる（負座標は floor）', () => {
    const camera = new Camera(3, -2, 10);
    const world = camera.screenToWorld(0, 0, 100, 80);
    expect(world).toMatchObject({ x: -2, y: -6, cellX: -2, cellY: -6 });
    expect(camera.worldToScreen(world.x, world.y, 100, 80)).toEqual({ x: 0, y: 0 });
    expect(camera.screenToWorld(-1, -1, 100, 80).cellX).toBe(-3);
    expect(camera.getVisibleWorldBounds(100, 80)).toEqual({ minX: -2, minY: -6, maxX: 8, maxY: 2 });
  });

  it('パンは盤面がドラッグに追従する向きに動く', () => {
    const camera = new Camera(0, 0, 4);
    camera.panByScreenDelta(8, -4);
    expect([camera.x, camera.y]).toEqual([-2, 1]);
  });

  it('カーソル中心ズームでカーソル下のワールド座標が動かず、倍率は範囲内', () => {
    const camera = new Camera(10, 10, 8);
    const before = camera.screenToWorld(13, 57, 200, 100);
    for (const factor of [2.5, 0.01, 1000]) {
      camera.zoomAtScreenPoint(factor, 13, 57, 200, 100);
      const after = camera.screenToWorld(13, 57, 200, 100);
      expect(after.x).toBeCloseTo(before.x);
      expect(after.y).toBeCloseTo(before.y);
      expect(camera.cellSize).toBeGreaterThanOrEqual(MIN_CELL_SIZE);
      expect(camera.cellSize).toBeLessThanOrEqual(MAX_CELL_SIZE);
    }
  });

  it('有限ワールド全体を中央に収める', () => {
    const camera = new Camera();
    camera.fitFiniteWorld(100, 50, 420, 420, 10);
    expect([camera.x, camera.y, camera.cellSize]).toEqual([50, 25, 4]);
  });
});
