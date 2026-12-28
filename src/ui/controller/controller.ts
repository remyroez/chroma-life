import {
  applyScenario,
  createWorldEngine,
  DEFAULT_COLOR,
  DEFAULT_RULE,
  DEMO_SCENARIOS,
  findPatternStamp,
  PATTERN_STAMPS,
  rotateCells90,
  type WorldEngine,
  type WorldOptions,
} from '../../core';
import {
  Camera,
  Canvas2DRenderer,
  getRuleDisplayColor,
  type RenderMode,
  type WorldRenderer,
} from '../../renderer';
import { type BrushSize, brushCells, forEachLineCell } from './editing';
import { type LoopStats, MAX_TPS, SimulationLoop } from './simulation-loop';
import { Store } from './store';

export type Tool = 'pen' | 'eraser' | 'eyedropper' | 'stamp' | 'hand';

export const MAX_WORLD_SIZE = 2048;
const BACKGROUND_COLOR = 0x0b0f17;
const ERASER_PREVIEW_COLOR = 0xe2e8f0;

export interface UiState {
  tool: Tool;
  brushSize: BrushSize;
  brushColor: number;
  brushRule: number;
  stampId: string;
  stampRotation: number;
  mode: RenderMode;
  showGrid: boolean;
  playing: boolean;
  tps: number;
  maxSpeed: boolean;
  options: Readonly<WorldOptions>;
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
      step: () => this.engine.step(),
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
      mode: 'color',
      showGrid: true,
      playing: false,
      tps: this.loop.speed === 'max' ? MAX_TPS : this.loop.speed,
      maxSpeed: false,
      options: this.engine.getOptions(),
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
    this.renderer = new Canvas2DRenderer(canvas);
    this.loop.start();
    return () => {
      this.loop.stop();
      this.renderer?.dispose();
      this.renderer = null;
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

  resetCamera(): void {
    const { width, height } = this.engine.getOptions();
    this.camera.fitFiniteWorld(width, height, this.viewport.width, this.viewport.height);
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
    const playing = !this.ui.getSnapshot().playing;
    this.loop.setPlaying(playing);
    this.ui.set({ playing });
  }

  stepOnce(): void {
    this.pause();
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

  clear(): void {
    this.engine.clear();
    this.afterEdit();
  }

  // ---- 設定 ----

  setBrush(
    patch: Partial<
      Pick<UiState, 'tool' | 'brushSize' | 'brushColor' | 'brushRule' | 'stampId' | 'stampRotation'>
    >,
  ): void {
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

  toggleMode(): void {
    this.setView({ mode: this.ui.getSnapshot().mode === 'color' ? 'rule' : 'color' });
  }

  toggleGrid(): void {
    this.setView({ showGrid: !this.ui.getSnapshot().showGrid });
  }

  /** サイズ以外のワールド設定を反映する。不正値はエラー。 */
  setOptions(patch: Partial<WorldOptions>): void {
    this.engine.setOptions(patch);
    this.ui.set({ options: this.engine.getOptions() });
    this.loop.requestRender();
  }

  /** 新しいサイズでエンジンを作り直す。生存セルは中央を揃えて引き継ぐ（はみ出しは破棄）。 */
  resizeWorld(width: number, height: number): void {
    for (const size of [width, height]) {
      if (size > MAX_WORLD_SIZE) throw new RangeError(`サイズは ${MAX_WORLD_SIZE} 以下です`);
    }
    const previous = this.engine;
    const old = previous.getOptions();
    const next = createWorldEngine({ ...old, width, height }, previous.stepCount);
    const dx = Math.floor(width / 2) - Math.floor(old.width / 2);
    const dy = Math.floor(height / 2) - Math.floor(old.height / 2);
    previous.forEachAliveCell((x, y, color, rule) => next.setCell(x + dx, y + dy, color, rule));
    this.replaceEngine(next);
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
    const { tool, brushSize, brushColor, brushRule } = this.ui.getSnapshot();
    if (tool !== 'pen' && tool !== 'eraser') return;
    forEachLineCell(from.x, from.y, to.x, to.y, (x, y) => {
      for (const [cx, cy] of brushCells(x, y, brushSize)) {
        if (tool === 'pen') this.engine.setCell(cx, cy, brushColor, brushRule);
        else this.engine.deleteCell(cx, cy);
      }
    });
    this.afterEdit();
  }

  /** クリックで 1 回だけ作用するツール（スタンプ・スポイト） */
  click(at: { x: number; y: number }): void {
    const { tool, brushColor, brushRule } = this.ui.getSnapshot();
    if (tool === 'stamp') {
      for (const [x, y] of this.stampCells(at)) {
        this.engine.setCell(x, y, brushColor, brushRule);
      }
      this.afterEdit();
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

  private replaceEngine(engine: WorldEngine): void {
    this.engine = engine;
    this.ui.set({ options: engine.getOptions() });
    this.resetCamera();
    this.publishCounts();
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
    const { width, height } = this.engine.getOptions();
    const inside = pos.x >= 0 && pos.y >= 0 && pos.x < width && pos.y < height;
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

  private stampCells(at: { x: number; y: number }): [number, number][] {
    const { stampId, stampRotation } = this.ui.getSnapshot();
    const pattern = findPatternStamp(stampId);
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
      finiteBounds: { width: options.width, height: options.height },
    });

    const pos = this.hoverPos;
    if (!pos || (tool !== 'stamp' && tool !== 'pen' && tool !== 'eraser')) return;
    const cells = tool === 'stamp' ? this.stampCells(pos) : brushCells(pos.x, pos.y, brushSize);
    const visible = cells.filter(
      ([x, y]) => x >= 0 && y >= 0 && x < options.width && y < options.height,
    );
    if (!visible.length) return;
    const color = mode === 'rule' ? getRuleDisplayColor(brushRule) : brushColor;
    if (tool === 'eraser') renderer.drawPreview(this.camera, visible, ERASER_PREVIEW_COLOR, 0.25);
    else renderer.drawPreview(this.camera, visible, color);
  }
}
