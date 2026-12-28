// @vitest-environment jsdom
import { act, createElement, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SimulationController } from '../../src/ui/controller/controller';
import { useCanvasInput } from '../../src/ui/hooks/useCanvasInput';
import { useKeyboard } from '../../src/ui/hooks/useKeyboard';

let controller: SimulationController;
let surface: HTMLElement;
let unmount: () => void;
let captured: Set<number>;

function Input() {
  const ref = useRef<HTMLDivElement>(null);
  useKeyboard(controller);
  useCanvasInput(ref, controller);
  return createElement('div', { ref });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  controller = new SimulationController();
  controller.clear();
  controller.resize(816, 560, 1);
  const root = createRoot(document.body);
  act(() => root.render(createElement(Input)));
  unmount = () => act(() => root.unmount());
  surface = document.body.firstElementChild as HTMLElement;
  captured = new Set();
  surface.setPointerCapture = (id) => {
    captured.add(id);
  };
  surface.hasPointerCapture = (id) => captured.has(id);
  surface.releasePointerCapture = (id) => {
    captured.delete(id);
  };
});

afterEach(() => {
  unmount();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function key(type: string, key: string, target: EventTarget = window, repeat = false) {
  const event = new KeyboardEvent(type, {
    code: key === ' ' ? 'Space' : '',
    key,
    bubbles: true,
    cancelable: true,
    repeat,
  });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

function pointer(type: string, id: number, x = 408, y = 280, pointerType = 'touch') {
  const event = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true });
  Object.assign(event, { pointerType, pointerId: id });
  surface.dispatchEvent(event);
  if (type === 'pointerup' || type === 'pointercancel' || type === 'lostpointercapture')
    captured.delete(id);
}

describe('ショートカットとポインタの競合', () => {
  it('Space はリピートを無視し、単押しの解放時だけ再生を切り替える', () => {
    expect(key('keydown', ' ')).toBe(true);
    key('keydown', ' ', window, true);
    expect(controller.ui.getSnapshot().playing).toBe(false);
    key('keyup', ' ');
    expect(controller.ui.getSnapshot().playing).toBe(true);
    key('keydown', ' ');
    pointer('pointerdown', 1, 408, 280, 'mouse');
    pointer('pointermove', 1, 424, 272, 'mouse');
    pointer('pointerup', 1, 424, 272, 'mouse');
    key('keyup', ' ');
    expect(controller.camera).toMatchObject({ x: 46, y: 33 });
    expect(controller.ui.getSnapshot().playing).toBe(true);
    expect(controller.stats.getSnapshot().population).toBe(0);
  });

  it.each([
    ['input', 'text'],
    ['textarea', ''],
    ['select', ''],
    ['input', 'checkbox'],
    ['input', 'range'],
  ])('%s %s の入力中はショートカットを受け付けない', (tag, type) => {
    const field = document.createElement(tag);
    if (field instanceof HTMLInputElement) field.type = type;
    document.body.append(field);
    field.focus();
    expect(key('keydown', ' ', field)).toBe(false);
    key('keyup', ' ', field);
    key('keydown', 'n', field);
    key('keydown', 'e', field);
    expect(controller.stats.getSnapshot().stepCount).toBe(0);
    expect(controller.ui.getSnapshot()).toMatchObject({ playing: false, tool: 'pen' });
  });

  it('Space 中に入力欄へフォーカスが移った場合も解放する', () => {
    key('keydown', ' ');
    const input = document.createElement('input');
    document.body.append(input);
    input.focus();
    key('keyup', ' ', input);
    expect(controller.space.held).toBe(false);
    expect(controller.ui.getSnapshot().playing).toBe(false);
  });

  it('カメラリセット・リサイズ時はマウスが静止していてもホバー座標を更新する', () => {
    controller.panBy(80, 0);
    pointer('pointermove', 1, 408, 280, 'mouse');
    expect(controller.hover.getSnapshot().cell?.x).toBe(38);
    key('keydown', '0');
    expect(controller.hover.getSnapshot().cell?.x).toBe(48);
    controller.resize(800, 560, 1);
    expect(controller.hover.getSnapshot().cell?.x).toBe(49);
  });
});

describe('タッチ', () => {
  it('タップは解放時、ストロークは移動開始時から補間して描画', () => {
    pointer('pointerdown', 1);
    expect(controller.stats.getSnapshot().population).toBe(0);
    pointer('pointerup', 1);
    expect(controller.stats.getSnapshot().population).toBe(1);
    pointer('pointerdown', 2, 416);
    pointer('pointermove', 2, 448);
    pointer('pointerup', 2, 448);
    expect(controller.stats.getSnapshot().population).toBe(6);
    expect(controller.hover.getSnapshot().cell).toBeNull();
  });

  it.each(['pointerup', 'pointercancel', 'lostpointercapture'])(
    '2本指でパン・拡大し、%s 後に残った指で描画しない',
    (end) => {
      pointer('pointerdown', 1, 400);
      pointer('pointerdown', 2, 416);
      pointer('pointermove', 2, 432);
      expect(controller.camera.cellSize).toBe(16);
      expect(controller.cellAt(416, 280)).toEqual({ x: 48, y: 32 });
      pointer(end, 2, 432);
      pointer('pointermove', 1, 425);
      pointer('pointerup', 1, 425);
      expect(controller.stats.getSnapshot().population).toBe(0);
      pointer('pointerdown', 3);
      pointer('pointerup', 3);
      expect(controller.stats.getSnapshot().population).toBe(1);
    },
  );

  it('ウィンドウのフォーカス喪失でキャプチャと Space のパン状態を解除する', () => {
    key('keydown', ' ');
    pointer('pointerdown', 1);
    window.dispatchEvent(new Event('blur'));
    expect(captured.size).toBe(0);
    key('keyup', ' ');
    expect(controller.ui.getSnapshot().playing).toBe(false);
    pointer('pointerdown', 2);
    pointer('pointerup', 2);
    expect(controller.stats.getSnapshot().population).toBe(1);
  });

  it('3 本中 1 本を離すと残った 2 本の現在位置を基準にズームを続ける', () => {
    pointer('pointerdown', 1, 400);
    pointer('pointerdown', 2, 416);
    pointer('pointerdown', 3, 448);
    pointer('pointerup', 1, 400);
    pointer('pointermove', 3, 464);
    expect(controller.camera.cellSize).toBe(12);
    pointer('pointerup', 3, 464);
    pointer('pointerup', 2, 416);
    expect(controller.stats.getSnapshot().population).toBe(0);
  });

  it('アンマウントでキャプチャとリスナーを解放する', () => {
    pointer('pointerdown', 1);
    pointer('pointerdown', 2);
    unmount();
    expect(captured.size).toBe(0);
    key('keydown', 'n');
    expect(controller.stats.getSnapshot().stepCount).toBe(0);
  });
});
