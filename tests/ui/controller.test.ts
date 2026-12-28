import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_RULE, parseRule } from '../../src/core';
import { Canvas2DRenderer, getRuleDisplayColor } from '../../src/renderer';
import { SimulationController } from '../../src/ui/controller/controller';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('奇数・偶数の再生成を往復しても中心セルと世代がずれず、はみ出たセルだけを破棄', () => {
  const controller = new SimulationController();
  controller.clear();
  controller.stepOnce();
  controller.setBrush({ brushColor: 0x123456, brushRule: parseRule('B2/S') });
  controller.stroke({ x: 48, y: 32 }, { x: 48, y: 32 });
  controller.stroke({ x: 0, y: 0 }, { x: 0, y: 0 });
  controller.resizeWorld(9, 9);
  controller.resizeWorld(8, 8);
  controller.resizeWorld(9, 9);
  controller.setHover({ x: 4, y: 4 });
  expect(controller.hover.getSnapshot().cell).toMatchObject({
    alive: true,
    color: 0x123456,
    rule: parseRule('B2/S'),
  });
  expect(controller.stats.getSnapshot()).toMatchObject({ stepCount: 1, population: 1 });
});

it('継承 OFF の既定値が次の誕生に反映され、スポイトで両属性を取得できる', () => {
  const controller = new SimulationController();
  controller.clear();
  const at = { x: 32, y: 31 };
  controller.stroke({ x: 31, y: 32 }, { x: 33, y: 32 });
  const rule = parseRule('B36/S23');
  controller.setOptions({
    inheritColor: false,
    inheritRule: false,
    defaultColor: 0x071123,
    defaultRule: rule,
  });
  controller.togglePlay();
  controller.stepOnce();
  controller.setBrush({ tool: 'eyedropper' });
  controller.click(at);
  expect(controller.ui.getSnapshot()).toMatchObject({
    playing: false,
    brushColor: 0x071123,
    brushRule: rule,
  });
});

function attach(controller: SimulationController) {
  let frame: FrameRequestCallback = () => {};
  let time = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => time);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frame = callback;
    return 1;
  });
  const cancel = vi.fn();
  vi.stubGlobal('cancelAnimationFrame', cancel);
  const dispose = vi.spyOn(Canvas2DRenderer.prototype, 'dispose');
  const render = vi.spyOn(Canvas2DRenderer.prototype, 'render').mockImplementation(() => {});
  const preview = vi.spyOn(Canvas2DRenderer.prototype, 'drawPreview').mockImplementation(() => {});
  const canvas = { style: {}, getContext: () => ({}) } as unknown as HTMLCanvasElement;
  const detach = controller.attach(canvas);
  controller.resize(816, 560, 1);
  return {
    cancel,
    dispose,
    render,
    preview,
    detach,
    advance: (delta: number) => {
      time += delta;
      frame(time);
    },
  };
}

it('Rule Hash の回転スタンプは有限範囲に切り詰め、プレビュー通りに配置する', () => {
  const controller = new SimulationController();
  controller.clear();
  const { preview, advance, detach } = attach(controller);
  controller.setBrush({ tool: 'stamp', stampId: 'lwss', stampRotation: 1 });
  controller.toggleMode();
  const at = { x: 0, y: 0 };
  controller.setHover(at);
  advance(10);
  const call = preview.mock.lastCall;
  expect(call?.[2]).toBe(getRuleDisplayColor(DEFAULT_RULE));
  const cells = call?.[1] ?? [];
  expect(cells.length).toBeGreaterThan(0);
  controller.click(at);
  expect(controller.stats.getSnapshot().population).toBe(cells.length);
  for (const [x, y] of cells) {
    controller.setHover({ x, y });
    expect(controller.hover.getSnapshot().cell?.alive).toBe(true);
  }
  detach();
});

it('再生中の描画は設定・未変化のホバーを再通知せず、統計は 10Hz。detach で解放する', () => {
  const controller = new SimulationController();
  const { advance, render, cancel, dispose, detach } = attach(controller);
  controller.setTps(60);
  controller.togglePlay();
  controller.setHover({ x: 0, y: 0 });
  const ui = vi.fn(),
    stats = vi.fn(),
    hover = vi.fn();
  controller.ui.subscribe(ui);
  controller.stats.subscribe(stats);
  controller.hover.subscribe(hover);
  for (let i = 0; i < 20; i++) advance(10);
  expect(render.mock.calls.length).toBeGreaterThan(10);
  expect(stats).toHaveBeenCalledTimes(2);
  expect(ui).not.toHaveBeenCalled();
  expect(hover).not.toHaveBeenCalled();
  detach();
  expect(cancel).toHaveBeenCalledOnce();
  expect(dispose).toHaveBeenCalledOnce();
});
