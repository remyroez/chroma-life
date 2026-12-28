// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as renderer from '../../src/renderer';
import { ToolPalette } from '../../src/ui/components/ToolPalette';
import { ViewportCanvas } from '../../src/ui/components/ViewportCanvas';
import { ControllerContext } from '../../src/ui/controller/context';
import { SimulationController } from '../../src/ui/controller/controller';

let controller: SimulationController;
let unmount: () => void;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  // WebGL2 のない環境
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((type: string) =>
    type === '2d' ? {} : null) as never);
  controller = new SimulationController();
  const root = createRoot(document.body);
  act(() =>
    root.render(
      createElement(
        ControllerContext.Provider,
        { value: controller },
        createElement(ViewportCanvas),
        createElement(ToolPalette),
      ),
    ),
  );
  unmount = () => act(() => root.unmount());
});

afterEach(() => {
  unmount();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('使用中の描画方式とフォールバックを表示し、方式を変えると新しい canvas に接続する', () => {
  const button = (label: string) =>
    [...document.querySelectorAll('button')].find((b) => b.textContent === label);
  const before = document.querySelector('canvas');
  expect(button('Canvas2D')?.getAttribute('aria-pressed')).toBe('true');
  expect(button('WebGL2')?.getAttribute('aria-pressed')).toBe('false');
  expect(document.body.textContent).toContain('WebGL2 を利用できないため');

  act(() => button('Canvas2D')?.click());
  expect(document.querySelectorAll('canvas')).toHaveLength(1);
  expect(document.querySelector('canvas')).not.toBe(before);
  expect(controller.ui.getSnapshot().activeBackend).toBe('canvas2d');
  expect(document.body.textContent).not.toContain('WebGL2 を利用できないため');
});

it('描画方式の往復でプレビューと入力を維持し、旧 canvas の復元リスナーを外す', () => {
  const initial = document.querySelector('canvas') as HTMLCanvasElement;
  const container = initial.parentElement as HTMLElement;
  Object.defineProperties(container, { clientWidth: { value: 816 }, clientHeight: { value: 560 } });
  const preview = vi.fn();
  const dispose = vi.fn();
  vi.spyOn(renderer, 'createWorldRenderer').mockImplementation((_, backend = 'webgl2') => ({
    backend,
    resize: vi.fn(),
    render: vi.fn(),
    drawPreview: preview,
    dispose,
  }));
  act(() => controller.setPreferredBackend('canvas2d'));
  const move = (x: number) => {
    const canvas = document.querySelector('canvas') as HTMLCanvasElement;
    canvas.dispatchEvent(
      new MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: 280 }),
    );
  };
  move(408);
  const pointer = vi.spyOn(controller, 'setPointer');
  for (const backend of ['webgl2', 'canvas2d'] as const) {
    const old = document.querySelector('canvas') as HTMLCanvasElement;
    const remove = vi.spyOn(old, 'removeEventListener');
    const hover = controller.hover.getSnapshot().cell;
    expect(hover).toMatchObject({ x: 48, y: 32 });
    preview.mockClear();
    act(() => controller.setPreferredBackend(backend));
    expect(remove).toHaveBeenCalledWith('webglcontextrestored', expect.any(Function));
    expect(controller.ui.getSnapshot().activeBackend).toBe(backend);
    expect(document.querySelector('canvas')).not.toBe(old);
    expect(controller.hover.getSnapshot().cell).toEqual(hover);
    expect(preview.mock.lastCall?.[1]).toEqual([[48, 32]]);
    pointer.mockClear();
    move(416);
    expect(pointer).toHaveBeenCalledOnce();
    expect(controller.hover.getSnapshot().cell).toMatchObject({ x: 49, y: 32 });
    move(408);
  }
  expect(dispose).toHaveBeenCalledTimes(2);
});
