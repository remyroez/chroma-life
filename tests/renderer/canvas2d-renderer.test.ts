import { describe, expect, it, vi } from 'vitest';
import { createWorldEngine, DEFAULT_RULE, formatHexColor } from '../../src/core';
import {
  Camera,
  Canvas2DRenderer,
  getRuleDisplayColor,
  type RenderOptions,
} from '../../src/renderer';

function setup(width: number, height: number, dpr: number) {
  const ctx = {
    fillStyle: '',
    globalAlpha: 1,
    lineWidth: 1,
    rect: vi.fn(),
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    fill: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    stroke: vi.fn(),
    strokeRect: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    createImageData: vi.fn((w: number, h: number) => ({
      width: w,
      height: h,
      data: new Uint8ClampedArray(4 * w * h),
    })),
    putImageData: vi.fn(),
  };
  const canvas = { style: {}, getContext: () => ctx } as unknown as HTMLCanvasElement;
  const renderer = new Canvas2DRenderer(canvas);
  renderer.resize(width, height, dpr);
  const engine = createWorldEngine({ width: 8, height: 8 });
  const pixel = (x: number, y: number) => {
    const image = ctx.putImageData.mock.lastCall?.[0] as ImageData;
    const index = (y * image.width + x) * 4;
    return [...image.data.slice(index, index + 4)];
  };
  return { ctx, renderer, engine, canvas, pixel };
}

const options: RenderOptions = { mode: 'color', showGrid: true, backgroundColor: 0x010203 };
const color = 0xd45109;
const rgba = (rgb: number) => [rgb >>> 16, (rgb >>> 8) & 255, rgb & 255, 255];

describe('Canvas2DRenderer', () => {
  it.each(['color', 'rule'] as const)(
    '%s は同じ物理倍率で矩形・ImageData・プレビューの位置と色が一致',
    (mode) => {
      const expected = mode === 'color' ? color : getRuleDisplayColor(DEFAULT_RULE);
      for (const dpr of [1, 2]) {
        const { renderer, engine, ctx, pixel } = setup(20 / dpr, 16 / dpr, dpr);
        const camera = new Camera(3.25, 3.75, 4 / dpr);
        engine.setCell(3, 3, color, DEFAULT_RULE);
        renderer.render(engine, camera, { ...options, mode });
        if (dpr === 1) {
          expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, 20, 16);
          expect(ctx.rect).toHaveBeenCalledWith(9, 5, 4, 4);
          expect(ctx.fillStyle).toBe(formatHexColor(expected).toLowerCase());
        } else {
          for (let y = 0; y < 16; y++)
            for (let x = 0; x < 20; x++) {
              const alive = x >= 9 && x < 13 && y >= 5 && y < 9;
              expect(pixel(x, y)).toEqual(rgba(alive ? expected : options.backgroundColor));
            }
        }
        renderer.drawPreview(camera, [[3, 3]], expected);
        expect(ctx.rect).toHaveBeenLastCalledWith(9, 5, 4, 4);
        expect(ctx.globalAlpha).toBe(0.45);
        expect(ctx.restore).toHaveBeenCalledOnce();
      }
    },
  );

  it('小数 DPR は丸め後の各軸のサイズに合わせ、外枠をセルの外に揃える', () => {
    const { renderer, engine, ctx, canvas } = setup(17, 15, 1.5);
    expect([canvas.width, canvas.height]).toEqual([26, 23]);
    const camera = new Camera(4, 4, 3);
    engine.setCell(1, 2, color, DEFAULT_RULE);
    renderer.render(engine, camera, { ...options, finiteBounds: { width: 8, height: 8 } });
    expect(ctx.rect).toHaveBeenCalledWith(-1, 2, 5, 5);
    expect(ctx.strokeRect).toHaveBeenCalledWith(-6, -8, 38, 39);
  });

  it('縮小時もビューポート右下の 1px 未満のセルを拾い、再描画で消去できる', () => {
    const { renderer, engine, pixel, ctx } = setup(2, 2, 1);
    const camera = new Camera(4, 4, 0.25);
    engine.setCell(7, 7, color, DEFAULT_RULE);
    renderer.render(engine, camera, options);
    expect(pixel(1, 1)).toEqual(rgba(color));
    renderer.drawPreview(camera, [[7, 7]], color);
    expect(ctx.rect).toHaveBeenCalledWith(1, 1, 1, 1);
    engine.clear();
    renderer.render(engine, camera, options);
    expect(pixel(1, 1)).toEqual(rgba(options.backgroundColor));
    expect(ctx.createImageData).toHaveBeenCalledOnce();
    renderer.resize(3, 4, 2);
    renderer.render(engine, camera, options);
    expect(ctx.createImageData).toHaveBeenLastCalledWith(6, 8);
  });

  it('画面の四辺では可視部分のみ書き込み、改行をまたいで漏れない', () => {
    const { renderer, engine, pixel } = setup(4, 4, 1);
    engine.setCell(0, 0, color, DEFAULT_RULE);
    engine.setCell(2, 2, color, DEFAULT_RULE);
    renderer.render(engine, new Camera(1.5, 1.5, 2), options);
    expect(pixel(0, 0)).toEqual(rgba(color));
    expect(pixel(3, 3)).toEqual(rgba(color));
    expect(pixel(3, 0)).toEqual(rgba(options.backgroundColor));
    expect(pixel(0, 3)).toEqual(rgba(options.backgroundColor));
  });

  it('グリッドは CSS 6px から、有限ワールド内のみ、オフにしても外枠を維持', () => {
    const { renderer, engine, ctx } = setup(60, 60, 2);
    const camera = new Camera(4, 4, 5.99);
    const finite = { ...options, finiteBounds: { width: 8, height: 8 } };
    renderer.render(engine, camera, finite);
    expect(ctx.stroke).not.toHaveBeenCalled();
    camera.cellSize = 6;
    renderer.render(engine, camera, finite);
    expect(ctx.moveTo).toHaveBeenCalledTimes(18);
    expect(ctx.moveTo).toHaveBeenCalledWith(12.5, 12);
    expect(ctx.lineTo).toHaveBeenCalledWith(12.5, 108);
    renderer.render(engine, camera, { ...finite, showGrid: false });
    expect(ctx.stroke).toHaveBeenCalledOnce();
    expect(ctx.strokeRect).toHaveBeenCalledTimes(3);
  });
});
