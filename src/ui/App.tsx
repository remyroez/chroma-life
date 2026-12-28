import { useState } from 'react';
import { CellInspector } from './components/CellInspector';
import { HelpModal } from './components/HelpModal';
import { ImportExportModal } from './components/ImportExportModal';
import { SidePanel } from './components/SidePanel';
import { TransportBar } from './components/TransportBar';
import { ViewportCanvas } from './components/ViewportCanvas';
import { ControllerContext, useStore } from './controller/context';
import { SimulationController } from './controller/controller';
import { useKeyboard } from './hooks/useKeyboard';

export function App() {
  const [controller] = useState(() => new SimulationController());
  useKeyboard(controller);
  const { modal } = useStore(controller.ui);

  return (
    <ControllerContext value={controller}>
      {/* モーダル表示中は背後の要素へフォーカス・操作が届かないようにする */}
      <main
        inert={modal !== null}
        className="relative flex h-dvh overflow-hidden bg-canvas text-slate-100"
      >
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="relative min-h-0 flex-1">
            <ViewportCanvas />
            <CellInspector />
          </div>
          <TransportBar />
        </div>
        <SidePanel />
      </main>
      {modal === 'io' && <ImportExportModal />}
      {modal === 'help' && <HelpModal />}
    </ControllerContext>
  );
}
