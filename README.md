# Chroma Life

セルごとに「色」と「ルール」を保持し、周囲セルのルール判定と遺伝・ブレンドによって生態系が変化する、コンウェイのライフゲーム拡張 Web アプリ。

* **Demo (GitHub Pages)**: https://remyroez.github.io/chroma-life/

## 主な機能（Phase 1）

* **マルチカラー＆マルチルール進化エンジン（`src/core/`）**
  * 2次元 Moore 8近傍 Outer Totalistic B/S（`B1..B8 / S0..S8`、`B0` 無効）
  * 誕生・生存それぞれ独立した判定集約モード（`OR` / `AND` / `Majority` 厳密過半数）
  * 誕生時の遺伝・ブレンド（ルール：`majority` / `or` / `and` / `random`、色：`oklab` / `srgb` / `random`、継承 ON/OFF フォールバック、完全決定論ハッシュ）
  * **有限ワールド**（任意サイズ・`torus` / `fixed` 境界）および **無限ワールド**（`32×32` 疎チャンク＋アクティブチャンク管理）
* **高速描画層（`src/renderer/`）**
  * **WebGL2 アトラスレンダラ**（差分アップロード・`texelFetch` 切り上げ LOD）＋ **Canvas2D 自動フォールバック**
  * **Cell Color** / **Rule Hash**（ルール種族可視化）切替、グリッド表示、スタンププレビュー
* **操作・実験 UI（`src/ui/`）**
  * ペン・消しゴム・ハンド・スポイト・定番＆カスタムスタンプ（90° 回転）・ホバーインスペクタ・ルールエディタ（定番 9 ルール）・複数種族対決デモ 4 種
  * 差分パッチ方式 **Undo / Redo**（最大 50 履歴）、キーボードショートカット（`?` で一覧表示）、基本タッチ操作
  * **Chroma Life JSON v1** の保存／読込、および **RLE 形式**（`B3/S23` / `S23/B3` / 旧式 `23/3`）インポート

## 開発環境・コマンド（`mise` 固定）

本リポジトリは [`mise.toml`](./mise.toml) でツールチェーンを固定しています（Node.js 22 / pnpm 10）。

```bash
mise install
mise exec -- pnpm install

# 開発サーバー起動
mise exec -- pnpm dev

# 検証・ビルド・ベンチマーク
mise exec -- pnpm typecheck
mise exec -- pnpm lint
mise exec -- pnpm test
mise exec -- pnpm build
mise exec -- pnpm bench
```

## ドキュメント

* [`AGENTS.md`](./AGENTS.md) — 開発体制（Orca オーケストレーション役割分担）と作業ルール
* [`docs/concept.md`](./docs/concept.md) — 初期コンセプト・プラットフォーム方針
* [`docs/spec.md`](./docs/spec.md) — Phase 1 確定仕様書
* [`docs/architecture.md`](./docs/architecture.md) — アーキテクチャ・技術選定・3層分離設計
