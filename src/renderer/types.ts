import type { WorldEngine } from '../core';

/** 'color' = セル自身の色、'rule' = ルール値のハッシュカラー */
export type RenderMode = 'color' | 'rule';

export type RendererBackend = 'canvas2d' | 'webgl2';

/** 描画に必要なカメラ状態。座標変換を含む実装は M2 の camera.ts で追加する */
export interface Camera {
  /** ビューポート中心のワールド座標 */
  readonly x: number;
  readonly y: number;
  /** 1 セルあたりの描画サイズ（CSS px） */
  readonly cellSize: number;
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
  dispose(): void;
}
