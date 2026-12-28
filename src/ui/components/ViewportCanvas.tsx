import { useEffect, useRef } from 'react';
import { useController, useStore } from '../controller/context';
import { useCanvasInput } from '../hooks/useCanvasInput';

export function ViewportCanvas() {
  const controller = useController();
  const { tool } = useStore(controller.ui);
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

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
  }, [controller]);

  useCanvasInput(containerRef, controller);

  return (
    <div
      ref={containerRef}
      className={`absolute inset-0 touch-none select-none overflow-hidden ${
        tool === 'hand' ? 'cursor-grab' : 'cursor-crosshair'
      }`}
    >
      <canvas ref={canvasRef} className="block" />
    </div>
  );
}
