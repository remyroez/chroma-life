import { createContext, useContext, useSyncExternalStore } from 'react';
import type { SimulationController } from './controller';
import type { Store } from './store';

export const ControllerContext = createContext<SimulationController | null>(null);

export function useController(): SimulationController {
  const controller = useContext(ControllerContext);
  if (!controller) throw new Error('ControllerContext が設定されていません');
  return controller;
}

export function useStore<T extends object>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}
