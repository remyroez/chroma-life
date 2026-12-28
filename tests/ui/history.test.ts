// @vitest-environment jsdom
import { act, createElement, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Canvas2DRenderer } from '../../src/renderer';
import { SimulationController } from '../../src/ui/controller/controller';
import { HISTORY_LIMIT, History } from '../../src/ui/controller/history';
import { useCanvasInput } from '../../src/ui/hooks/useCanvasInput';
import { useKeyboard } from '../../src/ui/hooks/useKeyboard';

const dead = { alive: false, color: 0, rule: 0 };
const alive = (color: number) => ({ alive: true, color, rule: 2 });

describe('History', () => {
  it('同一座標は最初の before と最後の after に統合し、変化のないセルは除く', () => {
    const history = new History();
    history.record(0, 0, dead, alive(1));
    history.record(0, 0, alive(1), alive(2));
    history.record(1, 0, dead, alive(1));
    history.record(1, 0, alive(1), dead);
    history.commit();
    expect(history.undo()?.cells).toEqual([{ x: 0, y: 0, before: dead, after: alive(2) }]);
  });

  it('空パッチは積まず、Redo も消さない', () => {
    const history = new History();
    history.record(0, 0, dead, alive(1));
    history.commit();
    history.undo();
    history.record(5, 5, dead, dead);
    history.commit();
    history.commit();
    expect([history.canUndo, history.canRedo]).toEqual([false, true]);
  });

  it('上限を超えると古いパッチから捨てる', () => {
    const history = new History();
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) {
      history.record(i, 0, dead, alive(1));
      history.commit();
    }
    const undone: number[] = [];
    for (let patch = history.undo(); patch; patch = history.undo()) {
      undone.push(Array.from(patch.cells)[0]?.x ?? -1);
    }
    expect(undone).toHaveLength(HISTORY_LIMIT);
    expect(undone.at(-1)).toBe(5);
  });

  it('新しい編集で Redo を破棄し、clear で未確定分も捨てる', () => {
    const history = new History();
    history.record(0, 0, dead, alive(1));
    history.commit();
    history.undo();
    history.record(1, 0, dead, alive(1));
    history.commit();
    expect(history.canRedo).toBe(false);
    history.record(2, 0, dead, alive(1));
    history.clear();
    history.commit();
    expect([history.canUndo, history.canRedo]).toEqual([false, false]);
  });
});

function setup() {
  const controller = new SimulationController();
  controller.clear();
  controller.resize(816, 560, 1);
  // デモ盤面の消去は対象外にする
  controller.loadScenario('majority-vs-and');
  controller.clear();
  controller.setTopology('infinite');
  return controller;
}

const population = (c: SimulationController) => c.stats.getSnapshot().population;
const flags = (c: SimulationController) => {
  const { canUndo, canRedo } = c.ui.getSnapshot();
  return { canUndo, canRedo };
};

describe('コントローラの Undo / Redo', () => {
  it('ストロークは 1 パッチになり、上書きした元の色へ複数回往復できる', () => {
    const c = setup();
    c.setBrush({ brushColor: 0x111111 });
    c.stroke({ x: 0, y: 0 }, { x: 0, y: 0 });
    c.setBrush({ brushColor: 0x222222 });
    c.beginStroke();
    c.stroke({ x: 0, y: 0 }, { x: 3, y: 0 });
    c.stroke({ x: 3, y: 0 }, { x: 0, y: 0 });
    c.endStroke();
    c.setHover({ x: 0, y: 0 });
    for (let i = 0; i < 3; i++) {
      c.undo();
      expect(population(c)).toBe(1);
      expect(c.hover.getSnapshot().cell?.color).toBe(0x111111);
      c.redo();
      expect(population(c)).toBe(4);
      expect(c.hover.getSnapshot().cell?.color).toBe(0x222222);
    }
    c.undo();
    c.undo();
    expect(population(c)).toBe(0);
    expect(flags(c)).toEqual({ canUndo: false, canRedo: true });
  });

  it('消しゴムとスタンプを取り消せる', () => {
    const c = setup();
    c.setBrush({ tool: 'stamp', stampId: 'glider' });
    c.click({ x: 0, y: 0 });
    c.setBrush({ tool: 'eraser', brushSize: 5 });
    c.stroke({ x: 0, y: 0 }, { x: 0, y: 0 });
    expect(population(c)).toBe(0);
    c.undo();
    expect(population(c)).toBe(5);
    c.undo();
    expect(population(c)).toBe(0);
  });

  it('クリアの Undo はセルと世代数を戻し、Redo で再び消す', () => {
    const c = setup();
    c.setBrush({ tool: 'stamp', stampId: 'glider' });
    c.stepOnce();
    c.stepOnce();
    c.click({ x: 0, y: 0 });
    c.clear();
    expect(c.stats.getSnapshot()).toMatchObject({ stepCount: 0, population: 0 });
    c.undo();
    expect(c.stats.getSnapshot()).toMatchObject({ stepCount: 2, population: 5 });
    c.redo();
    expect(c.stats.getSnapshot()).toMatchObject({ stepCount: 0, population: 0 });
  });

  it('空の盤面でも世代の変更だけを戻せる。変化のないクリアは履歴を増やさない', () => {
    const c = setup();
    c.stepOnce();
    c.clear();
    c.clear();
    c.undo();
    expect(c.stats.getSnapshot()).toMatchObject({ stepCount: 1, population: 0 });
    expect(flags(c)).toEqual({ canUndo: false, canRedo: true });
    c.redo();
    expect(c.stats.getSnapshot()).toMatchObject({ stepCount: 0, population: 0 });
  });

  it.each([
    ['1 ステップ', (c: SimulationController) => c.stepOnce()],
    ['サイズ再生成', (c: SimulationController) => c.resizeWorld(32, 32)],
    ['トポロジ切替', (c: SimulationController) => c.setTopology('infinite')],
    ['シナリオ読込', (c: SimulationController) => c.loadScenario('three-species')],
    ['JSON 読込', (c: SimulationController) => c.importJson(c.exportJson(''))],
  ])('%s で履歴を消す', (_label, operate) => {
    const c = setup();
    c.setTopology('finite');
    c.stroke({ x: 1, y: 1 }, { x: 1, y: 1 });
    c.stroke({ x: 2, y: 2 }, { x: 2, y: 2 });
    c.undo();
    expect(flags(c)).toEqual({ canUndo: true, canRedo: true });
    operate(c);
    expect(flags(c)).toEqual({ canUndo: false, canRedo: false });
  });

  it('再生中のステップでも履歴を消す', () => {
    let frame: FrameRequestCallback = () => {};
    let time = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => time);
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frame = callback;
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const c = setup();
    const canvas = Object.assign(new EventTarget(), {
      style: {},
      getContext: (type: string) => (type === '2d' ? {} : null),
    }) as unknown as HTMLCanvasElement;
    vi.spyOn(Canvas2DRenderer.prototype, 'render').mockImplementation(() => {});
    vi.spyOn(Canvas2DRenderer.prototype, 'drawPreview').mockImplementation(() => {});
    const detach = c.attach(canvas);
    c.stroke({ x: 0, y: 0 }, { x: 0, y: 0 });
    c.togglePlay();
    time = 1000;
    frame(time);
    expect(flags(c).canUndo).toBe(false);
    detach();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
});

function Input({ controller }: { controller: SimulationController }) {
  const ref = useRef<HTMLDivElement>(null);
  useKeyboard(controller);
  useCanvasInput(ref, controller);
  return createElement('div', { ref });
}

describe('ポインタ・キーボード統合', () => {
  let c: SimulationController;
  let surface: HTMLElement;
  let unmount: () => void;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    c = new SimulationController();
    c.clear();
    c.resize(816, 560, 1);
    c.setTopology('infinite');
    const root = createRoot(document.body);
    act(() => root.render(createElement(Input, { controller: c })));
    unmount = () => act(() => root.unmount());
    surface = document.body.firstElementChild as HTMLElement;
    surface.setPointerCapture = () => {};
    surface.hasPointerCapture = () => false;
  });

  afterEach(() => {
    unmount();
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  function pointer(type: string, x = 408, pointerType = 'mouse') {
    const event = new MouseEvent(type, { clientX: x, clientY: 280, bubbles: true });
    Object.assign(event, { pointerType, pointerId: 1 });
    surface.dispatchEvent(event);
  }

  function key(key: string, init: KeyboardEventInit = {}, target: EventTarget = window) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  }

  it.each(['pointerup', 'pointercancel', 'lostpointercapture', 'blur'])(
    '%s でストロークを 1 パッチとして確定する',
    (end) => {
      pointer('pointerdown');
      pointer('pointermove', 440);
      expect(flags(c).canUndo).toBe(false);
      if (end === 'blur') window.dispatchEvent(new Event('blur'));
      else pointer(end, 440);
      expect(flags(c).canUndo).toBe(true);
      c.undo();
      expect(population(c)).toBe(0);
      expect(flags(c).canUndo).toBe(false);
    },
  );

  it('タッチのタップも Undo できる', () => {
    pointer('pointerdown', 408, 'touch');
    pointer('pointerup', 408, 'touch');
    expect(flags(c).canUndo).toBe(true);
  });

  it.each(['再生', '1 ステップ', '消しゴム', 'モーダル', '全体表示', 'クリア', 'JSON'])(
    '描画中の%sでストロークを終了し、古いポインタで描画を再開しない',
    (action) => {
      pointer('pointerdown');
      pointer('pointermove', 440);
      expect(population(c)).toBe(5);
      if (action === '再生') {
        key(' ', { code: 'Space' });
        window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
        expect(c.ui.getSnapshot().playing).toBe(true);
      } else if (action === '1 ステップ') key('n');
      else if (action === '消しゴム') key('e');
      else if (action === 'モーダル') {
        key('?');
        pointer('pointermove', 448);
        expect(c.hover.getSnapshot().cell).toBeNull();
        key('Escape');
      } else if (action === 'クリア') c.clear();
      else if (action === 'JSON') c.importJson(c.exportJson(''));
      else key('0');
      const count = population(c);
      pointer('pointermove', 480);
      pointer('pointerup', 480);
      pointer('lostpointercapture', 480);
      expect(population(c)).toBe(count);
      if (action === '1 ステップ' || action === 'JSON') {
        expect(flags(c)).toEqual({ canRedo: false, canUndo: false });
        return;
      }
      if (action === 'クリア') c.undo();
      expect(population(c)).toBe(5);
      c.undo();
      expect(population(c)).toBe(0);
      expect(flags(c)).toEqual({ canUndo: false, canRedo: true });
    },
  );

  it('ドラッグ中の Undo と Redo は確定済み部分だけを復元する', () => {
    pointer('pointerdown');
    pointer('pointermove', 440);
    key('z', { metaKey: true });
    pointer('pointermove', 448);
    expect(population(c)).toBe(0);
    key('Z', { metaKey: true, shiftKey: true });
    pointer('pointermove', 480);
    pointer('pointerup', 480);
    expect(population(c)).toBe(5);
    c.undo();
    expect(population(c)).toBe(0);
  });

  it('Redo 中に新しい消去を確定したら古い Redo を破棄し、ボタンと履歴を同期する', () => {
    c.stroke({ x: 0, y: 0 }, { x: 3, y: 0 });
    c.stroke({ x: 5, y: 0 }, { x: 5, y: 0 });
    c.undo();
    key('e');
    pointer('pointerdown');
    key('Z', { ctrlKey: true, shiftKey: true });
    expect(flags(c)).toEqual({ canUndo: true, canRedo: false });
    pointer('pointermove', 440);
    pointer('pointerup', 440);
    expect(population(c)).toBe(3);
    c.undo();
    expect(population(c)).toBe(4);
  });

  it('タッチ確定待ちでモーダルを開閉しても遅延タップ・ホイールが盤面に届かない', () => {
    pointer('pointerdown', 408, 'touch');
    c.openModal('io');
    const size = c.camera.cellSize;
    surface.dispatchEvent(new WheelEvent('wheel', { deltaY: 100 }));
    expect(c.camera.cellSize).toBe(size);
    c.closeModal();
    pointer('pointerup', 408, 'touch');
    expect(population(c)).toBe(0);
  });

  it('IME 変換中やキーリピートではヘルプを閉じず、Space 解放も再生しない', () => {
    key(' ', { code: 'Space' });
    key('?');
    key('?', { repeat: true });
    key('Escape', { isComposing: true });
    expect(c.ui.getSnapshot().modal).toBe('help');
    key('Escape');
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
    expect(c.ui.getSnapshot()).toMatchObject({ playing: false, modal: null });
  });

  it.each(['io', 'help'] as const)(
    '%s 中は再生・編集・表示のショートカットを受け付けない',
    (modal) => {
      c.stroke({ x: 1, y: 2 }, { x: 2, y: 2 });
      c.panBy(20, 16);
      c.openModal(modal);
      const camera = { ...c.camera };
      const ui = c.ui.getSnapshot();
      for (const k of ['b', 'e', 'i', 's', 'h', 'r', 'v', 'g', '0', 'n', '.']) key(k);
      key('z', { ctrlKey: true });
      key('Z', { metaKey: true, shiftKey: true });
      key('y', { ctrlKey: true });
      key(' ', { code: 'Space' });
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
      expect(c.ui.getSnapshot()).toBe(ui);
      expect(c.camera).toMatchObject(camera);
      expect(c.stats.getSnapshot()).toMatchObject({ stepCount: 0, population: 2 });
    },
  );

  it('ツールと表示のショートカットは通常時だけ反応する', () => {
    for (const [k, tool] of Object.entries({
      e: 'eraser',
      i: 'eyedropper',
      s: 'stamp',
      h: 'hand',
      b: 'pen',
    })) {
      key(k);
      expect(c.ui.getSnapshot().tool).toBe(tool);
    }
    for (const k of ['r', 'v', 'g']) {
      key(k, { isComposing: true });
      key(k, { ctrlKey: true });
      key(k, { altKey: true });
      key(k, { repeat: true });
      key(k);
    }
    expect(c.ui.getSnapshot()).toMatchObject({ stampRotation: 1, mode: 'rule', showGrid: false });
    key('.');
    key('N');
    expect(c.stats.getSnapshot().stepCount).toBe(2);
  });

  it('Cmd/Ctrl+Z、Cmd/Ctrl+Shift+Z、Ctrl+Y が働き、入力中・IME 中・モーダル中は無効', () => {
    c.stroke({ x: 0, y: 0 }, { x: 0, y: 0 });
    for (const [undo, redo] of [
      [{ metaKey: true }, { metaKey: true, shiftKey: true }],
      [{ ctrlKey: true }, { ctrlKey: true, shiftKey: true }],
    ]) {
      expect(key('z', undo)).toBe(true);
      expect(population(c)).toBe(0);
      expect(key('Z', redo)).toBe(true);
      expect(population(c)).toBe(1);
    }
    key('z', { ctrlKey: true });
    key('y', { ctrlKey: true });
    expect(population(c)).toBe(1);

    const input = document.createElement('input');
    document.body.append(input);
    expect(key('z', { ctrlKey: true }, input)).toBe(false);
    key('z', { ctrlKey: true, isComposing: true });
    c.openModal('io');
    key('z', { ctrlKey: true });
    key('n');
    key('e');
    expect(population(c)).toBe(1);
    expect(c.stats.getSnapshot().stepCount).toBe(0);
    expect(c.ui.getSnapshot().tool).toBe('pen');
  });

  it('? でヘルプを開閉し、Esc は入力欄からでもモーダルを閉じる', () => {
    key('?', { shiftKey: true });
    expect(c.ui.getSnapshot().modal).toBe('help');
    key('?', { shiftKey: true });
    expect(c.ui.getSnapshot().modal).toBeNull();
    c.openModal('io');
    const input = document.createElement('textarea');
    document.body.append(input);
    key('?', {}, input);
    expect(c.ui.getSnapshot().modal).toBe('io');
    key('Escape', {}, input);
    expect(c.ui.getSnapshot().modal).toBeNull();
  });
});
