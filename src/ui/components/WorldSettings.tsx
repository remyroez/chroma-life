import { useEffect, useState } from 'react';
import {
  formatHexColor,
  MIN_FINITE_SIZE,
  OPTION_VALUES,
  parseHexColor,
  type WorldOptions,
  type WorldTopology,
} from '../../core';
import { useController, useStore } from '../controller/context';
import { MAX_WORLD_SIZE } from '../controller/controller';
import { Button, fieldClass, RuleInput, Section } from './common';

type SelectKey = 'boundary' | 'birthMode' | 'survivalMode' | 'ruleBlendMode' | 'colorBlendMode';

const TOPOLOGIES: readonly { id: WorldTopology; label: string }[] = [
  { id: 'finite', label: '有限' },
  { id: 'infinite', label: '無限' },
];

const SELECT_LABELS: Record<SelectKey, string> = {
  boundary: '境界条件',
  birthMode: '誕生の集約',
  survivalMode: '生存の集約',
  ruleBlendMode: 'ルール混合',
  colorBlendMode: '色混合',
};

const VALUE_LABELS: Record<string, string> = {
  torus: 'torus（ループ）',
  fixed: 'fixed（壁）',
  or: 'OR',
  and: 'AND',
  majority: 'Majority',
  random: 'Random',
  oklab: 'Oklab',
  srgb: 'sRGB',
};

export function WorldSettings() {
  const controller = useController();
  const { options } = useStore(controller.ui);
  const finite = options.topology === 'finite';
  const [width, setWidth] = useState(String(options.width));
  const [height, setHeight] = useState(String(options.height));
  const [seed, setSeed] = useState(String(options.worldSeed));
  const [error, setError] = useState('');

  useEffect(() => {
    if (!finite) return;
    setWidth(String(options.width));
    setHeight(String(options.height));
    setError('');
  }, [finite, options.width, options.height]);

  useEffect(() => {
    setSeed(String(options.worldSeed));
  }, [options.worldSeed]);

  const set = (patch: Partial<WorldOptions>) => controller.setOptions(patch);

  const rebuild = () => {
    try {
      controller.resizeWorld(Number(width), Number(height));
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const commitSeed = () => {
    const value = Number(seed);
    if (seed.trim() !== '' && Number.isInteger(value) && value >= 0 && value <= 0xffffffff) {
      set({ worldSeed: value });
    } else {
      setSeed(String(options.worldSeed));
    }
  };

  const select = (key: SelectKey) => (
    <label key={key} className="grid grid-cols-2 items-center text-slate-400 text-xs">
      {SELECT_LABELS[key]}
      <select
        className={fieldClass}
        value={options[key]}
        onChange={(e) => {
          set({ [key]: e.target.value });
          e.target.blur();
        }}
      >
        {OPTION_VALUES[key].map((value) => (
          <option key={value} value={value}>
            {VALUE_LABELS[value] ?? value}
          </option>
        ))}
      </select>
    </label>
  );

  const sizeInput = (label: string, value: string, onChange: (v: string) => void) => (
    <input
      type="number"
      aria-label={label}
      className={fieldClass}
      min={MIN_FINITE_SIZE}
      max={MAX_WORLD_SIZE}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );

  return (
    <Section title="ワールド設定">
      <div className="grid grid-cols-2 gap-1">
        {TOPOLOGIES.map(({ id, label }) => (
          <Button
            key={id}
            active={options.topology === id}
            onClick={() => {
              setError('');
              controller.setTopology(id);
            }}
          >
            {label}
          </Button>
        ))}
      </div>
      {finite && (
        <>
          <div className="flex items-center gap-1">
            {sizeInput('幅', width, setWidth)}
            <span className="text-slate-500">×</span>
            {sizeInput('高さ', height, setHeight)}
            <Button className="shrink-0" onClick={rebuild}>
              再生成
            </Button>
          </div>
          {error && <p className="text-rose-400 text-xs">{error}</p>}
        </>
      )}
      {(Object.keys(SELECT_LABELS) as SelectKey[])
        .filter((key) => finite || key !== 'boundary')
        .map(select)}
      <label className="flex items-center gap-2 text-slate-300 text-xs">
        <input
          type="checkbox"
          checked={options.inheritColor}
          onChange={(e) => set({ inheritColor: e.target.checked })}
        />
        色を継承する
      </label>
      <label className="flex items-center gap-2 text-slate-300 text-xs">
        <input
          type="checkbox"
          checked={options.inheritRule}
          onChange={(e) => set({ inheritRule: e.target.checked })}
        />
        ルールを継承する
      </label>
      <label className="grid grid-cols-2 items-center text-slate-400 text-xs">
        既定色（継承 OFF 時）
        <input
          type="color"
          className="h-7 w-full cursor-pointer rounded border border-slate-700 bg-slate-900"
          value={formatHexColor(options.defaultColor).toLowerCase()}
          onChange={(e) => set({ defaultColor: parseHexColor(e.target.value) })}
        />
      </label>
      <div className="grid grid-cols-2 items-center text-slate-400 text-xs">
        既定ルール（継承 OFF 時）
        <RuleInput
          rule={options.defaultRule}
          label="既定ルール"
          onCommit={(defaultRule) => set({ defaultRule })}
        />
      </div>
      <label className="grid grid-cols-2 items-center text-slate-400 text-xs">
        worldSeed
        <input
          type="number"
          className={fieldClass}
          min={0}
          max={0xffffffff}
          value={seed}
          onChange={(e) => setSeed(e.target.value)}
          onBlur={commitSeed}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitSeed();
          }}
        />
      </label>
    </Section>
  );
}
