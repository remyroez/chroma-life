// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_RULE, parseRle, parseRule } from '../../src/core';
import { App } from '../../src/ui/App';
import { ImportExportModal } from '../../src/ui/components/ImportExportModal';
import { ControllerContext } from '../../src/ui/controller/context';
import { MAX_IMPORT_CHUNKS, SimulationController } from '../../src/ui/controller/controller';
import { MAX_STAMP_CELLS } from '../../src/ui/controller/custom-stamp';

let c: SimulationController;
let unmount: () => void;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  c = new SimulationController();
  c.clear();
  c.resize(816, 560, 1);
  c.openModal('io');
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  act(() =>
    root.render(
      createElement(ControllerContext, { value: c }, createElement(ImportExportModal, null)),
    ),
  );
  unmount = () => act(() => root.unmount());
});

afterEach(() => {
  unmount();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const button = (label: string) => {
  const found = [...document.querySelectorAll('button')].find((b) => b.textContent === label);
  if (!found) throw new Error(`ボタンがありません: ${label}`);
  return found;
};
const click = (element: HTMLElement) => act(() => element.click());
const field = <T extends Element>(label: string) => {
  const found = document.querySelector<T & Element>(`[aria-label="${label}"]`);
  if (!found) throw new Error(`入力欄がありません: ${label}`);
  return found;
};
function type(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = Object.getPrototypeOf(element);
  act(() => {
    Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function selectFile(input: HTMLInputElement, content: string | Promise<string>, size = 1) {
  Object.defineProperty(input, 'files', {
    configurable: true,
    value: [{ size, text: async () => content }],
  });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

const population = () => c.stats.getSnapshot().population;
const cellAt = (x: number, y: number) => {
  c.setHover({ x, y });
  return c.hover.getSnapshot().cell;
};

describe('JSON', () => {
  it.each(['閉じる', 'タブ切替', '再選択', '貼り付け'])(
    'ファイル読込中の%sの後、古い結果で盤面を上書きしない',
    async (action) => {
      const input = field<HTMLInputElement>('JSON ファイル');
      let finish = (_value: string) => {};
      const pending = new Promise<string>((resolve) => {
        finish = resolve;
      });
      await selectFile(input, pending);
      if (action === '閉じる') click(button('閉じる'));
      else if (action === 'タブ切替') click(button('RLE インポート'));
      else if (action === '再選択') await selectFile(input, '{');
      else type(field<HTMLTextAreaElement>('JSON テキスト'), '{');
      await act(async () => finish(new SimulationController().exportJson('')));
      expect(population()).toBe(0);
      expect(c.ui.getSnapshot().modal).toBe(action === '閉じる' ? null : 'io');
    },
  );

  it.each(['JSON', 'RLE'])('%s は失敗後も同じファイルを再選択できる', async (tab) => {
    if (tab === 'RLE') click(button('RLE インポート'));
    const input = field<HTMLInputElement>(`${tab} ファイル`);
    const reset = vi.spyOn(input, 'value', 'set');
    for (let n = 1; n <= 2; n++) {
      await selectFile(input, '{', 101 * 1024 * 1024);
      expect(reset).toHaveBeenCalledTimes(n);
      expect(reset).toHaveBeenLastCalledWith('');
      expect(document.querySelector('[role="alert"]')?.textContent).toContain('大きすぎ');
    }
  });

  it('コピー失敗時は代替手段を案内し、モーダルを閉じない', async () => {
    vi.stubGlobal('navigator', {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error()) },
    });
    await act(async () => button('JSON をコピー').click());
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('ダウンロード');
    expect(c.ui.getSnapshot().modal).toBe('io');
  });

  it.each(['finite', 'infinite'] as const)('%s ワールドを往復して復元する', (topology) => {
    c.setTopology(topology);
    c.setOptions({ worldSeed: 7, birthMode: 'and' });
    c.stepOnce();
    c.stepOnce();
    c.setBrush({ brushColor: 0x123456, brushRule: parseRule('B2/S') });
    c.closeModal();
    c.stroke({ x: 3, y: 4 }, { x: 3, y: 4 });
    c.openModal('io');
    const json = c.exportJson(' my pattern ');
    expect(JSON.parse(json).meta.name).toBe('my pattern');

    c.loadScenario('dueling-guns');
    c.togglePlay();
    type(field<HTMLTextAreaElement>('JSON テキスト'), json);
    click(button('JSON を読み込む'));

    expect(c.ui.getSnapshot()).toMatchObject({ modal: null, playing: false, canUndo: false });
    expect(c.ui.getSnapshot().options).toMatchObject({
      topology,
      worldSeed: 7,
      birthMode: 'and',
    });
    expect(c.stats.getSnapshot()).toMatchObject({ stepCount: 2, population: 1 });
    expect(cellAt(3, 4)).toMatchObject({ color: 0x123456, rule: parseRule('B2/S') });
  });

  it('ファイル選択から読み込む', async () => {
    c.closeModal();
    c.stroke({ x: 1, y: 1 }, { x: 1, y: 1 });
    c.openModal('io');
    const json = c.exportJson('');
    c.clear();
    await selectFile(field('JSON ファイル'), json);
    expect(population()).toBe(1);
  });

  it.each([
    ['構文エラー', '{'],
    ['別形式', '{"format":"other"}'],
    [
      '巨大な盤面',
      JSON.stringify({
        ...JSON.parse(new SimulationController().exportJson('')),
        world: { topology: 'finite', width: 40000, height: 40000, boundary: 'torus', step: 0 },
      }),
    ],
  ])('%s はエラーを表示し、ワールドを変えない', (_label, text) => {
    c.closeModal();
    c.stroke({ x: 1, y: 1 }, { x: 1, y: 1 });
    c.openModal('io');
    const options = c.ui.getSnapshot().options;
    type(field<HTMLTextAreaElement>('JSON テキスト'), text);
    click(button('JSON を読み込む'));
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    expect(c.ui.getSnapshot()).toMatchObject({ modal: 'io', options, canUndo: true });
    expect(population()).toBe(1);
  });

  it('コピーの成功を表示し、ダウンロードはパターン名を使う', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await act(async () => button('JSON をコピー').click());
    expect(JSON.parse(writeText.mock.calls[0]?.[0]).format).toBe('chroma-life');
    expect(document.body.textContent).toContain('コピーしました');

    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const anchor = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    type(field<HTMLInputElement>('パターン名'), 'a/b');
    click(button('.json ファイルをダウンロード'));
    expect(anchor).toHaveBeenCalledOnce();
    expect(document.body.textContent).toContain('a_b.json');
  });
});

describe('RLE', () => {
  const glider = 'x = 3, y = 3, rule = B36/S23\nbob$2bo$3o!';
  const enter = (text: string) => {
    click(button('RLE インポート'));
    type(field<HTMLTextAreaElement>('RLE テキスト'), text);
  };

  it('スタンプ上限ちょうどで登録でき、超過時は既存スタンプを保持して直接配置だけを許可する', () => {
    const n = MAX_STAMP_CELLS;
    c.registerStamp(parseRle(`x=${n},y=1\n${n}o!`));
    const stamp = c.ui.getSnapshot().customStamp;
    expect(stamp?.cells).toHaveLength(n);
    const text = `x=${n + 1},y=1\n${n + 1}o!`;
    expect(() => c.registerStamp(parseRle(text))).toThrow('上限');
    expect(c.ui.getSnapshot().customStamp).toBe(stamp);
    enter(text);
    expect(button('スタンプとして配置').disabled).toBe(true);
    click(button('中央へ直接配置'));
    expect(population()).toBe(96);
    c.undo();
    expect(population()).toBe(0);
  });

  it('スタンプの上書き・削除で回転と固定ルールを残さず、配置履歴を保つ', () => {
    c.closeModal();
    c.registerStamp(parseRle(glider), parseRule('B36/S23'));
    c.rotateStamp();
    c.registerStamp(parseRle('x=3,y=1\nbo!'));
    expect(c.ui.getSnapshot().stampRotation).toBe(0);
    c.setBrush({ brushRule: parseRule('B2/S') });
    c.click({ x: 2, y: 2 });
    expect(cellAt(2, 2)?.rule).toBe(parseRule('B2/S'));
    c.removeCustomStamp();
    expect(c.ui.getSnapshot()).toMatchObject({ customStamp: null, stampId: 'glider' });
    c.undo();
    expect(population()).toBe(0);
  });

  it('旧式 23/03 の警告を表示し、直接配置の上書き前後を黒・ゼロルールも含めて復元する', () => {
    c.closeModal();
    c.setBrush({ brushColor: 0, brushRule: 0 });
    c.stroke({ x: 48, y: 32 }, { x: 48, y: 32 });
    c.openModal('io');
    enter('x=3,y=1,rule=23/03\n3o!');
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('B0');
    click(document.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1] as HTMLElement);
    click(button('中央へ直接配置'));
    expect(cellAt(48, 32)?.rule).toBe(DEFAULT_RULE);
    c.undo();
    expect(cellAt(48, 32)).toMatchObject({ alive: true, rule: 0, color: 0 });
    expect(population()).toBe(1);
    c.redo();
    expect(population()).toBe(3);
    expect(cellAt(48, 32)?.rule).toBe(DEFAULT_RULE);
  });

  it.each(['JSON', 'RLE'])('%s のチャンク数超過は盤面・履歴・再生状態を壊さない', (format) => {
    c.closeModal();
    c.setTopology('infinite');
    c.stroke({ x: -1, y: -1 }, { x: -1, y: -1 });
    c.togglePlay();
    const n = MAX_IMPORT_CHUNKS + 1;
    if (format === 'JSON') {
      const json = JSON.parse(c.exportJson(''));
      json.cells = Array.from({ length: n }, (_, i) => [i * 32, 0, 0, 0]);
      expect(() => c.importJson(JSON.stringify(json))).toThrow('広範囲');
    } else {
      const pattern = parseRle(`x=${32 * n},y=1\n${'o31b'.repeat(n)}!`);
      expect(() => c.placeAtCenter(pattern)).toThrow('広範囲');
    }
    expect(c.ui.getSnapshot()).toMatchObject({ playing: true, canUndo: true });
    expect(population()).toBe(1);
    expect(cellAt(-1, -1)?.alive).toBe(true);
    c.undo();
    expect(population()).toBe(0);
  });

  it('中央へ直接配置でき、Undo できる（既定はブラシのルール）', () => {
    c.setBrush({ brushColor: 0xabcdef });
    enter(glider);
    click(button('中央へ直接配置'));
    expect(c.ui.getSnapshot().modal).toBeNull();
    expect(population()).toBe(5);
    // 96x64 の中央 (48, 32) に 3x3 を置くと左上は (47, 31)
    expect(cellAt(48, 31)).toMatchObject({ color: 0xabcdef, rule: DEFAULT_RULE });
    c.undo();
    expect(population()).toBe(0);
  });

  it('無限ワールドはカメラ中心に配置する', () => {
    c.setTopology('infinite');
    c.camera.x = 1000;
    c.camera.y = -500;
    enter(glider);
    click(button('中央へ直接配置'));
    expect(cellAt(1000, -501)?.alive).toBe(true);
  });

  it('スタンプ化し、ヘッダのルールを採用して回転・配置できる', () => {
    enter(glider);
    click(document.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1] as HTMLElement);
    click(button('スタンプとして配置'));
    expect(c.ui.getSnapshot()).toMatchObject({ modal: null, tool: 'stamp', stampId: 'custom' });
    expect(population()).toBe(0);
    c.rotateStamp();
    c.click({ x: 10, y: 10 });
    expect(population()).toBe(5);
    let rules = 0;
    for (let y = 8; y < 13; y++) {
      for (let x = 8; x < 13; x++) if (cellAt(x, y)?.rule === parseRule('B36/S23')) rules++;
    }
    expect(rules).toBe(5);
  });

  it('ファイルから読み込み、B0 の無効化を警告する', async () => {
    click(button('RLE インポート'));
    await selectFile(field('RLE ファイル'), 'x = 1, y = 1, rule = B03/S23\no!');
    expect(document.body.textContent).toContain('B0 は Phase 1 仕様により無効化されました');
  });

  it('構文エラーは表示し、配置できずワールドも変えない', () => {
    enter('x = 3, y = 1\n3A!');
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('未対応');
    expect(button('中央へ直接配置').disabled).toBe(true);
    expect(button('スタンプとして配置').disabled).toBe(true);
    expect(population()).toBe(0);
  });

  it('背景クリックで閉じ、パネル内のクリックでは閉じない', () => {
    const press = (element: Element) => {
      act(() => {
        element.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
        element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
    };
    press(document.querySelector('[role="dialog"]') as Element);
    expect(c.ui.getSnapshot().modal).toBe('io');
    press(document.querySelector('[data-testid="modal-backdrop"]') as Element);
    expect(c.ui.getSnapshot().modal).toBeNull();
  });
});

describe('App', () => {
  function mountApp() {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    unmount();
    document.body.replaceChildren();
    const root = createRoot(document.body.appendChild(document.createElement('div')));
    // canvas が使えない環境では描画の初期化に失敗するため、2D を空実装にする
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(((type: string) =>
      type === '2d'
        ? new Proxy({}, { get: () => () => {}, set: () => true })
        : null) as HTMLCanvasElement['getContext']);
    act(() => root.render(createElement(App)));
    unmount = () => act(() => root.unmount());
  }

  it.each([320, 767, 768])('幅 %ipx で初期パネル状態を選び、手動で開閉できる', (width) => {
    vi.stubGlobal('innerWidth', width);
    mountApp();
    expect(Boolean(document.querySelector('aside'))).toBe(width >= 768);
    if (width < 768) click(button('◀ パネル'));
    expect(document.querySelector('aside')).not.toBeNull();
    click(button('閉じる ▶'));
    expect(document.querySelector('aside')).toBeNull();
  });

  it('保存 / 読込とヘルプを開閉し、開いている間は背後を inert にする', () => {
    mountApp();
    click(button('保存 / 読込'));
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.querySelector('main')?.hasAttribute('inert')).toBe(true);
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.querySelector('main')?.hasAttribute('inert')).toBe(false);
    click(button('?'));
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Space');
  });
});
