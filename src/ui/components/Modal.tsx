import { type ReactNode, useEffect, useRef } from 'react';
import { useController } from '../controller/context';
import { Button } from './common';

/** 背景クリックと閉じるボタンで閉じるダイアログ（`Esc` は `useKeyboard` が処理する）。 */
export function Modal({ title, children }: { title: string; children: ReactNode }) {
  const controller = useController();
  const ref = useRef<HTMLDivElement>(null);
  /** パネル内で押して背景で離した場合に閉じないようにする */
  const pressedBackdrop = useRef(false);

  useEffect(() => {
    const previous = document.activeElement;
    ref.current?.focus();
    return () => {
      if (previous instanceof HTMLElement) previous.blur();
    };
  }, []);

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: キーボードでは Esc と閉じるボタンを使う
    // biome-ignore lint/a11y/noStaticElementInteractions: キーボードでは Esc と閉じるボタンを使う
    <div
      data-testid="modal-backdrop"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 text-slate-100"
      onPointerDown={(e) => {
        pressedBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (pressedBackdrop.current && e.target === e.currentTarget) controller.closeModal();
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="flex max-h-[90dvh] w-full max-w-lg flex-col rounded-xl border border-slate-700 bg-surface shadow-2xl outline-none"
      >
        <header className="flex items-center justify-between border-slate-800 border-b px-4 py-2">
          <h2 className="font-semibold text-sm">{title}</h2>
          <Button onClick={() => controller.closeModal()}>閉じる</Button>
        </header>
        <div className="flex min-h-0 flex-col gap-3 overflow-y-auto p-4">{children}</div>
      </div>
    </div>
  );
}
