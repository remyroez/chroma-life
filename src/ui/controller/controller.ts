import {
  applyScenario,
  type CellSnapshot,
  createWorldEngine,
  DEFAULT_COLOR,
  DEFAULT_RULE,
  DEMO_SCENARIOS,
  findPatternStamp,
  isWorldCoordinate,
  maskRule,
  PATTERN_STAMPS,
  parseWorldJson,
  type RlePattern,
  rotateCells90,
  serializeWorldToJson,
  toChunkCoordinate,
  type WorldEngine,
  type WorldOptions,
  type WorldTopology,
} from '../../core';
import {
  Camera,
  createWorldRenderer,
  getRuleDisplayColor,
  type RendererBackend,
  type RenderMode,
  type WorldBounds,
  type WorldRenderer,
} from '../../renderer';
import {
  CUSTOM_STAMP_ID,
  type CustomStamp,
  createCustomStamp,
  getPatternBounds,
} from './custom-stamp';
import { type BrushSize, brushCells, forEachLineCell } from './editing';
import { History, type Patch, UniformChanges } from './history';
import { type LoopStats, MAX_TPS, SimulationLoop } from './simulation-loop';
import { Store } from './store';

export type Tool = 'pen' | 'eraser' | 'eyedropper' | 'stamp' | 'hand';

export type Modal = 'io' | 'help';

export const MAX_WORLD_SIZE = 2048;
/** JSON 読込の上限（ブラウザのフリーズ・メモリ不足の防止） */
export const MAX_IMPORT_CELLS = MAX_WORLD_SIZE * MAX_WORLD_SIZE;
export const MAX_IMPORT_CHUNKS = 65_536;
const DEAD: CellSnapshot = { alive: false, color: 0, rule: 0 };
const BACKGROUND_COLOR = 0x0b0f17;
const ERASER_PREVIEW_COLOR = 0xe2e8f0;

/** 無限ワールドではセル数のほか、実際にメモリを確保するチャンクの数も制限する。 */
function checkImportChunk(chunks: Set<string>, x: number, y: number): void {
  chunks.add(`${toChunkCoordinate(x)},${toChunkCoordinate(y)}`);
  if (chunks.size > MAX_IMPORT_CHUNKS) {
    throw new RangeError('セルが広範囲に散らばりすぎていて読み込めません');
  }
}

export interface UiState {
  tool: Tool;
  brushSize: BrushSize;
  brushColor: number;
  brushRule: number;
  stampId: string;
  stampRotation: number;
  /** RLE から読み込んだスタンプ（`stampId === 'custom'` で使う） */
  customStamp: CustomStamp | null;
  modal: Modal | null;
  canUndo: boolean;
  canRedo: boolean;
  mode: RenderMode;
  showGrid: boolean;
  playing: boolean;
  tps: number;
  maxSpeed: boolean;
  options: Readonly<WorldOptions>;
  /** 希望する描画方式。利用できなければ `activeBackend` が別の方式になる */
  preferredBackend: RendererBackend;
  /** 実際に使用中の描画方式（canvas の接続前は `null`） */
  activeBackend: RendererBackend | null;
}

export interface HoverState {
  cell: {
    x: number;
    y: number;
    inside: boolean;
    alive: boolean;
    color: number;
    rule: number;
  } | null;
}

/** 全生存セルを含む矩形（`maxX` / `maxY` は外側の辺）。生存セルがなければ `null`。 */
function getAliveBounds(engine: WorldEngine): WorldBounds | null {
  if (engine.population === 0) return null;
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  engine.forEachAliveCell((x, y) => {
    bounds.minX = Math.min(bounds.minX, x);
    bounds.minY = Math.min(bounds.minY, y);
    bounds.maxX = Math.max(bounds.maxX, x + 1);
    bounds.maxY = Math.max(bounds.maxY, y + 1);
  });
  return bounds;
}

/**
 * 無限ワールドの `[min, max)` を一辺 `size` の盤面へ移すときの 1 軸分の移動量。
 * 原点を盤面の中央に合わせ、それでははみ出すが全体は収まる場合だけ最小限ずらす。
 */
function offsetIntoFinite(size: number, min: number, max: number): number {
  const centered = Math.floor(size / 2);
  if (max - min > size) return centered;
  return Math.min(size - max, Math.max(-min, centered));
}

/**
 * シミュレーション・カメラ・ループ・描画を保持する、React 外のコントローラ。
 * React へは 3 つのストア（設定・統計・ホバー）だけを公開する。
 */
export class SimulationController {
  readonly camera = new Camera();
  readonly ui: Store<UiState>;
  readonly stats: Store<LoopStats>;
  readonly hover = new Store<HoverState>({ cell: null });
  /** Space キーの状態（キーボードとポインタ入力で共有する） */
  readonly space = { held: false, usedForPan: false };

  private engine: WorldEngine;
  private readonly history = new History();
  /** ドラッグ中は `true`。その間の編集は 1 つのパッチにまとめる */
  private stroking = false;
  private releaseGesture?: () => void;
  private renderer: WorldRenderer | null = null;
  private readonly loop: SimulationLoop;
  private viewport = { width: 0, height: 0 };
  private pointer: { x: number; y: number } | null = null;
  private hoverPos: { x: number; y: number } | null = null;
  private pendingFit = true;

  constructor() {
    const scenario = DEMO_SCENARIOS[0];
    this.engine = createWorldEngine(scenario?.options);
    if (scenario) applyScenario(this.engine, scenario);

    this.loop = new SimulationLoop({
      step: () => {
        // JSON は安全な最大整数の世代も許可する。上限でループを止め、描画は継続する。
        this.engine.step();
        if (this.engine.stepCount === Number.MAX_SAFE_INTEGER) this.pause();
        // 世代が進むと編集差分は盤面と整合しなくなる
        this.history.clear();
        this.syncHistory();
      },
      render: () => this.render(),
      getCounts: () => ({
        stepCount: this.engine.stepCount,
        population: this.engine.population,
      }),
      onStats: (stats) => {
        this.stats.set(stats);
        this.refreshHover();
      },
    });
    this.ui = new Store<UiState>({
      tool: 'pen',
      brushSize: 1,
      brushColor: DEFAULT_COLOR,
      brushRule: DEFAULT_RULE,
      stampId: PATTERN_STAMPS[0]?.id ?? '',
      stampRotation: 0,
      customStamp: null,
      modal: null,
      canUndo: false,
      canRedo: false,
      mode: 'color',
      showGrid: true,
      playing: false,
      tps: this.loop.speed === 'max' ? MAX_TPS : this.loop.speed,
      maxSpeed: false,
      options: this.engine.getOptions(),
      preferredBackend: 'webgl2',
      activeBackend: null,
    });
    this.stats = new Store<LoopStats>({
      stepCount: 0,
      population: this.engine.population,
      fps: 0,
      tps: 0,
    });
  }

  // ---- ライフサイクル・ビューポート ----

  attach(canvas: HTMLCanvasElement): () => void {
    const renderer = createWorldRenderer(canvas, this.ui.getSnapshot().preferredBackend);
    this.renderer = renderer;
    this.ui.set({ activeBackend: renderer.backend });
    // WebGL2 のコンテキストが復元されたら、停止中でも描き直す
    const redraw = () => this.loop.requestRender();
    canvas.addEventListener('webglcontextrestored', redraw);
    this.loop.start();
    return () => {
      canvas.removeEventListener('webglcontextrestored', redraw);
      renderer.dispose();
      if (this.renderer !== renderer) return;
      this.loop.stop();
      this.renderer = null;
      this.ui.set({ activeBackend: null });
    };
  }

  resize(width: number, height: number, dpr: number): void {
    if (width <= 0 || height <= 0) return;
    this.viewport = { width, height };
    this.renderer?.resize(width, height, dpr);
    if (this.pendingFit) {
      this.pendingFit = false;
      this.resetCamera();
    } else {
      this.setPointer(this.pointer);
    }
    // canvas のリサイズは内容を消すため、次フレームを待たず描き直す
    this.render();
  }

  /** 有限ワールドは盤面全体、無限ワールドは全生存セル（なければ原点）を表示する。 */
  resetCamera(): void {
    this.interruptGesture();
    const { topology, width, height } = this.engine.getOptions();
    if (topology === 'finite') {
      this.camera.fitFiniteWorld(width, height, this.viewport.width, this.viewport.height);
    } else {
      const bounds = getAliveBounds(this.engine);
      if (bounds) this.camera.fitBounds(bounds, this.viewport.width, this.viewport.height);
      else this.camera.centerOn(0, 0);
    }
    this.setPointer(this.pointer);
    this.loop.requestRender();
  }

  panBy(dx: number, dy: number): void {
    this.camera.panByScreenDelta(dx, dy);
    this.loop.requestRender();
  }

  zoomAt(factor: number, sx: number, sy: number): void {
    this.camera.zoomAtScreenPoint(factor, sx, sy, this.viewport.width, this.viewport.height);
    this.loop.requestRender();
  }

  cellAt(sx: number, sy: number): { x: number; y: number } {
    const p = this.camera.screenToWorld(sx, sy, this.viewport.width, this.viewport.height);
    return { x: p.cellX, y: p.cellY };
  }

  // ---- 再生制御 ----

  togglePlay(): void {
    this.interruptGesture();
    if (this.engine.stepCount === Number.MAX_SAFE_INTEGER) return;
    const playing = !this.ui.getSnapshot().playing;
    this.loop.setPlaying(playing);
    this.ui.set({ playing });
  }

  stepOnce(): void {
    this.interruptGesture();
    this.pause();
    if (this.engine.stepCount === Number.MAX_SAFE_INTEGER) return;
    this.loop.stepOnce();
    this.publishCounts();
  }

  setTps(tps: number): void {
    this.loop.speed = tps;
    const speed = this.loop.speed;
    if (typeof speed === 'number') this.ui.set({ tps: speed, maxSpeed: false });
  }

  setMaxSpeed(maxSpeed: boolean): void {
    this.loop.speed = maxSpeed ? 'max' : this.ui.getSnapshot().tps;
    this.ui.set({ maxSpeed });
  }

  /** 全生存セルを消して世代数を戻す（Undo 可能）。 */
  clear(): void {
    this.interruptGesture();
    const cells = new UniformChanges(this.engine.population, DEAD);
    this.engine.forEachAliveCell((x, y, color, rule) => {
      cells.add(x, y, { alive: true, color, rule });
    });
    this.history.recordStep(this.engine.stepCount, 0);
    this.engine.clear();
    this.history.commit(cells);
    this.syncHistory();
    this.afterEdit();
  }

  // ---- Undo / Redo ----

  undo(): void {
    this.interruptGesture();
    const patch = this.history.undo();
    if (patch) this.applyPatch(patch, 'before');
  }

  redo(): void {
    this.interruptGesture();
    const patch = this.history.redo();
    if (patch) this.applyPatch(patch, 'after');
  }

  beginStroke(): void {
    this.endStroke();
    this.stroking = true;
  }

  /** ストロークを確定する。開始していなければ何もしない。 */
  endStroke(): void {
    if (!this.stroking) return;
    this.stroking = false;
    this.history.commit();
    this.syncHistory();
  }

  /** コマンドで編集を中断するとき、キャプチャ・タップ待ちも同時に解除する。 */
  onGestureInterrupt(release: () => void): () => void {
    this.releaseGesture = release;
    return () => {
      if (this.releaseGesture === release) this.releaseGesture = undefined;
    };
  }

  private interruptGesture(): void {
    this.releaseGesture?.();
    this.endStroke();
  }

  // ---- モーダル ----

  openModal(modal: Modal): void {
    this.interruptGesture();
    this.space.held = false;
    this.setPointer(null);
    this.ui.set({ modal });
  }

  closeModal(): void {
    this.ui.set({ modal: null });
  }

  // ---- 保存・読込 ----

  exportJson(name: string): string {
    const trimmed = name.trim();
    return JSON.stringify(
      serializeWorldToJson(this.engine, {
        ...(trimmed && { name: trimmed }),
        createdAt: new Date().toISOString(),
      }),
    );
  }

  /** JSON v1 を復元する。不正な入力はエラーを投げ、現在のワールドは変更しない。 */
  importJson(text: string): void {
    const { options, step, cells } = parseWorldJson(text, MAX_IMPORT_CELLS);
    if (
      options.topology === 'finite' &&
      (options.width > MAX_WORLD_SIZE || options.height > MAX_WORLD_SIZE)
    ) {
      throw new RangeError(`サイズは ${MAX_WORLD_SIZE} 以下です`);
    }
    if (options.topology === 'infinite') {
      const chunks = new Set<string>();
      for (const [x, y] of cells) checkImportChunk(chunks, x, y);
    }
    const next = createWorldEngine(options, step);
    for (const [x, y, color, rule] of cells) next.setCell(x, y, color, rule);
    this.pause();
    this.replaceEngine(next);
  }

  /** RLE パターンをカスタムスタンプに登録し、スタンプツールへ切り替える。 */
  registerStamp(pattern: RlePattern, rule?: number): void {
    const customStamp = createCustomStamp(pattern, rule);
    this.interruptGesture();
    this.ui.set({ tool: 'stamp', stampId: CUSTOM_STAMP_ID, stampRotation: 0, customStamp });
    this.loop.requestRender();
  }

  removeCustomStamp(): void {
    this.interruptGesture();
    const selected = this.ui.getSnapshot().stampId === CUSTOM_STAMP_ID;
    this.ui.set({
      customStamp: null,
      ...(selected && { stampId: PATTERN_STAMPS[0]?.id ?? '', stampRotation: 0 }),
    });
    this.loop.requestRender();
  }

  /** 有限ワールドは盤面中央、無限ワールドはカメラ中心へパターンを直接配置する。 */
  placeAtCenter(pattern: RlePattern, rule?: number): void {
    const bounds = getPatternBounds(pattern);
    const { topology, width, height } = this.engine.getOptions();
    const center =
      topology === 'finite'
        ? { x: Math.floor(width / 2), y: Math.floor(height / 2) }
        : { x: Math.floor(this.camera.x), y: Math.floor(this.camera.y) };
    const left = center.x - Math.floor(bounds.width / 2);
    const top = center.y - Math.floor(bounds.height / 2);
    const { brushColor, brushRule } = this.ui.getSnapshot();
    const cell = { alive: true, color: brushColor & 0xffffff, rule: maskRule(rule ?? brushRule) };
    const cells = new UniformChanges(
      Math.min(pattern.cells.length, topology === 'finite' ? width * height : Infinity),
      cell,
    );
    // 疎なパターンは生存セル数が少なくても膨大なチャンクを確保し得る。書き込み前に検証する。
    const chunks =
      topology === 'infinite' && pattern.cells.length > MAX_IMPORT_CHUNKS
        ? new Set<string>()
        : null;
    for (const [px, py] of pattern.cells) {
      const x = left + (px - bounds.minX);
      const y = top + (py - bounds.minY);
      if (!this.isInsideWorld(x, y)) continue;
      if (chunks) checkImportChunk(chunks, x, y);
      cells.add(x, y, this.engine.getCell(x, y));
    }
    this.interruptGesture();
    for (const { x, y } of cells) this.writeCell(x, y, cell);
    this.history.commit(cells);
    this.syncHistory();
    this.afterEdit();
  }

  // ---- 設定 ----

  setBrush(
    patch: Partial<
      Pick<UiState, 'tool' | 'brushSize' | 'brushColor' | 'brushRule' | 'stampId' | 'stampRotation'>
    >,
  ): void {
    if (patch.tool && patch.tool !== this.ui.getSnapshot().tool) this.interruptGesture();
    this.ui.set(patch);
    this.loop.requestRender();
  }

  rotateStamp(): void {
    this.setBrush({ stampRotation: (this.ui.getSnapshot().stampRotation + 1) % 4 });
  }

  setView(patch: Partial<Pick<UiState, 'mode' | 'showGrid'>>): void {
    this.ui.set(patch);
    this.loop.requestRender();
  }

  /** 描画方式の希望を変える。canvas の作り直しと再接続は `ViewportCanvas` が行う。 */
  setPreferredBackend(preferredBackend: RendererBackend): void {
    this.ui.set({ preferredBackend });
  }

  toggleMode(): void {
    this.setView({ mode: this.ui.getSnapshot().mode === 'color' ? 'rule' : 'color' });
  }

  toggleGrid(): void {
    this.setView({ showGrid: !this.ui.getSnapshot().showGrid });
  }

  /** サイズ・トポロジ以外のワールド設定を反映する。不正値はエラー。 */
  setOptions(patch: Partial<WorldOptions>): void {
    this.engine.setOptions(patch);
    this.ui.set({ options: this.engine.getOptions() });
    this.loop.requestRender();
  }

  /** 新しいサイズでエンジンを作り直す。生存セルは中央を揃えて引き継ぐ（はみ出しは破棄）。 */
  resizeWorld(width: number, height: number): void {
    const old = this.engine.getOptions();
    if (old.topology !== 'finite') throw new Error('無限ワールドのサイズは変更できません');
    for (const size of [width, height]) {
      if (size > MAX_WORLD_SIZE) throw new RangeError(`サイズは ${MAX_WORLD_SIZE} 以下です`);
    }
    this.rebuildWorld(
      { width, height },
      Math.floor(width / 2) - Math.floor(old.width / 2),
      Math.floor(height / 2) - Math.floor(old.height / 2),
    );
  }

  /**
   * 有限・無限を切り替える。有限ワールドの中央と無限ワールドの原点を対応させてセルを引き継ぐ。
   * 有限へ戻すときは直前のサイズを使い、盤面に収まらないセルは破棄する。
   */
  setTopology(topology: WorldTopology): void {
    const { topology: current, width, height } = this.engine.getOptions();
    if (topology === current) return;
    if (topology === 'infinite') {
      this.rebuildWorld({ topology }, -Math.floor(width / 2), -Math.floor(height / 2));
      return;
    }
    const { minX, minY, maxX, maxY } = getAliveBounds(this.engine) ?? {
      minX: 0,
      minY: 0,
      maxX: 0,
      maxY: 0,
    };
    this.rebuildWorld(
      { topology },
      offsetIntoFinite(width, minX, maxX),
      offsetIntoFinite(height, minY, maxY),
    );
  }

  loadScenario(id: string): void {
    const scenario = DEMO_SCENARIOS.find((s) => s.id === id);
    if (!scenario) return;
    const next = createWorldEngine(scenario.options);
    applyScenario(next, scenario);
    this.pause();
    this.replaceEngine(next);
  }

  // ---- 編集 ----

  /** ストロークの 1 区間（始点と終点が同じなら 1 点）を現在のツールで適用する。 */
  stroke(from: { x: number; y: number }, to: { x: number; y: number }): void {
    const { tool, brushSize, brushColor, brushRule, modal } = this.ui.getSnapshot();
    if (modal || (tool !== 'pen' && tool !== 'eraser')) return;
    const next = tool === 'pen' ? { alive: true, color: brushColor, rule: brushRule } : DEAD;
    forEachLineCell(from.x, from.y, to.x, to.y, (x, y) => {
      for (const [cx, cy] of brushCells(x, y, brushSize)) {
        this.editCell(cx, cy, next);
      }
    });
    this.finishEdit();
  }

  /** クリックで 1 回だけ作用するツール（スタンプ・スポイト） */
  click(at: { x: number; y: number }): void {
    const { tool, brushColor, modal } = this.ui.getSnapshot();
    if (modal) return;
    if (tool === 'stamp') {
      const next = { alive: true, color: brushColor, rule: this.stampRule() };
      for (const [x, y] of this.stampCells(at)) this.editCell(x, y, next);
      this.finishEdit();
    } else if (tool === 'eyedropper') {
      const cell = this.engine.getCell(at.x, at.y);
      if (cell.alive) this.setBrush({ brushColor: cell.color, brushRule: cell.rule });
    }
  }

  /** カメラリセット・リサイズ時に、動いていないカーソルの直下も再計算する。 */
  setPointer(point: { x: number; y: number } | null): void {
    this.pointer = point;
    this.setHover(point && this.cellAt(point.x, point.y));
  }

  setHover(pos: { x: number; y: number } | null): void {
    if (pos?.x === this.hoverPos?.x && pos?.y === this.hoverPos?.y) return;
    this.hoverPos = pos;
    this.refreshHover();
    this.loop.requestRender();
  }

  // ---- 内部 ----

  private pause(): void {
    this.loop.setPlaying(false);
    this.ui.set({ playing: false });
  }

  /** 設定を変えたエンジンへ、生存セルを `(dx, dy)` だけ移動して引き継ぐ。世代数は維持する。 */
  private rebuildWorld(patch: Partial<WorldOptions>, dx: number, dy: number): void {
    const previous = this.engine;
    const next = createWorldEngine({ ...previous.getOptions(), ...patch }, previous.stepCount);
    previous.forEachAliveCell((x, y, color, rule) => next.setCell(x + dx, y + dy, color, rule));
    this.replaceEngine(next);
  }

  private replaceEngine(engine: WorldEngine): void {
    this.engine = engine;
    this.history.clear();
    this.syncHistory();
    this.ui.set({ options: engine.getOptions() });
    this.resetCamera();
    this.publishCounts();
  }

  /** 1 セルを書き換えて差分を記録する。ワールド外は無視する。 */
  private editCell(x: number, y: number, next: CellSnapshot): void {
    if (!this.isInsideWorld(x, y)) return;
    const before = this.engine.getCell(x, y);
    this.writeCell(x, y, next);
    this.history.record(x, y, before, this.engine.getCell(x, y));
  }

  private writeCell(x: number, y: number, cell: CellSnapshot): void {
    if (cell.alive) this.engine.setCell(x, y, cell.color, cell.rule);
    else this.engine.deleteCell(x, y);
  }

  private finishEdit(): void {
    if (!this.stroking) this.history.commit();
    this.syncHistory();
    this.afterEdit();
  }

  private applyPatch(patch: Patch, side: 'before' | 'after'): void {
    const step = patch.step?.[side];
    // 世代数を変更するパッチはクリアのみ。空のエンジンへ直接復元し、二重コピーを避ける。
    if (step !== undefined && side === 'after') {
      this.engine.clear();
    } else {
      if (step !== undefined) this.engine = createWorldEngine(this.engine.getOptions(), step);
      for (const change of patch.cells) this.writeCell(change.x, change.y, change[side]);
      if (step !== undefined) {
        if (step === Number.MAX_SAFE_INTEGER) this.pause();
        this.ui.set({ options: this.engine.getOptions() });
      }
    }
    this.syncHistory();
    this.afterEdit();
  }

  private syncHistory(): void {
    this.ui.set({ canUndo: this.history.canUndo, canRedo: this.history.canRedo });
  }

  private afterEdit(): void {
    this.loop.requestRender();
    this.publishCounts();
  }

  private publishCounts(): void {
    this.stats.set({ stepCount: this.engine.stepCount, population: this.engine.population });
    this.refreshHover();
  }

  private refreshHover(): void {
    const pos = this.hoverPos;
    if (!pos) {
      this.hover.set({ cell: null });
      return;
    }
    const inside = this.isInsideWorld(pos.x, pos.y);
    const { alive, color, rule } = this.engine.getCell(pos.x, pos.y);
    const prev = this.hover.getSnapshot().cell;
    if (
      prev &&
      prev.x === pos.x &&
      prev.y === pos.y &&
      prev.inside === inside &&
      prev.alive === alive &&
      prev.color === color &&
      prev.rule === rule
    ) {
      return;
    }
    this.hover.set({ cell: { ...pos, inside, alive, color, rule } });
  }

  private isInsideWorld(x: number, y: number): boolean {
    const { topology, width, height } = this.engine.getOptions();
    return topology === 'finite'
      ? x >= 0 && y >= 0 && x < width && y < height
      : isWorldCoordinate(x) && isWorldCoordinate(y);
  }

  /** 選択中スタンプが配置するセルのルール */
  private stampRule(): number {
    const { stampId, customStamp, brushRule } = this.ui.getSnapshot();
    return (stampId === CUSTOM_STAMP_ID ? customStamp?.rule : undefined) ?? brushRule;
  }

  private stampCells(at: { x: number; y: number }): [number, number][] {
    const { stampId, stampRotation, customStamp } = this.ui.getSnapshot();
    const pattern = stampId === CUSTOM_STAMP_ID ? customStamp : findPatternStamp(stampId);
    if (!pattern) return [];
    const turned = stampRotation % 2 === 1;
    const left = at.x - Math.floor((turned ? pattern.height : pattern.width) / 2);
    const top = at.y - Math.floor((turned ? pattern.width : pattern.height) / 2);
    return rotateCells90(pattern.cells, stampRotation).map(([x, y]) => [left + x, top + y]);
  }

  private render(): void {
    const renderer = this.renderer;
    if (!renderer) return;
    const { mode, showGrid, tool, brushSize, brushColor, brushRule, options } =
      this.ui.getSnapshot();
    renderer.render(this.engine, this.camera, {
      mode,
      showGrid,
      backgroundColor: BACKGROUND_COLOR,
      finiteBounds:
        options.topology === 'finite'
          ? { width: options.width, height: options.height }
          : undefined,
    });

    const pos = this.hoverPos;
    if (!pos || (tool !== 'stamp' && tool !== 'pen' && tool !== 'eraser')) return;
    const cells = tool === 'stamp' ? this.stampCells(pos) : brushCells(pos.x, pos.y, brushSize);
    const visible = cells.filter(([x, y]) => this.isInsideWorld(x, y));
    if (!visible.length) return;
    const rule = tool === 'stamp' ? this.stampRule() : brushRule;
    const color = mode === 'rule' ? getRuleDisplayColor(rule) : brushColor;
    if (tool === 'eraser') renderer.drawPreview(this.camera, visible, ERASER_PREVIEW_COLOR, 0.25);
    else renderer.drawPreview(this.camera, visible, color);
  }
}
