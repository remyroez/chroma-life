import { type ChangeEvent, useMemo, useRef, useState } from 'react';
import { formatHexColor, formatRule, parseRle, type RlePattern } from '../../core';
import { useController, useStore } from '../controller/context';
import { MAX_STAMP_CELLS } from '../controller/custom-stamp';
import { Button, fieldClass } from './common';
import { Modal } from './Modal';

const MAX_JSON_FILE_BYTES = 100 * 1024 * 1024;
const MAX_RLE_FILE_BYTES = 20 * 1024 * 1024;

type Tab = 'json' | 'rle';
type Status = { type: 'ok' | 'error'; text: string } | null;

const errorStatus = (cause: unknown): Status => ({
  type: 'error',
  text: cause instanceof Error ? cause.message : String(cause),
});

function StatusLine({ status }: { status: Status }) {
  if (!status) return null;
  return (
    <p
      role={status.type === 'error' ? 'alert' : 'status'}
      className={`break-all text-xs ${status.type === 'error' ? 'text-rose-400' : 'text-emerald-300'}`}
    >
      {status.text}
    </p>
  );
}

/** タブ・ファイルの切替や手入力の後に、遅れて完了した読み込みを適用しない。 */
function useFileInput(limit: number, load: (content: string) => void, report: (s: Status) => void) {
  const controller = useController();
  const revision = useRef(0);
  const cancel = () => {
    revision.current++;
  };
  const read = async ({ target }: ChangeEvent<HTMLInputElement>) => {
    const file = target.files?.[0];
    if (!file) return;
    target.value = '';
    const id = ++revision.current;
    const current = () =>
      id === revision.current && target.isConnected && controller.ui.getSnapshot().modal === 'io';
    try {
      if (file.size > limit) throw new RangeError('ファイルが大きすぎます');
      const content = await file.text();
      if (current()) {
        report(null);
        load(content);
      }
    } catch (cause) {
      if (current()) report(errorStatus(cause));
    }
  };
  return { read, cancel };
}

function fileName(name: string): string {
  const safe = name.trim().replace(/[\\/:*?"<>|]+/g, '_');
  return `${safe || 'chroma-life'}.json`;
}

function JsonTab() {
  const controller = useController();
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [exported, setExported] = useState<Status>(null);
  const [imported, setImported] = useState<Status>(null);

  const download = () => {
    try {
      const url = URL.createObjectURL(
        new Blob([controller.exportJson(name)], { type: 'application/json' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName(name);
      link.click();
      // 直後に破棄するとダウンロードが始まらないブラウザがある
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setExported({ type: 'ok', text: `${link.download} をダウンロードしました` });
    } catch (cause) {
      setExported(errorStatus(cause));
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(controller.exportJson(name));
      setExported({ type: 'ok', text: 'コピーしました' });
    } catch {
      setExported({ type: 'error', text: 'コピーできませんでした。ダウンロードを使ってください' });
    }
  };

  const load = (json: string) => {
    try {
      controller.importJson(json);
      controller.closeModal();
    } catch (cause) {
      setImported(errorStatus(cause));
    }
  };
  const file = useFileInput(MAX_JSON_FILE_BYTES, load, setImported);

  return (
    <>
      <h3 className="font-semibold text-slate-200 text-xs">エクスポート</h3>
      <input
        aria-label="パターン名"
        placeholder="パターン名（任意）"
        className={fieldClass}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <div className="flex flex-wrap gap-1">
        <Button onClick={download}>.json ファイルをダウンロード</Button>
        <Button onClick={copy}>JSON をコピー</Button>
      </div>
      <StatusLine status={exported} />

      <h3 className="border-slate-800 border-t pt-3 font-semibold text-slate-200 text-xs">
        インポート（現在のワールドを置き換えます）
      </h3>
      <input
        type="file"
        aria-label="JSON ファイル"
        accept=".json,application/json"
        className="text-slate-300 text-xs"
        onChange={file.read}
      />
      <textarea
        aria-label="JSON テキスト"
        placeholder="JSON を貼り付け"
        className={`${fieldClass} h-28 shrink-0 font-mono`}
        value={text}
        spellCheck={false}
        onChange={(e) => {
          file.cancel();
          setText(e.target.value);
          setImported(null);
        }}
      />
      <Button
        disabled={!text.trim()}
        onClick={() => {
          file.cancel();
          load(text);
        }}
      >
        JSON を読み込む
      </Button>
      <StatusLine status={imported} />
    </>
  );
}

function parseInput(text: string): { pattern?: RlePattern; status: Status } {
  if (!text.trim()) return { status: null };
  try {
    const pattern = parseRle(text);
    if (pattern.cells.length === 0) throw new Error('生存セルがありません');
    return { pattern, status: null };
  } catch (cause) {
    return { status: errorStatus(cause) };
  }
}

function RleTab() {
  const controller = useController();
  const { brushColor, brushRule, options } = useStore(controller.ui);
  const [text, setText] = useState('');
  const [useHeader, setUseHeader] = useState(false);
  const [fileStatus, setFileStatus] = useState<Status>(null);
  const file = useFileInput(MAX_RLE_FILE_BYTES, setText, setFileStatus);
  const { pattern, status } = useMemo(() => parseInput(text), [text]);

  const headerRule = pattern?.rule;
  const rule = useHeader ? headerRule : undefined;
  const tooBigForStamp = (pattern?.cells.length ?? 0) > MAX_STAMP_CELLS;
  const clipped =
    pattern &&
    options.topology === 'finite' &&
    (pattern.width > options.width || pattern.height > options.height);

  const apply = (action: (pattern: RlePattern) => void) => {
    if (!pattern) return;
    try {
      action(pattern);
      controller.closeModal();
    } catch (cause) {
      setFileStatus(errorStatus(cause));
    }
  };

  return (
    <>
      <input
        type="file"
        aria-label="RLE ファイル"
        accept=".rle,.txt,text/plain"
        className="text-slate-300 text-xs"
        onChange={file.read}
      />
      <textarea
        aria-label="RLE テキスト"
        placeholder={'x = 3, y = 3, rule = B3/S23\nbob$2bo$3o!'}
        className={`${fieldClass} h-32 shrink-0 font-mono`}
        value={text}
        spellCheck={false}
        onChange={(e) => {
          file.cancel();
          setText(e.target.value);
          setFileStatus(null);
        }}
      />
      <StatusLine status={fileStatus ?? status} />
      {pattern && (
        <p className="text-slate-400 text-xs">
          {pattern.name ?? '名称なし'} — {pattern.width}×{pattern.height} /{' '}
          {pattern.cells.length.toLocaleString()} セル
        </p>
      )}
      {pattern?.strippedB0 && (
        <p role="alert" className="rounded border border-amber-500/60 p-2 text-amber-300 text-xs">
          B0 は Phase 1 仕様により無効化されました
        </p>
      )}

      <p className="flex items-center gap-2 text-slate-300 text-xs">
        色: 現在のブラシ色
        <span
          className="inline-block size-3 rounded-sm"
          style={{ backgroundColor: formatHexColor(brushColor) }}
        />
        {formatHexColor(brushColor)}
      </p>
      <fieldset className="flex flex-col gap-1 text-slate-300 text-xs">
        <legend className="mb-1 text-slate-400">ルール</legend>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name="rle-rule"
            checked={rule === undefined}
            onChange={() => setUseHeader(false)}
          />
          選択中のブラシルールを使用（{formatRule(brushRule)}）
        </label>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name="rle-rule"
            disabled={headerRule === undefined}
            checked={rule !== undefined}
            onChange={() => setUseHeader(true)}
          />
          RLE ヘッダのルールを採用
          {headerRule === undefined ? '（指定なし）' : `（${formatRule(headerRule)}）`}
        </label>
      </fieldset>

      {tooBigForStamp && (
        <p className="text-amber-300 text-xs">
          {MAX_STAMP_CELLS.toLocaleString()} セルを超えるためスタンプにはできません。
        </p>
      )}
      {clipped && <p className="text-amber-300 text-xs">盤面からはみ出るセルは配置されません。</p>}
      <div className="flex flex-wrap gap-1">
        <Button
          disabled={!pattern || tooBigForStamp}
          onClick={() => apply((p) => controller.registerStamp(p, rule))}
        >
          スタンプとして配置
        </Button>
        <Button disabled={!pattern} onClick={() => apply((p) => controller.placeAtCenter(p, rule))}>
          中央へ直接配置
        </Button>
      </div>
    </>
  );
}

const TABS: readonly { id: Tab; label: string }[] = [
  { id: 'json', label: 'JSON 保存 / 読込' },
  { id: 'rle', label: 'RLE インポート' },
];

export function ImportExportModal() {
  const [tab, setTab] = useState<Tab>('json');
  return (
    <Modal title="保存 / 読込">
      <div className="flex gap-1">
        {TABS.map(({ id, label }) => (
          <Button key={id} active={tab === id} onClick={() => setTab(id)}>
            {label}
          </Button>
        ))}
      </div>
      {tab === 'json' ? <JsonTab /> : <RleTab />}
    </Modal>
  );
}
