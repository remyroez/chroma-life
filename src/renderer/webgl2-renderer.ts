import type { WorldEngine } from '../core';
import { ChunkTextureCache, MAX_LOD } from './chunk-texture-cache';
import { createScreenAxis, GRID_MIN_CELL_SIZE } from './screen';
import type { Camera, RenderOptions, WorldRenderer } from './types';
import {
  CHUNK_FRAGMENT_SHADER,
  CHUNK_VERTEX_SHADER,
  RECT_FRAGMENT_SHADER,
  RECT_VERTEX_SHADER,
} from './webgl2-shaders';

/** a_rect(4) + a_origin(2) + a_tile(4) */
const CHUNK_INSTANCE_FLOATS = 10;
const RECT_INSTANCE_FLOATS = 4;
const LINE_COLOR = 0x94a3b8;
const GRID_ALPHA = 0.14;
const BOUNDS_ALPHA = 0.55;

interface Program {
  readonly program: WebGLProgram;
  readonly uniforms: Readonly<Record<string, WebGLUniformLocation | null>>;
  readonly vao: WebGLVertexArrayObject;
}

/** コンテキスト喪失時に作り直す GPU リソース */
interface Resources {
  readonly chunk: Program;
  readonly rect: Program;
  readonly instances: WebGLBuffer;
  readonly cache: ChunkTextureCache;
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('シェーダを生成できません');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`シェーダのコンパイルに失敗しました: ${log}`);
  }
  return shader;
}

/** `attributes` は location 0 から順に並ぶ、インスタンスごとの float 属性の要素数。 */
function createProgram(
  gl: WebGL2RenderingContext,
  sources: { vertex: string; fragment: string },
  uniformNames: readonly string[],
  instances: WebGLBuffer,
  attributes: readonly number[],
): Program {
  const program = gl.createProgram();
  if (!program) throw new Error('プログラムを生成できません');
  let vao: WebGLVertexArrayObject;
  try {
    for (const [type, source] of [
      [gl.VERTEX_SHADER, sources.vertex],
      [gl.FRAGMENT_SHADER, sources.fragment],
    ] as const) {
      const shader = compileShader(gl, type, source);
      gl.attachShader(program, shader);
      // アタッチ中は削除が保留される。後続のコンパイル失敗時も program とともに解放される。
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`シェーダのリンクに失敗しました: ${gl.getProgramInfoLog(program)}`);
    }
    vao = gl.createVertexArray();
    if (!vao) throw new Error('頂点配列を生成できません');
  } catch (error) {
    gl.deleteProgram(program);
    throw error;
  }

  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, instances);
  const stride = attributes.reduce((sum, size) => sum + size, 0) * 4;
  let offset = 0;
  attributes.forEach((size, location) => {
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride, offset);
    gl.vertexAttribDivisor(location, 1);
    offset += size * 4;
  });
  gl.bindVertexArray(null);

  const uniforms = Object.fromEntries(
    uniformNames.map((name) => [name, gl.getUniformLocation(program, name)]),
  );
  return { program, uniforms, vao };
}

function deleteProgram(gl: WebGL2RenderingContext, { program, vao }: Program): void {
  gl.deleteVertexArray(vao);
  gl.deleteProgram(program);
}

function createResources(gl: WebGL2RenderingContext): Resources {
  const instances = gl.createBuffer();
  if (!instances) throw new Error('インスタンスバッファを生成できません');
  let chunk: Program | undefined;
  let rect: Program;
  try {
    chunk = createProgram(
      gl,
      { vertex: CHUNK_VERTEX_SHADER, fragment: CHUNK_FRAGMENT_SHADER },
      ['u_viewport', 'u_scale', 'u_lod', 'u_cells'],
      instances,
      [4, 2, 4],
    );
    rect = createProgram(
      gl,
      { vertex: RECT_VERTEX_SHADER, fragment: RECT_FRAGMENT_SHADER },
      ['u_viewport', 'u_color', 'u_gridOrigin', 'u_gridScale'],
      instances,
      [4],
    );
  } catch (error) {
    if (chunk) deleteProgram(gl, chunk);
    gl.deleteBuffer(instances);
    throw error;
  }
  gl.disable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  return { chunk, rect, instances, cache: new ChunkTextureCache(gl) };
}

/**
 * WebGL2 レンダラ。チャンクをテクスチャへ差分転送し、テクスチャごとに 1 回のインスタンス描画で表示する。
 *
 * int32 の広い座標でも誤差が出ないよう、ワールド座標から画面座標への変換は倍精度の JS 側で済ませ、
 * シェーダにはビューポート相対の値だけを渡す。セルとピクセルの対応は `Canvas2DRenderer` と一致する。
 * 有限ワールドは盤面全体を 1 枚のテクスチャにするため、一辺が `MAX_TEXTURE_SIZE` 以下であること。
 *
 * WebGL2 を利用できない場合、コンストラクタはエラーを投げる（`createWorldRenderer` を使うこと）。
 */
export class WebGL2Renderer implements WorldRenderer {
  readonly backend = 'webgl2';

  private readonly canvas: HTMLCanvasElement;
  private readonly gl: WebGL2RenderingContext;
  /** コンテキスト喪失中と破棄後は `null` */
  private resources: Resources | null;
  private width = 0;
  private height = 0;
  private dpr = 1;
  /** `version` はエンジンごとの通し番号なので、エンジンが替わったらキャッシュを捨てる */
  private lastEngine: WorldEngine | null = null;
  private staging = new Float32Array(1024);

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
    });
    if (!gl) throw new Error('WebGL2 コンテキストを取得できません');
    this.canvas = canvas;
    this.gl = gl;
    this.resources = createResources(gl);
    canvas.addEventListener('webglcontextlost', this.onContextLost);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored);
  }

  resize(width: number, height: number, dpr: number): void {
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
  }

  render(engine: WorldEngine, camera: Camera, options: RenderOptions): void {
    const { gl, resources } = this;
    if (!resources || this.width <= 0 || this.height <= 0) return;
    if (engine !== this.lastEngine) {
      resources.cache.clear();
      this.lastEngine = engine;
    }
    const background = options.backgroundColor;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(
      ((background >>> 16) & 0xff) / 255,
      ((background >>> 8) & 0xff) / 255,
      (background & 0xff) / 255,
      1,
    );
    gl.clear(gl.COLOR_BUFFER_BIT);

    this.renderChunks(resources, engine, camera, options);
    if (options.showGrid && camera.cellSize >= GRID_MIN_CELL_SIZE) {
      this.renderGrid(resources, camera, options);
    }
    if (options.finiteBounds) this.renderBounds(resources, camera, options.finiteBounds);
    resources.cache.evictUnused();
  }

  /** 配置・ブラシ位置の半透明プレビュー。`cells` はワールドのセル座標。 */
  drawPreview(
    camera: Camera,
    cells: readonly (readonly [number, number])[],
    color: number,
    alpha = 0.45,
  ): void {
    if (!this.resources || this.width <= 0 || this.height <= 0) return;
    const { x: horizontal, y: vertical } = this.transform(camera);
    const rects: number[] = [];
    // 縮小時に同じピクセルへ重なるセルを、重ねて濃く塗らない
    const occupied = new Set<string>();
    for (const [x, y] of cells) {
      const left = horizontal.start(x);
      const top = vertical.start(y);
      const key = `${left},${top}`;
      if (occupied.has(key)) continue;
      occupied.add(key);
      rects.push(
        left,
        top,
        Math.max(left + 1, horizontal.edge(x + 1)),
        Math.max(top + 1, vertical.edge(y + 1)),
      );
    }
    this.drawRects(this.resources, rects, color, alpha);
  }

  /** GPU リソースを解放する。コンテキスト自体は残るため、同じ canvas でレンダラを作り直せる。 */
  dispose(): void {
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    const { gl, resources } = this;
    this.resources = null;
    this.lastEngine = null;
    if (!resources) return;
    resources.cache.clear();
    // 使用中のプログラムは deleteProgram だけでは解放されない。
    // biome-ignore lint/correctness/useHookAtTopLevel: WebGL API
    gl.useProgram(null);
    gl.deleteBuffer(resources.instances);
    deleteProgram(gl, resources.chunk);
    deleteProgram(gl, resources.rect);
  }

  private readonly onContextLost = (event: Event): void => {
    // 既定の動作を止めないと復元イベントが発生しない
    event.preventDefault();
    this.resources = null;
    this.lastEngine = null;
  };

  private readonly onContextRestored = (): void => {
    this.resources = createResources(this.gl);
  };

  private transform(camera: Camera) {
    return {
      x: createScreenAxis(camera.x, camera.cellSize, this.width, this.canvas.width),
      y: createScreenAxis(camera.y, camera.cellSize, this.height, this.canvas.height),
    };
  }

  private renderChunks(
    { chunk: program, instances, cache }: Resources,
    engine: WorldEngine,
    camera: Camera,
    options: RenderOptions,
  ): void {
    const { gl } = this;
    const { x: horizontal, y: vertical } = this.transform(camera);
    const bounds = camera.getVisibleWorldBounds(this.width, this.height);
    const minX = Math.floor(bounds.minX);
    const minY = Math.floor(bounds.minY);
    const maxX = Math.ceil(bounds.maxX) - 1;
    const maxY = Math.ceil(bounds.maxY) - 1;
    const minScale = Math.min(horizontal.scale, vertical.scale);
    // 1 テクセルが 1px 以上になる最小のレベル
    const lod = minScale >= 1 ? 0 : Math.min(MAX_LOD, Math.ceil(-Math.log2(minScale)));
    const texelCells = 2 ** lod;

    cache.beginFrame();
    engine.forEachVisibleChunk(minX, minY, maxX, maxY, (chunk) => {
      const { page, x: tileX, y: tileY } = cache.sync(chunk, options.mode);
      // 盤面が大きくても画面相対の座標が float の精度に収まるよう、可視部分だけを描く
      const x0 = Math.max(0, minX - chunk.originX);
      const y0 = Math.max(0, minY - chunk.originY);
      const x1 = Math.min(chunk.width, maxX + 1 - chunk.originX);
      const y1 = Math.min(chunk.height, maxY + 1 - chunk.originY);
      if (x0 >= x1 || y0 >= y1) return;
      const left = chunk.originX + x0;
      const top = chunk.originY + y0;
      // 盤面末尾の端数テクセルが丸めで 0px になる場合だけ 1px 確保する。
      const right = chunk.originX + x1;
      const bottom = chunk.originY + y1;
      const partialX = x1 === chunk.width ? x1 % texelCells : 0;
      const partialY = y1 === chunk.height ? y1 % texelCells : 0;
      page.instances.push(
        horizontal.edge(left),
        vertical.edge(top),
        horizontal.edge(right) +
          Number(partialX > 0 && horizontal.edge(right) === horizontal.edge(right - partialX)),
        vertical.edge(bottom) +
          Number(partialY > 0 && vertical.edge(bottom) === vertical.edge(bottom - partialY)),
        horizontal.position(left),
        vertical.position(top),
        tileX + x0,
        tileY + y0,
        x1 - x0,
        y1 - y0,
      );
    });

    this.activate(program);
    gl.uniform2f(program.uniforms.u_scale ?? null, horizontal.scale, vertical.scale);
    gl.uniform1i(program.uniforms.u_lod ?? null, lod);
    gl.uniform1i(program.uniforms.u_cells ?? null, 0);
    gl.activeTexture(gl.TEXTURE0);
    for (const page of cache.pages) {
      if (page.instances.length === 0) continue;
      cache.flush(page, lod > 0);
      this.drawInstances(instances, page.instances, CHUNK_INSTANCE_FLOATS);
    }
  }

  private renderGrid(resources: Resources, camera: Camera, options: RenderOptions): void {
    const { x: horizontal, y: vertical } = this.transform(camera);
    const bounds = camera.getVisibleWorldBounds(this.width, this.height);
    let minX = Math.floor(bounds.minX);
    let minY = Math.floor(bounds.minY);
    let maxX = Math.ceil(bounds.maxX);
    let maxY = Math.ceil(bounds.maxY);
    if (options.finiteBounds) {
      minX = Math.max(0, minX);
      minY = Math.max(0, minY);
      maxX = Math.min(options.finiteBounds.width, maxX);
      maxY = Math.min(options.finiteBounds.height, maxY);
    }
    if (minX > maxX || minY > maxY) return;
    this.drawRects(
      resources,
      // 右端・下端の線の 1px を含める
      [
        horizontal.edge(minX),
        vertical.edge(minY),
        horizontal.edge(maxX) + 1,
        vertical.edge(maxY) + 1,
      ],
      LINE_COLOR,
      GRID_ALPHA,
      {
        x: horizontal.position(minX),
        y: vertical.position(minY),
        scaleX: horizontal.scale,
        scaleY: vertical.scale,
      },
    );
  }

  /** 盤面のすぐ外側に外枠を描く。 */
  private renderBounds(
    resources: Resources,
    camera: Camera,
    size: { width: number; height: number },
  ): void {
    const { x: horizontal, y: vertical } = this.transform(camera);
    const line = Math.max(1, Math.round(this.dpr));
    const left = horizontal.edge(0);
    const top = vertical.edge(0);
    const right = horizontal.edge(size.width);
    const bottom = vertical.edge(size.height);
    this.drawRects(
      resources,
      [
        ...[left - line, top - line, right + line, top],
        ...[left - line, bottom, right + line, bottom + line],
        ...[left - line, top, left, bottom],
        ...[right, top, right + line, bottom],
      ],
      LINE_COLOR,
      BOUNDS_ALPHA,
    );
  }

  /** `rects` は物理 px の `[左, 上, 右, 下, ...]`。 */
  private drawRects(
    { rect: program, instances }: Resources,
    rects: readonly number[],
    color: number,
    alpha: number,
    grid = { x: 0, y: 0, scaleX: 0, scaleY: 0 },
  ): void {
    if (rects.length === 0) return;
    const { gl } = this;
    this.activate(program);
    gl.uniform4f(
      program.uniforms.u_color ?? null,
      ((color >>> 16) & 0xff) / 255,
      ((color >>> 8) & 0xff) / 255,
      (color & 0xff) / 255,
      alpha,
    );
    gl.uniform2f(program.uniforms.u_gridOrigin ?? null, grid.x, grid.y);
    gl.uniform2f(program.uniforms.u_gridScale ?? null, grid.scaleX, grid.scaleY);
    this.drawInstances(instances, rects, RECT_INSTANCE_FLOATS);
  }

  private activate({ program, uniforms, vao }: Program): void {
    const { gl } = this;
    // biome-ignore lint/correctness/useHookAtTopLevel: WebGL の API であり React のフックではない
    gl.useProgram(program);
    gl.bindVertexArray(vao);
    gl.uniform2f(uniforms.u_viewport ?? null, this.canvas.width, this.canvas.height);
  }

  private drawInstances(
    buffer: WebGLBuffer,
    values: readonly number[],
    floatsPerInstance: number,
  ): void {
    const { gl } = this;
    if (this.staging.length < values.length) this.staging = new Float32Array(values.length * 2);
    this.staging.set(values);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.staging.subarray(0, values.length), gl.DYNAMIC_DRAW);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, values.length / floatsPerInstance);
  }
}
