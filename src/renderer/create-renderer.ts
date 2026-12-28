import { Canvas2DRenderer } from './canvas2d-renderer';
import type { RendererBackend, WorldRenderer } from './types';
import { WebGL2Renderer } from './webgl2-renderer';

/**
 * 使い捨ての canvas で WebGL2 の初期化（シェーダのコンパイルを含む）を試す。
 * canvas は一度 `webgl2` を取得すると `2d` を取得できなくなるため、本番の canvas に触れる前に確認する。
 */
function checkWebGL2(canvas: HTMLCanvasElement): void {
  // DOM のない環境では試せないため、本番の canvas での成否に任せる
  if (!canvas.ownerDocument) return;
  const probe = canvas.ownerDocument.createElement('canvas');
  probe.width = 1;
  probe.height = 1;
  try {
    new WebGL2Renderer(probe).dispose();
  } finally {
    // 同時に保持できるコンテキスト数には上限があるため、すぐに手放す
    probe.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

/**
 * レンダラを生成する。既定では WebGL2 を試し、利用できなければ Canvas2D を使う。
 * 実際に選ばれた方式は `backend` で確認できる。
 * 方式を切り替えるときは、新しい canvas 要素を渡すこと（1 つの canvas は 1 方式にしか使えない）。
 */
export function createWorldRenderer(
  canvas: HTMLCanvasElement,
  preferred: RendererBackend = 'webgl2',
): WorldRenderer {
  if (preferred === 'webgl2') {
    try {
      checkWebGL2(canvas);
      return new WebGL2Renderer(canvas);
    } catch {
      // Canvas2D へフォールバックする
    }
  }
  return new Canvas2DRenderer(canvas);
}
