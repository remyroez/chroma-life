import { findRulePresetByMask, formatHexColor, formatRule } from '../../core';
import { useController, useStore } from '../controller/context';

export function CellInspector() {
  const controller = useController();
  const { cell } = useStore(controller.hover);
  if (!cell) return null;
  const preset = cell.alive ? findRulePresetByMask(cell.rule) : undefined;

  return (
    <div className="pointer-events-none absolute top-3 left-3 min-w-44 rounded-lg border border-slate-700 bg-surface/90 px-3 py-2 text-xs shadow-lg">
      <p className="font-mono text-slate-400">
        ({cell.x}, {cell.y})
      </p>
      <p className="text-slate-200">{!cell.inside ? '範囲外' : cell.alive ? '生存' : '死亡'}</p>
      {cell.alive && (
        <>
          <p className="flex items-center gap-2 font-mono">
            <span
              className="inline-block size-3 rounded-sm"
              style={{ backgroundColor: formatHexColor(cell.color) }}
            />
            {formatHexColor(cell.color)}
          </p>
          <p className="font-mono">{formatRule(cell.rule)}</p>
          {preset && <p className="text-slate-400">{preset.name}</p>}
        </>
      )}
    </div>
  );
}
