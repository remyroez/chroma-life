# Chroma Life

セルごとに「色」と「ルール」を保持し、周囲セルのルール判定と遺伝・ブレンドによって生態系が変化する、コンウェイのライフゲーム拡張 Web アプリ。

## 開発環境（`mise` 固定）

本リポジトリは [`mise.toml`](./mise.toml) でツールチェーンを固定しています（Node.js 22 / pnpm 10）。

```bash
mise install
```

## ドキュメント

* [`AGENTS.md`](./AGENTS.md) — 開発体制（Orca オーケストレーション役割分担）と作業ルール
* [`docs/concept.md`](./docs/concept.md) — 初期コンセプト・プラットフォーム方針・仕様検討チェックリスト
