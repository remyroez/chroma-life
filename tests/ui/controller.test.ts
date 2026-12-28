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
  // WebGL2 を利用できない環境として、Canvas2D へフォールバックさせる
  const canvas = Object.assign(new EventTarget(), {
    style: {},
    getContext: (type: string) => (type === '2d' ? {} : null),
  }) as unknown as HTMLCanvasElement;
  const detach = controller.attach(canvas);
  controller.resize(816, 560, 1);
  return {
    canvas,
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

it('JSON から最大世代に到達してもフレーム処理を壊さず、クリアして再開できる', () => {
  const controller = new SimulationController();
  const { advance, detach, render } = attach(controller);
  const json = JSON.parse(controller.exportJson(''));
  json.world.step = Number.MAX_SAFE_INTEGER - 1;
  controller.importJson(JSON.stringify(json));
  controller.setMaxSpeed(true);
  controller.togglePlay();
  advance(120);
  expect(controller.stats.getSnapshot().stepCount).toBe(Number.MAX_SAFE_INTEGER);
  expect(controller.ui.getSnapshot().playing).toBe(false);
  controller.togglePlay();
  controller.stepOnce();
  expect(controller.ui.getSnapshot().playing).toBe(false);
  controller.clear();
  controller.stepOnce();
  advance(10);
  expect(render.mock.lastCall?.[0].stepCount).toBe(1);
  detach();
});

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

it('WebGL2 を利用できなければ、使用中の方式として Canvas2D を公開する', () => {
  const controller = new SimulationController();
  expect(controller.ui.getSnapshot()).toMatchObject({
    preferredBackend: 'webgl2',
    activeBackend: null,
  });
  const { canvas, render, advance, detach } = attach(controller);
  expect(controller.ui.getSnapshot()).toMatchObject({
    preferredBackend: 'webgl2',
    activeBackend: 'canvas2d',
  });
  advance(10);
  advance(10);
  const drawn = render.mock.calls.length;
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  advance(10);
  expect(render).toHaveBeenCalledTimes(drawn + 1);
  detach();
  expect(controller.ui.getSnapshot().activeBackend).toBeNull();
});

/** デモの配置を消し、`(x, y)` に既定のブラシで 1 セルずつ置く。 */
function draw(controller: SimulationController, ...cells: { x: number; y: number }[]) {
  controller.clear();
  for (const cell of cells) controller.stroke(cell, cell);
}

function aliveAt(controller: SimulationController, x: number, y: number) {
  controller.setHover({ x, y });
  return controller.hover.getSnapshot().cell?.alive;
}

it('トポロジの切替は盤面の中央と原点を対応させ、往復でセル・世代・設定を保つ', () => {
  const controller = new SimulationController();
  controller.setOptions({ boundary: 'fixed', worldSeed: 9 });
  controller.clear();
  controller.stepOnce();
  controller.stroke({ x: 0, y: 0 }, { x: 0, y: 0 });
  controller.stroke({ x: 95, y: 63 }, { x: 95, y: 63 });
  controller.setTopology('infinite');
  expect(controller.ui.getSnapshot().options.topology).toBe('infinite');
  expect(aliveAt(controller, -48, -32)).toBe(true);
  expect(aliveAt(controller, 47, 31)).toBe(true);
  expect(() => controller.resizeWorld(16, 16)).toThrow();
  controller.setTopology('finite');
  expect(controller.ui.getSnapshot().options).toMatchObject({
    topology: 'finite',
    width: 96,
    height: 64,
    boundary: 'fixed',
    worldSeed: 9,
  });
  expect(aliveAt(controller, 0, 0)).toBe(true);
  expect(aliveAt(controller, 95, 63)).toBe(true);
  expect(controller.stats.getSnapshot()).toMatchObject({ stepCount: 1, population: 2 });
});

it('有限へ戻すとき、原点から離れていても盤面に収まるパターンは失わない', () => {
  const controller = new SimulationController();
  controller.setTopology('infinite');
  draw(controller, { x: 1000, y: -500 }, { x: 1010, y: -490 });
  controller.setTopology('finite');
  expect(controller.stats.getSnapshot().population).toBe(2);
  expect(aliveAt(controller, 85, 0)).toBe(true);
  expect(aliveAt(controller, 95, 10)).toBe(true);

  controller.setTopology('infinite');
  draw(controller, { x: 0, y: 0 }, { x: 5000, y: 0 });
  controller.setTopology('finite');
  expect(controller.stats.getSnapshot().population).toBe(1);
  expect(aliveAt(controller, 48, 32)).toBe(true);
});

it('無限ワールドでは負座標に描画・スタンプ・スポイトでき、外枠なしで描画する', () => {
  const controller = new SimulationController();
  controller.setTopology('infinite');
  controller.clear();
  const { render, preview, advance, detach } = attach(controller);
  const at = { x: -100, y: -200 };
  controller.setBrush({ brushColor: 0x123456, brushSize: 3 });
  controller.setHover(at);
  advance(10);
  expect(render.mock.lastCall?.[2].finiteBounds).toBeUndefined();
  expect(preview.mock.lastCall?.[1]).toHaveLength(9);
  controller.stroke(at, at);
  expect(controller.hover.getSnapshot().cell).toMatchObject({ ...at, inside: true, alive: true });
  controller.setBrush({ tool: 'eyedropper', brushColor: 0 });
  controller.click(at);
  expect(controller.ui.getSnapshot().brushColor).toBe(0x123456);
  controller.setBrush({ tool: 'stamp', stampId: 'glider' });
  controller.click({ x: -300, y: -300 });
  expect(controller.stats.getSnapshot().population).toBe(14);
  detach();
});

it('無限ワールドのカメラリセットは全生存セルに合わせ、なければ原点へ戻る', () => {
  const controller = new SimulationController();
  controller.resize(848, 448, 1);
  controller.setTopology('infinite');
  draw(controller, { x: -300, y: 100 }, { x: -201, y: 119 });
  controller.resetCamera();
  expect(controller.camera).toMatchObject({ x: -250, y: 110, cellSize: 8 });
  controller.zoomAt(2, 0, 0);
  controller.clear();
  controller.resetCamera();
  expect(controller.camera).toMatchObject({ x: 0, y: 0, cellSize: 8 });
});

it('シナリオを読み込むと、その条件どおり有限ワールドへ戻る', () => {
  const controller = new SimulationController();
  controller.setTopology('infinite');
  controller.loadScenario('dueling-guns');
  expect(controller.ui.getSnapshot().options).toMatchObject({ topology: 'finite', width: 88 });
});
