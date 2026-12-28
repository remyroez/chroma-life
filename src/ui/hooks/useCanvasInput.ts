import { type RefObject, useEffect } from 'react';
import type { SimulationController } from '../controller/controller';

/** タッチで描画を開始するまでの移動量（2 本指操作時の誤描画防止） */
const TOUCH_SLOP_PX = 6;

interface Point {
  x: number;
  y: number;
}

type Gesture =
  | { type: 'idle' }
  | { type: 'pan'; id: number; last: Point }
  | { type: 'pending'; id: number; start: Point }
  | { type: 'draw'; id: number; lastCell: Point }
  | { type: 'pinch'; center: Point; distance: number }
  /** ピンチ後、すべての指が離れるまで何もしない */
  | { type: 'wait' };

export function useCanvasInput(
  targetRef: RefObject<HTMLElement | null>,
  controller: SimulationController,
): void {
  useEffect(() => {
    const element = targetRef.current;
    if (!element) return;
    const pointers = new Map<number, Point>();
    let gesture: Gesture = { type: 'idle' };

    const local = (event: MouseEvent): Point => {
      const rect = element.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    const cellOf = (p: Point) => controller.cellAt(p.x, p.y);
    const pinchState = () => {
      const [a, b] = [...pointers.values()] as [Point, Point];
      return {
        center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        distance: Math.hypot(a.x - b.x, a.y - b.y),
      };
    };
    const beginTool = (id: number, p: Point) => {
      const cell = cellOf(p);
      controller.beginStroke();
      controller.stroke(cell, cell);
      controller.click(cell);
      gesture = { type: 'draw', id, lastCell: cell };
    };

    const onPointerDown = (event: PointerEvent) => {
      if (controller.ui.getSnapshot().modal) return;
      const p = local(event);
      const touch = event.pointerType === 'touch';
      if (!touch && event.button !== 0 && event.button !== 1) return;
      event.preventDefault();
      // 入力欄にフォーカスが残るとショートカットが効かないため外す
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      element.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, p);

      if (pointers.size === 2) {
        controller.endStroke();
        gesture = { type: 'pinch', ...pinchState() };
        controller.setPointer(null);
        return;
      }
      if (pointers.size > 2 || gesture.type !== 'idle') return;

      const { tool } = controller.ui.getSnapshot();
      if (event.button === 1 || tool === 'hand' || controller.space.held) {
        if (controller.space.held) controller.space.usedForPan = true;
        gesture = { type: 'pan', id: event.pointerId, last: p };
      } else if (touch) {
        gesture = { type: 'pending', id: event.pointerId, start: p };
      } else {
        beginTool(event.pointerId, p);
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      if (controller.ui.getSnapshot().modal) return;
      const p = local(event);
      if (pointers.has(event.pointerId)) pointers.set(event.pointerId, p);

      if (gesture.type === 'pinch') {
        if (pointers.size < 2) return;
        const next = pinchState();
        controller.panBy(next.center.x - gesture.center.x, next.center.y - gesture.center.y);
        if (gesture.distance > 0 && next.distance > 0) {
          controller.zoomAt(next.distance / gesture.distance, next.center.x, next.center.y);
        }
        gesture = { type: 'pinch', ...next };
        return;
      }
      if (gesture.type === 'wait') return;

      if (gesture.type === 'pan' && gesture.id === event.pointerId) {
        controller.panBy(p.x - gesture.last.x, p.y - gesture.last.y);
        gesture.last = p;
      } else if (gesture.type === 'pending' && gesture.id === event.pointerId) {
        if (Math.hypot(p.x - gesture.start.x, p.y - gesture.start.y) < TOUCH_SLOP_PX) return;
        beginTool(event.pointerId, gesture.start);
      }
      if (gesture.type === 'draw' && gesture.id === event.pointerId) {
        const cell = cellOf(p);
        if (cell.x !== gesture.lastCell.x || cell.y !== gesture.lastCell.y) {
          controller.stroke(gesture.lastCell, cell);
          gesture.lastCell = cell;
        }
      }
      controller.setPointer(p);
    };

    const onPointerEnd = (event: PointerEvent) => {
      if (!pointers.delete(event.pointerId)) return;
      if (gesture.type === 'pinch' && pointers.size >= 2) {
        gesture = { type: 'pinch', ...pinchState() };
      } else if (gesture.type === 'pinch' || gesture.type === 'wait') {
        gesture = pointers.size === 0 ? { type: 'idle' } : { type: 'wait' };
      } else if (gesture.type !== 'idle' && gesture.id === event.pointerId) {
        // タップ（移動なし）はここで確定する
        if (gesture.type === 'pending' && event.type === 'pointerup') {
          beginTool(event.pointerId, gesture.start);
        }
        gesture = { type: 'idle' };
        controller.endStroke();
      }
      if (event.pointerType === 'touch' || event.type !== 'pointerup') controller.setPointer(null);
    };

    const releaseGesture = () => {
      gesture = { type: 'idle' };
      for (const id of pointers.keys()) {
        if (element.hasPointerCapture(id)) element.releasePointerCapture(id);
      }
      pointers.clear();
    };
    const unsubscribe = controller.onGestureInterrupt(releaseGesture);
    const cancelGesture = () => {
      releaseGesture();
      controller.endStroke();
      controller.setPointer(null);
    };

    const onPointerLeave = () => controller.setPointer(null);

    const onWheel = (event: WheelEvent) => {
      if (controller.ui.getSnapshot().modal) return;
      event.preventDefault();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      const delta = Math.max(-240, Math.min(240, event.deltaY * unit));
      const p = local(event);
      controller.zoomAt(Math.exp(-delta * (event.ctrlKey ? 0.01 : 0.0015)), p.x, p.y);
      controller.setPointer(p);
    };
    // 中ボタンのオートスクロールを抑止する
    const preventDefault = (event: Event) => event.preventDefault();

    window.addEventListener('blur', cancelGesture);
    element.addEventListener('pointerdown', onPointerDown);
    element.addEventListener('pointermove', onPointerMove);
    element.addEventListener('pointerup', onPointerEnd);
    element.addEventListener('pointercancel', onPointerEnd);
    element.addEventListener('lostpointercapture', onPointerEnd);
    element.addEventListener('pointerleave', onPointerLeave);
    element.addEventListener('wheel', onWheel, { passive: false });
    element.addEventListener('mousedown', preventDefault);
    element.addEventListener('contextmenu', preventDefault);
    return () => {
      unsubscribe();
      window.removeEventListener('blur', cancelGesture);
      cancelGesture();
      element.removeEventListener('pointerdown', onPointerDown);
      element.removeEventListener('pointermove', onPointerMove);
      element.removeEventListener('pointerup', onPointerEnd);
      element.removeEventListener('pointercancel', onPointerEnd);
      element.removeEventListener('lostpointercapture', onPointerEnd);
      element.removeEventListener('pointerleave', onPointerLeave);
      element.removeEventListener('wheel', onWheel);
      element.removeEventListener('mousedown', preventDefault);
      element.removeEventListener('contextmenu', preventDefault);
    };
  }, [targetRef, controller]);
}
