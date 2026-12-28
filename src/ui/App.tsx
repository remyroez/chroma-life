import { useState } from 'react';
import { CellInspector } from './components/CellInspector';
import { SidePanel } from './components/SidePanel';
import { TransportBar } from './components/TransportBar';
import { ViewportCanvas } from './components/ViewportCanvas';
import { ControllerContext } from './controller/context';
import { SimulationController } from './controller/controller';
import { useKeyboard } from './hooks/useKeyboard';

export function App() {
  const [controller] = useState(() => new SimulationController());
  useKeyboard(controller);

  return (
    <ControllerContext value={controller}>
      <main className="relative flex h-dvh overflow-hidden bg-canvas text-slate-100">
        <div className="relative min-w-0 flex-1">
          <ViewportCanvas />
          <CellInspector />
          <TransportBar />
        </div>
        <SidePanel />
      </main>
    </ControllerContext>
  );
}
