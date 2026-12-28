import { useEffect, useRef } from 'react';
import { useController, useStore } from '../controller/context';
import { useCanvasInput } from '../hooks/useCanvasInput';

export function ViewportCanvas() {
  const controller = useController();
  const { tool, preferredBackend } = useStore(controller.ui);
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: 描画方式を変えると canvas が作り直されるため、再接続する
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const detach = controller.attach(canvas);
    const resize = () =>
      controller.resize(
        container.clientWidth,
        container.clientHeight,
        window.devicePixelRatio || 1,
      );
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    // DPR のみの変化（ディスプレイ移動・ブラウザズーム）にも追従する
    window.addEventListener('resize', resize);
    resize();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', resize);
      detach();
    };
  }, [controller, preferredBackend]);

  useCanvasInput(containerRef, controller);

  return (
    <div
      ref={containerRef}
      className={`absolute inset-0 touch-none select-none overflow-hidden ${
        tool === 'hand' ? 'cursor-grab' : 'cursor-crosshair'
      }`}
    >
      {/* 1 つの canvas は 1 種類のコンテキストしか持てないため、描画方式ごとに要素を分ける */}
      <canvas key={preferredBackend} ref={canvasRef} className="block" />
    </div>
  );
}
