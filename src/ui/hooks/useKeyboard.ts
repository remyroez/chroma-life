import { useEffect } from 'react';
import type { SimulationController, Tool } from '../controller/controller';

const TOOL_KEYS: Readonly<Record<string, Tool>> = {
  b: 'pen',
  e: 'eraser',
  i: 'eyedropper',
  s: 'stamp',
  h: 'hand',
};

function ignoreShortcut(event: KeyboardEvent): boolean {
  const target = event.target;
  return (
    event.defaultPrevented ||
    event.isComposing ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    (target instanceof HTMLElement &&
      (target.matches('input,textarea,select') || target.isContentEditable))
  );
}

export function useKeyboard(controller: SimulationController): void {
  useEffect(() => {
    const { space } = controller;

    const onKeyDown = (event: KeyboardEvent) => {
      if (ignoreShortcut(event)) return;
      if (event.code === 'Space') {
        event.preventDefault();
        if (!event.repeat) {
          space.held = true;
          space.usedForPan = false;
        }
        return;
      }
      const key = event.key.toLowerCase();
      if (key === '.' || key === 'n') {
        controller.stepOnce();
        return;
      }
      if (event.repeat) return;
      const tool = TOOL_KEYS[key];
      if (tool) controller.setBrush({ tool });
      else if (key === 'r') controller.rotateStamp();
      else if (key === 'v') controller.toggleMode();
      else if (key === 'g') controller.toggleGrid();
      else if (key === '0') controller.resetCamera();
    };

    // Space はドラッグ（パン）に使われなかった場合のみ、離した時点で再生を切り替える
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || !space.held) return;
      space.held = false;
      if (ignoreShortcut(event)) return;
      event.preventDefault();
      if (!space.usedForPan) controller.togglePlay();
    };
    const onBlur = () => {
      space.held = false;
      space.usedForPan = false;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      onBlur();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [controller]);
}
