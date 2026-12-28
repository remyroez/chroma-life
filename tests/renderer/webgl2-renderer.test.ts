import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorldEngine, DEFAULT_RULE, type WorldEngine } from '../../src/core';
import {
  Camera,
  Canvas2DRenderer,
  createWorldRenderer,
  getRuleDisplayColor,
  type RenderOptions,
  WebGL2Renderer,
} from '../../src/renderer';
import { UNUSED_FRAME_LIMIT } from '../../src/renderer/chunk-texture-cache';
import { SimulationController } from '../../src/ui/controller/controller';

/** 生成・削除を追跡し、転送内容を記録する最小の WebGL2 モック。定数は名前の文字列で代用する。 */
function createGl({ compiles = true } = {}) {
  const live = new Set<object>();
  const uploads: { x: number; y: number; width: number; height: number; data: number[] }[] = [];
  const draws: { count: number; values: number[] }[] = [];
  let bound: number[] = [];
  const create = () => {
    const object = {};
    live.add(object);
    return object;
  };
  const remove = (object: object) => {
    if (!live.delete(object)) throw new Error('二重解放、または未知のリソースです');
  };
  const methods: Record<string, unknown> = {
    createShader: create,
    createProgram: create,
    createBuffer: create,
    createVertexArray: create,
    createTexture: vi.fn(create),
    deleteShader: remove,
    deleteProgram: remove,
    deleteBuffer: remove,
    deleteVertexArray: remove,
    deleteTexture: vi.fn(remove),
    getShaderParameter: () => compiles,
    getProgramParameter: () => true,
    getShaderInfoLog: () => 'mock',
    getUniformLocation: (_: unknown, name: string) => name,
    uniform1i: vi.fn(),
    uniform4f: vi.fn(),
    generateMipmap: vi.fn(),
    getExtension: () => null,
    bufferData: (_: unknown, data: Float32Array) => {
      bound = [...data];
    },
    drawArraysInstanced: (_mode: unknown, _first: number, _vertices: number, count: number) => {
      draws.push({ count, values: bound });
    },
    texSubImage2D: (
      _target: unknown,
      _level: number,
      x: number,
      y: number,
      width: number,
      height: number,
      _format: unknown,
      _type: unknown,
      bytes: Uint8Array,
      offset: number,
    ) => {
      uploads.push({ x, y, width, height, data: [...bytes.subarray(offset, offset + 8)] });
    },
  };
  const gl = new Proxy(methods, {
    get(target, key: string) {
      target[key] ??= /^[A-Z0-9_]+$/.test(key) ? key : vi.fn();
      return target[key];
    },
  }) as unknown as WebGL2RenderingContext;
  return { gl, live, uploads, draws };
}

function createCanvas(getContext: (type: string) => unknown) {
  return Object.assign(new EventTarget(), {
    style: {},
    getContext: vi.fn(getContext),
  }) as unknown as HTMLCanvasElement;
}

function setup() {
  const mock = createGl();
  const canvas = createCanvas((type) => (type === 'webgl2' ? mock.gl : null));
  const renderer = new WebGL2Renderer(canvas);
  renderer.resize(320, 320, 1);
  const engine = createWorldEngine({ topology: 'infinite' });
  return { ...mock, canvas, renderer, engine };
}

const options: RenderOptions = { mode: 'color', showGrid: false, backgroundColor: 0x010203 };
const COLOR = 0xd45109;
const rgba = (rgb: number) => [rgb >>> 16, (rgb >>> 8) & 255, rgb & 255, 255];
const spawn = (engine: WorldEngine, x: number, y: number, color = COLOR) =>
  engine.setCell(x, y, color, DEFAULT_RULE);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('差分アップロード', () => {
  it.each(['finite', 'infinite'] as const)(
    '%s のクリア履歴が描画・世代・ホバーと同期する',
    (topology) => {
      let frame: FrameRequestCallback = () => {};
      vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
        frame = cb;
        return 1;
      });
      vi.stubGlobal('cancelAnimationFrame', () => {});
      const { gl, uploads, live } = createGl();
      const c = new SimulationController();
      const detach = c.attach(createCanvas((type) => (type === 'webgl2' ? gl : null)));
      c.clear();
      c.resizeWorld(32, 32);
      c.setTopology(topology);
      c.resize(320, 320, 1);
      c.stepOnce();
      c.setBrush({ brushColor: COLOR });
      const pos = { x: 0, y: 0 };
      c.setHover(pos);
      c.stroke(pos, pos);
      frame(0);
      expect(uploads.at(-1)?.data.slice(0, 4)).toEqual(rgba(COLOR));
      const stats = vi.fn();
      const unsubscribe = c.stats.subscribe(stats);
      c.clear();
      c.setOptions({ worldSeed: 9 });
      frame(0);
      expect(c.hover.getSnapshot().cell?.alive).toBe(false);
      c.undo();
      frame(0);
      expect(gl.deleteTexture).toHaveBeenCalledOnce();
      expect(uploads).toHaveLength(2);
      expect(uploads[1]?.data.slice(0, 4)).toEqual(rgba(COLOR));
      expect(c.hover.getSnapshot().cell).toMatchObject({ alive: true, color: COLOR });
      expect(c.stats.getSnapshot()).toMatchObject({ stepCount: 1, population: 1 });
      expect(c.ui.getSnapshot()).toMatchObject({
        playing: false,
        activeBackend: 'webgl2',
        options: { topology, worldSeed: 9 },
      });
      c.redo();
      frame(0);
      expect(c.stats.getSnapshot()).toMatchObject({ stepCount: 0, population: 0 });
      expect(c.hover.getSnapshot().cell?.alive).toBe(false);
      expect(stats).toHaveBeenCalled();
      unsubscribe();
      detach();
      expect(live.size).toBe(0);
    },
  );
  it('version が変わったチャンクだけを RGBA 順で転送する', () => {
    const { renderer, engine, uploads, gl } = setup();
    const camera = new Camera(32, 16, 4);
    spawn(engine, 0, 0);
    spawn(engine, 32, 0);
    renderer.render(engine, camera, options);
    // 同じ行に並ぶ 2 チャンクは 1 回にまとめて転送する
    expect(uploads).toHaveLength(1);
    expect(uploads[0]).toMatchObject({ width: 64, height: 32 });
    expect(uploads[0]?.data).toEqual([...rgba(COLOR), 0, 0, 0, 0]);

    renderer.render(engine, camera, options);
    renderer.render(engine, new Camera(30, 10, 5), options);
    expect(uploads).toHaveLength(1);

    spawn(engine, 33, 0, 0x0000ff);
    renderer.render(engine, camera, options);
    expect(uploads).toHaveLength(2);
    expect(uploads[1]).toMatchObject({ width: 32, height: 32 });
    expect(uploads[1]?.data).toEqual([...rgba(COLOR), ...rgba(0x0000ff)]);
    expect(gl.createTexture).toHaveBeenCalledOnce();
  });

  it('静止パターンのステップでは転送しない', () => {
    const { renderer, engine, uploads } = setup();
    for (const [x, y] of [
      [4, 4],
      [5, 4],
      [4, 5],
      [5, 5],
    ] as const)
      spawn(engine, x, y);
    renderer.render(engine, new Camera(), options);
    engine.step(3);
    renderer.render(engine, new Camera(), options);
    expect(uploads).toHaveLength(1);
  });

  it('RenderMode を切り替えると作り直す', () => {
    const { renderer, engine, uploads } = setup();
    spawn(engine, 0, 0);
    for (const mode of ['color', 'rule', 'rule', 'color'] as const) {
      renderer.render(engine, new Camera(), { ...options, mode });
    }
    expect(uploads.map(({ data }) => data.slice(0, 4))).toEqual([
      rgba(COLOR),
      rgba(getRuleDisplayColor(DEFAULT_RULE)),
      rgba(COLOR),
    ]);
  });

  it('エンジンが替わったら version が同じでも転送し直し、古いテクスチャを削除する', () => {
    const { renderer, engine, uploads, gl } = setup();
    spawn(engine, 0, 0);
    renderer.render(engine, new Camera(), options);
    const next = createWorldEngine({ topology: 'infinite' });
    spawn(next, 0, 0, 0x00ff00);
    renderer.render(next, new Camera(), options);
    expect(gl.deleteTexture).toHaveBeenCalledOnce();
    expect(uploads[1]?.data.slice(0, 4)).toEqual(rgba(0x00ff00));
  });

  it('有限ワールドは盤面全体を 32 の倍数に切り上げた 1 枚のテクスチャにする', () => {
    const { renderer, uploads, draws, gl } = setup();
    const engine = createWorldEngine({ width: 40, height: 8 });
    spawn(engine, 0, 0);
    renderer.render(engine, new Camera(20, 4, 4), options);
    expect(gl.texStorage2D).toHaveBeenCalledWith('TEXTURE_2D', 6, 'RGBA8', 64, 32);
    expect(uploads[0]).toMatchObject({ x: 0, y: 0, width: 64, height: 32 });
    expect(draws).toEqual([{ count: 1, values: [80, 144, 240, 176, 80, 144, 0, 0, 40, 8] }]);
  });
});

describe('テクスチャの寿命', () => {
  it('1024 スロットを超えても同時に描画し、未使用スロットだけ再利用する', () => {
    const { renderer, engine, gl, draws, uploads, live } = setup();
    const camera = new Camera(512, 512, 0.25);
    for (let i = 0; i <= 1024; i++) spawn(engine, (i % 32) * 32, Math.floor(i / 32) * 32);
    renderer.render(engine, camera, options);
    expect(draws.map((d) => d.count)).toEqual([1024, 1]);
    expect(gl.createTexture).toHaveBeenCalledTimes(2);
    engine.deleteCell(0, 0);
    for (let i = 0; i < UNUSED_FRAME_LIMIT + 30; i++) {
      draws.length = 0;
      renderer.render(engine, camera, options);
    }
    expect(draws.map((d) => d.count)).toEqual([1023, 1]);
    expect(gl.deleteTexture).not.toHaveBeenCalled();
    uploads.length = 0;
    spawn(engine, -32, 0, 0x00aa00);
    renderer.render(engine, camera, options);
    expect(gl.createTexture).toHaveBeenCalledTimes(2);
    expect(uploads).toEqual([
      { x: 0, y: 0, width: 32, height: 32, data: [...rgba(0x00aa00), 0, 0, 0, 0] },
    ]);
    renderer.dispose();
    expect(live.size).toBe(0);
  });

  it.each([1, 2, 3, 4])('%i 本目のシェーダが失敗しても生成済みリソースを解放する', (failAt) => {
    const { gl, live } = createGl();
    let count = 0;
    vi.spyOn(gl, 'getShaderParameter').mockImplementation(() => ++count !== failAt);
    expect(() => new WebGL2Renderer(createCanvas(() => gl))).toThrow(/コンパイル/);
    expect(live.size).toBe(0);
  });

  it('2 個目のプログラムのリンク失敗でもリソースを解放する', () => {
    const { gl, live } = createGl();
    vi.spyOn(gl, 'getProgramParameter').mockReturnValueOnce(true).mockReturnValueOnce(false);
    expect(() => new WebGL2Renderer(createCanvas(() => gl))).toThrow(/リンク/);
    expect(live.size).toBe(0);
  });

  it('dispose でプログラムの使用を終了し、復元イベントで再生成しない', () => {
    const { renderer, engine, canvas, gl, live } = setup();
    spawn(engine, 0, 0);
    renderer.render(engine, new Camera(), options);
    renderer.dispose();
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(live.size).toBe(0);
    expect(gl.useProgram).toHaveBeenLastCalledWith(null);
  });

  it('参照されなくなったテクスチャを一定フレーム後に削除し、再表示時に転送し直す', () => {
    const { renderer, engine, uploads, gl } = setup();
    spawn(engine, 0, 0);
    const away = new Camera(10000, 0, 8);
    renderer.render(engine, new Camera(), options);
    for (let i = 0; i < UNUSED_FRAME_LIMIT - 1; i++) renderer.render(engine, away, options);
    expect(gl.deleteTexture).not.toHaveBeenCalled();
    for (let i = 0; i < 60; i++) renderer.render(engine, away, options);
    expect(gl.deleteTexture).toHaveBeenCalledOnce();
    renderer.render(engine, new Camera(), options);
    expect(uploads).toHaveLength(2);
  });

  it('表示し続けているチャンクは削除しない', () => {
    const { renderer, engine, uploads, gl } = setup();
    spawn(engine, 0, 0);
    for (let i = 0; i < UNUSED_FRAME_LIMIT * 3; i++) renderer.render(engine, new Camera(), options);
    expect(gl.deleteTexture).not.toHaveBeenCalled();
    expect(uploads).toHaveLength(1);
  });

  it('dispose で全リソースを解放し、以後の描画と二重の dispose は無視する', () => {
    const { renderer, engine, live, draws } = setup();
    spawn(engine, 0, 0);
    renderer.render(engine, new Camera(), options);
    expect(live.size).toBeGreaterThan(0);
    renderer.dispose();
    expect(live.size).toBe(0);
    renderer.dispose();
    draws.length = 0;
    renderer.render(engine, new Camera(), options);
    renderer.drawPreview(new Camera(), [[0, 0]], COLOR);
    expect(draws).toEqual([]);
  });

  it('コンテキスト喪失中は描画せず、復元後に転送し直す', () => {
    const { renderer, engine, canvas, uploads } = setup();
    spawn(engine, 0, 0);
    renderer.render(engine, new Camera(), options);
    const lost = new Event('webglcontextlost', { cancelable: true });
    canvas.dispatchEvent(lost);
    expect(lost.defaultPrevented).toBe(true);
    renderer.render(engine, new Camera(), options);
    expect(uploads).toHaveLength(1);
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    renderer.render(engine, new Camera(), options);
    expect(uploads).toHaveLength(2);
  });
});

describe('描画', () => {
  it('端数ミップに 1px を確保し、有限盤面のサイズ変更後にも余分な画素を描かない', () => {
    const { renderer, gl, draws } = setup();
    for (const [size, scale, center] of [
      [33, 0.25, 32],
      [35, 0.5, 34],
    ] as const) {
      const engine = createWorldEngine({ width: size, height: size });
      spawn(engine, size - 1, size - 1);
      renderer.render(engine, new Camera(center, center, scale), options);
      expect(draws.at(-1)?.values.slice(2, 4)).toEqual([161, 161]);
      expect(draws.at(-1)?.values.slice(-4)).toEqual([0, 0, size, size]);
    }
    expect(gl.deleteTexture).toHaveBeenCalledOnce();
  });

  it('ミップマップは縮小時だけ、内容が変わったときに生成する', () => {
    const { renderer, engine, gl } = setup();
    const lod = () =>
      vi
        .mocked(gl.uniform1i)
        .mock.calls.filter(([location]) => (location as unknown) === 'u_lod')
        .at(-1)?.[1];
    spawn(engine, 0, 0);
    renderer.render(engine, new Camera(0, 0, 1), options);
    expect(gl.generateMipmap).not.toHaveBeenCalled();
    expect(lod()).toBe(0);
    renderer.render(engine, new Camera(0, 0, 0.6), options);
    expect(lod()).toBe(1);
    renderer.render(engine, new Camera(0, 0, 0.25), options);
    expect(lod()).toBe(2);
    expect(gl.generateMipmap).toHaveBeenCalledOnce();
    spawn(engine, 1, 0);
    renderer.render(engine, new Camera(0, 0, 0.25), options);
    expect(gl.generateMipmap).toHaveBeenCalledTimes(2);
  });

  it('グリッドは 6px から、外枠は有限ワールドのときだけ描く', () => {
    const { renderer, engine, draws } = setup();
    const count = (cellSize: number, patch: Partial<RenderOptions>) => {
      draws.length = 0;
      renderer.render(engine, new Camera(4, 4, cellSize), { ...options, ...patch });
      return draws.map((draw) => draw.count);
    };
    expect(count(5.99, { showGrid: true })).toEqual([]);
    expect(count(6, { showGrid: true })).toEqual([1]);
    expect(count(6, { showGrid: false })).toEqual([]);
    expect(count(5, { finiteBounds: { width: 8, height: 8 } })).toEqual([4]);
    expect(draws[0]?.values).toEqual(
      [
        [139, 139, 181, 140],
        [139, 180, 181, 181],
        [139, 140, 140, 180],
        [180, 140, 181, 180],
      ].flat(),
    );
  });

  it('プレビューは負座標にも描き、縮小時に同じピクセルを重ね塗りしない', () => {
    const { renderer, draws, gl } = setup();
    renderer.drawPreview(new Camera(0, 0, 8), [[-1, -2]], 0xff0000, 0.25);
    expect(draws).toEqual([{ count: 1, values: [152, 144, 160, 152] }]);
    expect(gl.uniform4f).toHaveBeenCalledWith('u_color', 1, 0, 0, 0.25);
    const row = [0, 1, 2, 3, 4].map((x) => [x, 0] as const);
    renderer.drawPreview(new Camera(0, 0, 0.25), row, 0xff0000);
    expect(draws[1]?.count).toBe(2);
    renderer.drawPreview(new Camera(), [], 0xff0000);
    expect(draws).toHaveLength(2);
  });

  it('int32 の端でも画面座標は精度を失わない', () => {
    const { renderer, engine, draws } = setup();
    spawn(engine, 2147483647, -2147483648);
    renderer.render(engine, new Camera(2147483647, -2147483648, 8), options);
    // チャンクの左上（ローカル 31, 0 が画面中央）から、可視部分だけを描く
    expect(draws[0]?.values.slice(0, 6)).toEqual([0, 160, 168, 320, 0, 160]);
  });
});

describe('createWorldRenderer', () => {
  const context2d = {};

  it('WebGL2 を優先し、canvas2d を指定すれば webgl2 を取得しない', () => {
    const { gl } = createGl();
    const canvas = createCanvas((type) => (type === 'webgl2' ? gl : context2d));
    expect(createWorldRenderer(canvas)).toBeInstanceOf(WebGL2Renderer);
    const other = createCanvas(() => context2d);
    const renderer = createWorldRenderer(other, 'canvas2d');
    expect(renderer).toBeInstanceOf(Canvas2DRenderer);
    expect(renderer.backend).toBe('canvas2d');
    expect(other.getContext).not.toHaveBeenCalledWith('webgl2', expect.anything());
  });

  it('コンテキストを取得できなければ Canvas2D になる', () => {
    const canvas = createCanvas((type) => (type === '2d' ? context2d : null));
    expect(createWorldRenderer(canvas).backend).toBe('canvas2d');
  });

  it('使い捨て canvas の WebGL2 取得が例外になっても Canvas2D へ切り替える', () => {
    const probe = createCanvas(() => {
      throw new Error('WebGL2 disabled');
    });
    const canvas = createCanvas((type) => (type === '2d' ? context2d : null));
    Object.assign(canvas, { ownerDocument: { createElement: () => probe } });
    expect(createWorldRenderer(canvas).backend).toBe('canvas2d');
  });

  it('シェーダのコンパイル失敗は使い捨ての canvas で検出し、本番の canvas を 2d 用に残す', () => {
    const { gl } = createGl({ compiles: false });
    const probe = createCanvas((type) => (type === 'webgl2' ? gl : null));
    const canvas = createCanvas((type) => (type === '2d' ? context2d : gl));
    Object.assign(canvas, { ownerDocument: { createElement: () => probe } });
    expect(createWorldRenderer(canvas).backend).toBe('canvas2d');
    expect(vi.mocked(canvas.getContext).mock.calls.map(([type]) => type)).toEqual(['2d']);
  });
});
