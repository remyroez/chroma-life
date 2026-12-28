import { Modal } from './Modal';

const SHORTCUTS: readonly (readonly [keys: string, action: string])[] = [
  ['Space', '再生 / 一時停止（押しながらドラッグでパン）'],
  ['. / N', '1 ステップ進む'],
  ['B / E / I / S / H', 'ペン / 消しゴム / スポイト / スタンプ / ハンド'],
  ['R', 'スタンプを 90° 回転'],
  ['V', '表示モード切替（Cell Color / Rule Hash）'],
  ['G', 'グリッド線の表示切替'],
  ['0', 'カメラリセット（全体表示）'],
  ['Cmd/Ctrl + Z', '元に戻す'],
  ['Cmd/Ctrl + Shift + Z, Ctrl + Y', 'やり直す'],
  ['?', 'このヘルプの開閉'],
  ['Esc', 'ダイアログを閉じる'],
];

export function HelpModal() {
  return (
    <Modal title="ショートカット">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
        {SHORTCUTS.map(([keys, action]) => (
          <div key={keys} className="contents">
            <dt className="font-mono text-sky-200">{keys}</dt>
            <dd className="text-slate-300">{action}</dd>
          </div>
        ))}
      </dl>
      <p className="text-slate-400 text-xs">
        マウス: ホイールでズーム、中ボタンドラッグでパン。タッチ: 1 本指で描画、2
        本指でパン・ピンチズーム。
      </p>
    </Modal>
  );
}
