import { useState } from 'react';
import { Button } from './common';
import { RuleEditor } from './RuleEditor';
import { ToolPalette } from './ToolPalette';
import { WorldSettings } from './WorldSettings';

export function SidePanel() {
  const [open, setOpen] = useState(() => window.innerWidth >= 768);

  if (!open) {
    return (
      <Button className="absolute top-3 right-3 z-10 shadow-lg" onClick={() => setOpen(true)}>
        ◀ パネル
      </Button>
    );
  }
  return (
    <aside className="absolute inset-y-0 right-0 z-20 flex w-72 max-w-full flex-col border-slate-800 border-l bg-surface md:static">
      <header className="flex items-center justify-between border-slate-800 border-b px-3 py-2">
        <h1 className="font-semibold text-sm tracking-tight">Chroma Life</h1>
        <Button onClick={() => setOpen(false)}>閉じる ▶</Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <ToolPalette />
        <RuleEditor />
        <WorldSettings />
      </div>
    </aside>
  );
}
