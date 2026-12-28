import { useEffect } from 'react';
import type { SimulationController, Tool } from '../controller/controller';

const TOOL_KEYS: Readonly<Record<string, Tool>> = {
  b: 'pen',
  e: 'eraser',
  i: 'eyedropper',
  s: 'stamp',
  h: 'hand',
};

function isEditingText({ target }: KeyboardEvent): boolean {
  return (
    target instanceof HTMLElement &&
    (target.matches('input,textarea,select') || target.isContentEditable)
  );
}

function ignoreShortcut(event: KeyboardEvent): boolean {
  return (
    event.defaultPrevented ||
    event.isComposing ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    isEditingText(event)
  );
}

/** `Cmd/Ctrl + Z`、`Cmd/Ctrl + Shift + Z`、`Ctrl + Y` を判定する。 */
function historyShortcut(event: KeyboardEvent): 'undo' | 'redo' | null {
  if (event.defaultPrevented || event.isComposing || event.altKey || isEditingText(event)) {
    return null;
  }
  const key = event.key.toLowerCase();
  if ((event.metaKey || event.ctrlKey) && key === 'z') return event.shiftKey ? 'redo' : 'undo';
  if (event.ctrlKey && !event.metaKey && !event.shiftKey && key === 'y') return 'redo';
  return null;
}

export function useKeyboard(controller: SimulationController): void {
  useEffect(() => {
    const { space } = controller;

    const onKeyDown = (event: KeyboardEvent) => {
      const { modal } = controller.ui.getSnapshot();
      if (modal) {
        // モーダル内の操作（Space でのボタン押下や入力）は妨げない
        if (event.isComposing || event.defaultPrevented || event.repeat) return;
        const closeHelp = modal === 'help' && event.key === '?' && !ignoreShortcut(event);
        if (event.key === 'Escape' || closeHelp) {
          event.preventDefault();
          controller.closeModal();
        }
        return;
      }
      const action = historyShortcut(event);
      if (action) {
        event.preventDefault();
        controller[action]();
        return;
      }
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
      else if (key === '?') controller.openModal('help');
      else if (key === 'r') controller.rotateStamp();
      else if (key === 'v') controller.toggleMode();
      else if (key === 'g') controller.toggleGrid();
      else if (key === '0') controller.resetCamera();
    };

    // Space はドラッグ（パン）に使われなかった場合のみ、離した時点で再生を切り替える
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || !space.held) return;
      space.held = false;
      if (ignoreShortcut(event) || controller.ui.getSnapshot().modal) return;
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
