import type { WorldEngine } from '../core';
import type { WorldBounds } from './camera';

/** 'color' = セル自身の色、'rule' = ルール値のハッシュカラー */
export type RenderMode = 'color' | 'rule';

export type RendererBackend = 'canvas2d' | 'webgl2';

/** 描画に必要な読み取り専用のカメラ状態 */
export interface Camera {
  /** ビューポート中心のワールド座標 */
  readonly x: number;
  readonly y: number;
  /** 1 セルあたりの描画サイズ（CSS px） */
  readonly cellSize: number;
  getVisibleWorldBounds(vpWidth: number, vpHeight: number): WorldBounds;
}

export interface RenderOptions {
  mode: RenderMode;
  showGrid: boolean;
  /** 0x00RRGGBB */
  backgroundColor: number;
  finiteBounds?: { width: number; height: number };
}

export interface WorldRenderer {
  readonly backend: RendererBackend;
  resize(width: number, height: number, dpr: number): void;
  render(engine: WorldEngine, camera: Camera, options: RenderOptions): void;
  drawPreview(
    camera: Camera,
    cells: readonly (readonly [number, number])[],
    color: number,
    alpha?: number,
  ): void;
  dispose(): void;
}
