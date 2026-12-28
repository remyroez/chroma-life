import {
  DEMO_SCENARIOS,
  formatHexColor,
  formatRule,
  PATTERN_STAMPS,
  parseHexColor,
} from '../../core';
import type { RendererBackend } from '../../renderer';
import { useController, useStore } from '../controller/context';
import type { Tool } from '../controller/controller';
import { BRUSH_SIZES } from '../controller/editing';
import { Button, fieldClass, Section } from './common';

const TOOLS: readonly { id: Tool; label: string; key: string }[] = [
  { id: 'pen', label: 'ペン', key: 'B' },
  { id: 'eraser', label: '消しゴム', key: 'E' },
  { id: 'eyedropper', label: 'スポイト', key: 'I' },
  { id: 'stamp', label: 'スタンプ', key: 'S' },
  { id: 'hand', label: 'ハンド', key: 'H' },
];

const BACKENDS: readonly { id: RendererBackend; label: string }[] = [
  { id: 'webgl2', label: 'WebGL2' },
  { id: 'canvas2d', label: 'Canvas2D' },
];

const SWATCHES = [
  0x38bdf8, 0xf43f5e, 0xfacc15, 0x4ade80, 0xa78bfa, 0xfb923c, 0xf472b6, 0x2dd4bf, 0x818cf8,
  0xf8fafc,
];

export function ToolPalette() {
  const controller = useController();
  const ui = useStore(controller.ui);

  return (
    <>
      <Section title="ツール">
        <div className="grid grid-cols-3 gap-1">
          {TOOLS.map((tool) => (
            <Button
              key={tool.id}
              active={ui.tool === tool.id}
              title={`${tool.label} (${tool.key})`}
              onClick={() => controller.setBrush({ tool: tool.id })}
            >
              {tool.label}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <span className="mr-auto text-slate-400 text-xs">ブラシサイズ</span>
          {BRUSH_SIZES.map((size) => (
            <Button
              key={size}
              active={ui.brushSize === size}
              onClick={() => controller.setBrush({ brushSize: size })}
            >
              {size}×{size}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <input
            type="color"
            aria-label="ブラシ色"
            className="h-8 w-10 cursor-pointer rounded border border-slate-700 bg-slate-900"
            value={formatHexColor(ui.brushColor).toLowerCase()}
            onChange={(e) => controller.setBrush({ brushColor: parseHexColor(e.target.value) })}
          />
          <div className="grid flex-1 grid-cols-5 gap-1">
            {SWATCHES.map((color) => (
              <button
                key={color}
                type="button"
                aria-label={`色 ${formatHexColor(color)}`}
                aria-pressed={ui.brushColor === color}
                className="h-6 rounded border-2 border-transparent aria-pressed:border-white"
                style={{ backgroundColor: formatHexColor(color) }}
                onClick={() => controller.setBrush({ brushColor: color })}
              />
            ))}
          </div>
        </div>
      </Section>

      <Section title="表示">
        <div className="grid grid-cols-2 gap-1">
          <Button
            active={ui.mode === 'color'}
            onClick={() => controller.setView({ mode: 'color' })}
          >
            Cell Color
          </Button>
          <Button active={ui.mode === 'rule'} onClick={() => controller.setView({ mode: 'rule' })}>
            Rule Hash
          </Button>
        </div>
        <label className="flex items-center gap-2 text-slate-300 text-xs">
          <input type="checkbox" checked={ui.showGrid} onChange={() => controller.toggleGrid()} />
          グリッド線 (G)
        </label>
        <div className="flex items-center gap-1">
          <span className="mr-auto text-slate-400 text-xs">描画方式</span>
          {BACKENDS.map(({ id, label }) => (
            <Button
              key={id}
              active={ui.activeBackend === id}
              onClick={() => controller.setPreferredBackend(id)}
            >
              {label}
            </Button>
          ))}
        </div>
        {ui.activeBackend !== null && ui.activeBackend !== ui.preferredBackend && (
          <p className="text-amber-300 text-xs">
            WebGL2 を利用できないため、Canvas2D で描画しています。
          </p>
        )}
      </Section>

      <Section title="スタンプ">
        <div className="flex gap-1">
          <select
            aria-label="スタンプ"
            className={`${fieldClass} min-w-0`}
            value={ui.stampId}
            onChange={(e) => {
              controller.setBrush({ stampId: e.target.value, tool: 'stamp' });
              e.target.blur();
            }}
          >
            {PATTERN_STAMPS.map((stamp) => (
              <option key={stamp.id} value={stamp.id}>
                {stamp.name}
              </option>
            ))}
            {ui.customStamp && (
              <option value={ui.customStamp.id}>RLE: {ui.customStamp.name}</option>
            )}
          </select>
          <Button
            className="shrink-0"
            title="90° 回転 (R)"
            onClick={() => controller.rotateStamp()}
          >
            回転 {ui.stampRotation * 90}°
          </Button>
        </div>
        {ui.stampId === ui.customStamp?.id && ui.customStamp.rule !== undefined && (
          <p className="text-slate-400 text-xs">
            ルール: {formatRule(ui.customStamp.rule)}（RLE ヘッダ）
          </p>
        )}
        {ui.customStamp && (
          <Button onClick={() => controller.removeCustomStamp()}>RLE スタンプを削除</Button>
        )}
      </Section>

      <Section title="デモシナリオ">
        {DEMO_SCENARIOS.map((scenario) => (
          <Button
            key={scenario.id}
            className="text-left"
            onClick={() => controller.loadScenario(scenario.id)}
          >
            <span className="block font-semibold">{scenario.name}</span>
            <span className="block text-slate-400">{scenario.description}</span>
          </Button>
        ))}
      </Section>
    </>
  );
}
