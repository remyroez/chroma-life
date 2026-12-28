import { type ButtonHTMLAttributes, type ReactNode, useEffect, useState } from 'react';
import { formatRule, parseRule } from '../../core';

export function Button({
  active,
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={`rounded-md border px-2 py-1 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-35 ${
        active
          ? 'border-sky-400 bg-sky-500/20 text-sky-200'
          : 'border-slate-700 bg-slate-800 text-slate-300 enabled:hover:bg-slate-700'
      } ${className}`}
      {...props}
    />
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details open className="border-slate-800 border-b">
      <summary className="cursor-pointer select-none px-3 py-2 font-semibold text-slate-200 text-sm">
        {title}
      </summary>
      <div className="flex flex-col gap-2 px-3 pb-3">{children}</div>
    </details>
  );
}

export const fieldClass =
  'w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100 text-xs';

/** B/S 表記の入力欄。Enter またはフォーカス喪失で確定し、不正ならエラーを表示する。 */
export function RuleInput({
  rule,
  label,
  onCommit,
}: {
  rule: number;
  label: string;
  onCommit: (rule: number) => void;
}) {
  const [text, setText] = useState(() => formatRule(rule));
  const [error, setError] = useState('');

  useEffect(() => {
    setText(formatRule(rule));
    setError('');
  }, [rule]);

  const commit = () => {
    try {
      const parsed = parseRule(text);
      setText(formatRule(parsed));
      setError('');
      if (parsed !== rule) onCommit(parsed);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  return (
    <div>
      <input
        aria-label={label}
        aria-invalid={error !== ''}
        className={`${fieldClass} font-mono ${error ? 'border-rose-500' : ''}`}
        value={text}
        spellCheck={false}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
        }}
      />
      {error && <p className="mt-1 text-rose-400 text-xs">{error}</p>}
    </div>
  );
}
