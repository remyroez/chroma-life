// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_RULE, parseRule } from '../../src/core';
import { RuleEditor } from '../../src/ui/components/RuleEditor';
import { WorldSettings } from '../../src/ui/components/WorldSettings';
import { ControllerContext } from '../../src/ui/controller/context';
import { SimulationController } from '../../src/ui/controller/controller';

let controller: SimulationController;
let unmount: () => void;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  controller = new SimulationController();
  const root = createRoot(document.body);
  act(() =>
    root.render(
      createElement(
        ControllerContext.Provider,
        { value: controller },
        createElement(RuleEditor),
        createElement(WorldSettings),
      ),
    ),
  );
  unmount = () => act(() => root.unmount());
});

afterEach(() => {
  unmount();
  vi.unstubAllGlobals();
});

function input(label: string) {
  return document.querySelector<HTMLInputElement>(
    `input[aria-label="${label}"]`,
  ) as HTMLInputElement;
}

function change(field: HTMLInputElement, value: string) {
  act(() => {
    field.focus();
    // React が入力要素に設定した追跡用 setter を経由せず、ユーザー入力を再現する。
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function click(label: string) {
  const button = Array.from(document.querySelectorAll('button')).find(
    (b) => b.textContent === label,
  );
  if (!button) throw new Error(label);
  act(() => button.click());
}

it.each(['ブラシのルール', '既定ルール'])(
  '%s は B0・構文エラーで元の値を壊さず修正後に正規化する',
  (label) => {
    const field = input(label);
    for (const [text, error] of [
      ['B03/S23', 'B0 はサポート'],
      ['B9/S', '形式が不正'],
    ] as const) {
      change(field, text);
      act(() => field.blur());
      expect(field.getAttribute('aria-invalid')).toBe('true');
      expect(field.parentElement?.textContent).toContain(error);
      expect(controller.ui.getSnapshot().brushRule).toBe(DEFAULT_RULE);
      expect(controller.ui.getSnapshot().options.defaultRule).toBe(DEFAULT_RULE);
    }
    change(field, 'b63/s32');
    act(() => {
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(field.value).toBe('B36/S23');
    expect(field.getAttribute('aria-invalid')).toBe('false');
    const state = controller.ui.getSnapshot();
    expect(label === '既定ルール' ? state.options.defaultRule : state.brushRule).toBe(
      parseRule('B36/S23'),
    );
  },
);

it('B0 のボタンは無効でプリセットとビット操作は入力欄に反映される', () => {
  const disabled = document.querySelector<HTMLButtonElement>('button[title^="B0"]');
  expect(disabled?.disabled).toBe(true);
  click('HighLife');
  expect(input('ブラシのルール').value).toBe('B36/S23');
  act(() => document.querySelector<HTMLButtonElement>('button[title="B6"]')?.click());
  expect(input('ブラシのルール').value).toBe('B3/S23');
});

it('入力エラーの後に現在と同じプリセットを選び直しても入力欄が復元される', () => {
  const label = 'ブラシのルール';
  change(input(label), 'B0/S');
  act(() => input(label).blur());
  expect(input(label).getAttribute('aria-invalid')).toBe('true');
  click("Conway's Life");
  expect(input(label).value).toBe('B3/S23');
  expect(input(label).getAttribute('aria-invalid')).toBe('false');
});

it('不正なサイズは盤面を変えずにエラーを表示し、最小サイズで再生成できる', () => {
  const initial = controller.ui.getSnapshot().options;
  const stats = controller.stats.getSnapshot();
  for (const bad of ['', '7', '8.5', '2049']) {
    change(input('幅'), bad);
    click('再生成');
    expect(document.body.textContent).toMatch(/以上の整数|2048 以下/);
    expect(controller.ui.getSnapshot().options).toBe(initial);
    expect(controller.stats.getSnapshot()).toBe(stats);
  }
  change(input('幅'), '8');
  change(input('高さ'), '8');
  click('再生成');
  expect(controller.ui.getSnapshot().options).toMatchObject({ width: 8, height: 8 });
  expect(document.body.textContent).not.toMatch(/以上の整数|2048 以下/);
});

it('シード確定で編集中の寸法を失わず、再生成後も設定を保持する', () => {
  const seed = document.querySelector<HTMLInputElement>(
    'input[max="4294967295"]',
  ) as HTMLInputElement;
  change(input('幅'), '2048');
  change(input('高さ'), '8');
  change(seed, '4294967296');
  act(() => seed.blur());
  expect(seed.value).toBe('1');
  change(seed, '4294967295');
  act(() => seed.blur());
  const boundary = document.querySelector('select') as HTMLSelectElement;
  act(() => {
    boundary.value = 'fixed';
    boundary.dispatchEvent(new Event('change', { bubbles: true }));
  });
  click('再生成');
  expect(controller.ui.getSnapshot().options).toMatchObject({
    width: 2048,
    height: 8,
    worldSeed: 0xffffffff,
    boundary: 'fixed',
  });
});

it('無限へ切り替えるとサイズと境界条件を隠し、有限へ戻すと直前の値で復元する', () => {
  change(input('幅'), '7');
  click('再生成');
  expect(document.body.textContent).toMatch(/以上の整数/);
  click('無限');
  expect(controller.ui.getSnapshot().options.topology).toBe('infinite');
  expect(input('幅')).toBeNull();
  expect(document.body.textContent).not.toMatch(/境界条件|再生成|以上の整数/);
  expect(document.body.textContent).toContain('誕生の集約');
  click('有限');
  expect(controller.ui.getSnapshot().options).toMatchObject({ topology: 'finite', width: 96 });
  expect(input('幅').value).toBe('96');
  expect(input('高さ').value).toBe('64');
  expect(document.body.textContent).toContain('境界条件');
  expect(document.body.textContent).not.toMatch(/以上の整数/);
});
