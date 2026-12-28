import { useState } from 'react';
import { allowsBirth, allowsSurvival, RULE_PRESETS } from '../../core';
import { useController, useStore } from '../controller/context';
import { Button, RuleInput, Section } from './common';

const COUNTS = [0, 1, 2, 3, 4, 5, 6, 7, 8];

export function RuleEditor() {
  const controller = useController();
  const { brushRule } = useStore(controller.ui);
  const [inputKey, setInputKey] = useState(0);
  const setRule = (rule: number) => controller.setBrush({ brushRule: rule });

  const row = (kind: 'B' | 'S') => (
    <div className="flex items-center gap-0.5">
      <span className="w-4 font-mono text-slate-400 text-xs">{kind}</span>
      {COUNTS.map((n) => {
        const on = kind === 'B' ? allowsBirth(brushRule, n) : allowsSurvival(brushRule, n);
        const bit = kind === 'B' ? n : 9 + n;
        const disabled = kind === 'B' && n === 0;
        return (
          <Button
            key={n}
            active={on}
            disabled={disabled}
            className="flex-1 px-0! font-mono"
            title={disabled ? 'B0 は非対応です' : `${kind}${n}`}
            onClick={() => setRule((brushRule ^ (1 << bit)) >>> 0)}
          >
            {n}
          </Button>
        );
      })}
    </div>
  );

  return (
    <Section title="ブラシのルール">
      {row('B')}
      {row('S')}
      <RuleInput key={inputKey} rule={brushRule} label="ブラシのルール" onCommit={setRule} />
      <div className="grid grid-cols-2 gap-1">
        {RULE_PRESETS.map((preset) => (
          <Button
            key={preset.notation}
            active={brushRule === preset.rule}
            title={preset.notation}
            onClick={() => {
              // 同じプリセットの再選択でも未確定の入力とエラーを破棄する。
              if (brushRule === preset.rule) setInputKey((key) => key + 1);
              setRule(preset.rule);
            }}
          >
            {preset.name}
          </Button>
        ))}
      </div>
    </Section>
  );
}
