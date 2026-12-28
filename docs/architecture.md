# Chroma Life — アーキテクチャ・技術選定書

ステータス: 確定（Phase 1 / M0）  
最終更新: 2026-12-28

---

## 1. 技術スタック・ツールチェーン

| カテゴリ | 選定技術 | 選定理由 |
| :--- | :--- | :--- |
| **ランタイム管理** | `mise` (`node@22`, `pnpm@10`) | `mise.toml` でツールチェーンを固定し、ホスト環境を汚さず再現性を担保 |
| **言語** | TypeScript (`strict: true`) | 厳格な型検査によるビット演算・データ境界の安全性確保 |
| **ビルドツール** | Vite | 高速な HMR、ESM ネイティブ、TypeScript / WebGL シェーダ資産との高い親和性 |
| **UI フレームワーク** | React 19 | 豊富なエコシステム、保守性、マルチエージェント実装時の安定性 |
| **スタイリング** | Tailwind CSS v4 | ダーク UI・コンパクトなツールパネルの高速構築と一貫したトークン管理 |
| **描画層** | Canvas2D (M2) → WebGL2 (M3) | 抽象インターフェース behind で M2 を素早く立ち上げ、M3 の無限ワールド大規模描画で WebGL2 へスケール |
| **テスト** | Vitest | Vite 設定共有、高速実行、ベンチマーク (`vitest bench`) 対応 |
| **Lint / Format** | Biome | 単一バイナリで高速な Lint + Format を統一管理 |

---

## 2. 3 層分離アーキテクチャ

Chroma Life は **`core/`（エンジン）**・**`renderer/`（描画）**・**`ui/`（操作・状態）** の 3 層に厳密に分離する。

```mermaid
flowchart LR
  UI["ui/ (React 19 + Tailwind)"] --> Renderer["renderer/ (WorldRenderer, Camera)"]
  UI --> Core["core/ (Pure Simulation Engine)"]
  Renderer --> Core
```

### 依存ルール（厳守）
1. **`core/`**
   * DOM・Canvas・WebGL・React・ブラウザ固有 API（`window`, `document`, `performance` 等）へ **一切依存しない**。
   * 純粋 TypeScript + TypedArray ベースで実装し、Node.js（Vitest）単体で完全動作する。
   * 将来的にボトルネックが出た場合、**Rust + WebAssembly** 実装へ差し替え可能なデータ指向インターフェース（`Uint8Array` / `Uint32Array` バッファ公開）を維持する。
2. **`renderer/`**
   * `core/` の読み取り専用インターフェース（可視範囲のチャンク／セルバッファ）と `Camera` のみを参照し、画面描画と座標変換（スクリーン ↔ ワールド）に責務を限定する。
   * React には一切依存しない。
3. **`ui/`**
   * `core/` の操作コマンド発行、`requestAnimationFrame` ループ管理、`renderer/` の呼び出し、ユーザー入力（マウス・タッチ・キーボード）のハンドリングを担当する。

---

## 3. ディレクトリ構成

```text
chroma-life/
├── mise.toml                 # node@22, pnpm@10 固定
├── package.json
├── tsconfig.json
├── vite.config.ts
├── biome.json
├── docs/
│   ├── concept.md            # 初期コンセプト
│   ├── spec.md               # Phase 1 確定仕様書
│   └── architecture.md       # 本ドキュメント
├── src/
│   ├── main.tsx              # エントリポイント
│   ├── core/                 # 純粋シミュレーション層（DOM/UI 非依存）
│   │   ├── index.ts          # 公開 API
│   │   ├── types.ts          # WorldOptions, CellData, WorldStats, etc.
│   │   ├── rule.ts           # B/S ビット演算、B0 マスク、パーサ／フォーマッタ
│   │   ├── hash.ts           # 決定論的ハッシュ（cellHash, mix32）
│   │   ├── color.ts          # sRGB ↔ Linear ↔ Oklab 変換・LUT・色ブレンド
│   │   ├── blend.ts          # ルール・色のブレンド集約ロジック
│   │   ├── engine.ts         # WorldEngine 共通インターフェース・ファクトリ
│   │   ├── finite-world.ts   # 有限ワールド（SoA ダブルバッファ、torus / fixed）
│   │   ├── chunk.ts          # 32x32 疎チャンク構造・境界マスク・プール
│   │   ├── infinite-world.ts # 無限ワールド（アクティブチャンク管理）
│   │   ├── codec/
│   │   │   ├── json.ts       # Chroma Life JSON v1 シリアライザ／デシリアライザ
│   │   │   └── rle.ts        # 標準 RLE パーサ
│   │   └── presets/
│   │       ├── rules.ts      # 定番ルールプリセット定義
│   │       └── patterns.ts   # 定番スタンプ＆複数種族対決シナリオ
│   ├── renderer/             # 描画層（React 非依存）
│   │   ├── index.ts
│   │   ├── types.ts          # WorldRenderer インターフェース、RenderMode
│   │   ├── camera.ts         # パン・ズーム・スクリーン↔ワールド座標変換
│   │   ├── rule-color.ts     # Rule Hash 可視化カラー生成（決定論的キャッシュ）
│   │   ├── canvas2d-renderer.ts  # M2: Canvas2D 実装
│   │   └── webgl2-renderer.ts    # M3: WebGL2 チャンクテクスチャ実装
│   └── ui/                   # UI 層（React 19 + Tailwind）
│       ├── App.tsx
│       ├── controller/
│       │   ├── simulation-loop.ts  # rAF ループ・TPS 制御・統計サンプリング
│       │   └── history.ts          # 差分パッチ方式 Undo / Redo スタック
│       ├── hooks/
│       │   ├── useCanvasInput.ts   # マウス・タッチ・パン/ズーム・描画補間
│       │   └── useKeyboard.ts      # ショートカットバインド
│       └── components/
│           ├── ViewportCanvas.tsx  # キャンバス＋スタンププレビュー＋ホバー検出
│           ├── TransportBar.tsx    # 再生／一時停止／1ステップ／速度／統計
│           ├── SidePanel.tsx       # 折りたたみサイドパネル
│           ├── ToolPalette.tsx     # ペン／消しゴム／スポイト／スタンプ／色
│           ├── RuleEditor.tsx      # B1..8 / S0..8 トグル＋テキスト＋プリセット
│           ├── WorldSettings.tsx   # 有限/無限・境界・集約・ブレンド・継承設定
│           ├── CellInspector.tsx   # ホバーセル情報表示
│           └── ImportExportModal.tsx # JSON 保存/読込・RLE インポート
└── tests/
    ├── core/                 # Vitest 単体テスト（仕様網羅・クロス検証）
    ├── renderer/             # Camera・RuleColor テスト
    └── bench/                # 50k / 100k アクティブセル性能ベンチマーク
```

---

## 4. 主要モジュール設計

### 4.1 `core/` — エンジン境界とメモリレイアウト

#### `WorldEngine` インターフェース
有限・無限の両実装および将来の WASM ラッパーが共通して実装する契約：

```ts
export interface CellSnapshot {
  readonly alive: boolean;
  readonly color: number; // 0x00RRGGBB
  readonly rule: number;  // 18-bit masked (B0 === 0)
}

export interface ChunkView {
  readonly cx: number;        // チャンクX座標（有限ワールドでも32x32タイルまたは全体1枚として提供可）
  readonly cy: number;
  readonly originX: number;   // ワールドX原点
  readonly originY: number;   // ワールドY原点
  readonly width: number;
  readonly height: number;
  readonly alive: Uint8Array;
  readonly color: Uint32Array;
  readonly rule: Uint32Array;
  readonly version: number;   // 変更検知用（WebGL2 テクスチャ再アップロード最適化）
}

export interface WorldEngine {
  readonly topology: 'finite' | 'infinite';
  readonly stepCount: number;
  readonly population: number;

  getOptions(): Readonly<WorldOptions>;
  setOptions(patch: Partial<WorldOptions>): void;

  step(count?: number): void;
  clear(): void;

  getCell(x: number, y: number): CellSnapshot;
  setCell(x: number, y: number, color: number, rule: number): void;
  deleteCell(x: number, y: number): void;

  /** 可視矩形 [minX, minY, maxX, maxY] と交差する非空チャンクを列挙する */
  forEachVisibleChunk(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    visitor: (chunk: ChunkView) => void,
  ): void;

  /** シリアライズ用：全生存セルを列挙 */
  forEachAliveCell(visitor: (x: number, y: number, color: number, rule: number) => void): void;
}
```

#### 有限ワールドの SoA ダブルバッファ設計
* 1 セルあたり `alive: Uint8Array (1B)` + `color: Uint32Array (4B)` + `rule: Uint32Array (4B)` = **9 bytes/cell**。
  * `128×128` で約 147KB（ダブルバッファ計 294KB）。
  * `1024×1024` でも約 9.4MB（計 18.8MB）と極めて省メモリ。
* `step()` は `current` バッファを読み取り専用で参照し `next` バッファへ書き込み、完了後に参照をスワップする。アロケーションは 0。
* `torus` / `fixed` で境界参照ロジックを分岐（内側領域 `[1..W-2, 1..H-2]` は境界チェックなしの高速パスで回す）。

#### 無限ワールドの `32×32` 疎チャンク設計
* チャンクサイズ：`CHUNK_SIZE = 32`（`CHUNK_SHIFT = 5`, `CHUNK_MASK = 31`, `CELLS = 1024`）。
* 各チャンクは SoA 配列（`alive: Uint8Array(1024)`, `color: Uint32Array(1024)`, `rule: Uint32Array(1024)`）、`aliveCount: number`、`borderMask: number`（8bit：N/S/W/E 辺および NW/NE/SW/SE 隅に生存セルが存在するか）、`version: number` を保持する。
* キー設計：`cx`, `cy`（int32）を `BigInt` または 2 段マップ `Map<number, Map<number, Chunk>>` で管理する。
  * **採用方針**：GC とキー文字列生成を避けるため、**2 段 `Map<number, Map<number, Chunk>>`（または `cx, cy` 範囲に応じた数値エンコード）** を採用し、さらにステップ開始時に隣接 8 チャンク参照をローカル変数へキャッシュしてホットループ内の Map ルックアップを排除する。
* アクティブ集合構築：
  * 現在の非空チャンクすべてを候補集合 `evalChunks` に入れる。
  * 各チャンクの `borderMask` に応じて、対応する隣接チャンク（例：北辺に生存セルがあるなら `(cx, cy - 1)`、北西隅にあるなら `(cx - 1, cy - 1)` も）を `evalChunks` に追加する。
  * `evalChunks` のみを更新し、次状態で `aliveCount === 0` になったチャンクはチャンクプールへ返却する。

#### 色・ルールブレンドの最適化
* `color.ts`：sRGB 8bit (`0..255`) → Linear float の変換は 256 要素の事前計算 `Float32Array` LUT を使用する。
* 誕生判定時、全親が同一色の場合は Oklab 変換をスキップしてそのままコピーする（色ドリフト防止＋大幅高速化）。
* 誕生判定時、全親が同一ルールの場合はビット集計・ハッシュ計算をスキップする。

---

### 4.2 `renderer/` — 段階的レンダラ設計（Canvas2D → WebGL2）

#### `WorldRenderer` インターフェース
```ts
export type RenderMode = 'color' | 'rule';

export interface RenderOptions {
  mode: RenderMode;
  showGrid: boolean;
  backgroundColor: number;
  finiteBounds?: { width: number; height: number };
}

export interface WorldRenderer {
  readonly backend: 'canvas2d' | 'webgl2';
  resize(width: number, height: number, dpr: number): void;
  render(engine: WorldEngine, camera: Camera, options: RenderOptions): void;
  dispose(): void;
}
```

#### M2: `Canvas2DRenderer`
* `forEachVisibleChunk` で画面内チャンクのみ走査。
* セルサイズに応じた最適化：
  * 拡大時（セルサイズが大きい）：可視領域内の生存セルを `fillRect` で描画（色変更回数を抑えつつシンプル・鮮明）。
  * 縮小／高密度時：オフスクリーン `ImageData`（チャンクまたはビューポート単位）へ `Uint32Array` 直接書き込み → `drawImage`（`imageSmoothingEnabled = false`）。
* 有限ワールド時はワールド外枠の境界ラインを描画。

#### M3: `WebGL2Renderer`
* 各 `32×32` チャンクを `RGBA8` の 2D テクスチャ（またはテクスチャアトラス／`TEXTURE_2D_ARRAY`）へ同期する。
* `ChunkView.version` が変化したチャンクのみ `texSubImage2D` で差分アップロードし、静止チャンクの再転送を避ける。
* `RenderMode`（`color` / `rule`）切替時はテクスチャ再構築フラグを立てて同期する。
* フラグメントシェーダ側でピクセル鮮明描画（拡大時は最近傍・グリッド線合成、縮小時はミップマップ／バイリニアでモアレ軽減）。
* WebGL2 コンテキスト取得失敗時は自動的に `Canvas2DRenderer` へフォールバックする。

#### `rule-color.ts`（ルール可視化モード）
* 18bit の `rule` 値を `mix32(rule ^ 0x517cc1b7)` でハッシュし、黄金角または一様色相マッピングにより Oklch（固定明度 `L=0.72`、彩度 `C=0.15`）→ sRGB へ変換して `Map<number, number>` でキャッシュする。
* 定番ルール（例：`B3/S23`）も含め、異なるルールが隣接したときに視覚的に明確に区別できる配色を生成する。

---

### 4.3 `ui/` — React とシミュレーションループの分離

* **60fps 維持のための重要設計**：
  * シミュレーション状態（`WorldEngine` インスタンス）と `Camera`、`requestAnimationFrame` ループは **React の state の外（`SimulationController` クラス / ref）** に置く。
  * React state に流すのは UI 表示に必要な情報のみ：
    * 設定値（ツール、ブラシ色・ルール、ワールドオプション、表示モード）
    * 統計情報（`stepCount`, `population`, `tps`, `fps`）は 100ms 間隔（10Hz）で間引き更新する。
    * ホバーインスペクタはカーソル移動時またはステップ更新時に現在セルが変わったときのみ更新する。
* **Undo / Redo（`history.ts`）**：
  * 1 操作（例：1 回のドラッグ描画）の開始から終了までに変更されたセルの「変更前スナップショット」と「変更後スナップショット」を差分パッチとして積む。
  * 全盤面コピーを避けることで、無限ワールドや大規模有限ワールドでも高速・省メモリに動作する。

---

## 5. テスト・検証・ベンチマーク戦略

### 5.1 単体テスト（Vitest）
1. **ルール・ビット演算テスト**
   * `parseRule` / `formatRule` の往復一致、小文字・順不同入力の正規化、`B0` の強制無効化。
2. **判定・孤立セル・エッジケーステスト**
   * 誕生・生存それぞれの `OR` / `AND` / `Majority`（特に同数 `2/4`, `1/2` が `Majority` で不成立になること）。
   * 孤立セル（`n=0`）が `S0=1` なら全モードで生存、`S0=0` なら全モードで死亡すること。
   * 生存継続セルの色・ルールが変化しないこと。
3. **遺伝・ブレンド・決定論テスト**
   * ルールブレンド全 4 方式（`majority` 同数タイブレーク含む、`or`, `and`, `random`）。
   * 色ブレンド全 3 方式（`oklab` の既知変換値検証・同一色非ドリフト、`srgb` 丸め、`random`）。
   * `ruleBlendMode='random'` & `colorBlendMode='random'` のペア継承一致。
   * 継承 OFF 時の `defaultColor` / `defaultRule` フォールバック。
   * 同一シードでの 100% 決定論再現性（異なるシードではタイブレーク結果が変化すること）。
4. **ワールド・境界・クロス検証テスト**
   * 有限ワールド `torus`（グライダーが端を跨いでループ）と `fixed`（端で消滅・ブロック停止）。
   * **有限(`fixed`) vs 無限ワールドのクロス検証**：複数種族が混在するパターン（境界未到達）およびチャンク境界（`x=0, 31, 32, -1`, `y=0, 31, 32, -1`）を跨ぐパターンを双方で 50 ステップ進め、全生存セルの座標・色・ルールが 1 ビットも違わず一致することを検証する。
5. **コーデックテスト**
   * JSON v1 のシリアライズ／デシリアライズ完全一致、不正データ時のエラー検証。
   * RLE パーサ（コメント、複数行、連続 `$`、B0 含むヘッダの安全処理）。

### 5.2 ベンチマーク（M3）
* `tests/bench/simulation.bench.ts` にて以下を計測・記録する：
  * 有限 `512×512`（ランダム密度 30%、異色・異ルール混在）の 1 ステップ所要時間。
  * 無限ワールドでアクティブセル 50,000 個／100,000 個（複数チャンク分散・Oklab＋Majority ブレンド有効）の 1 ステップ所要時間。

---

## 6. Orca オーケストレーション開発フロー

`AGENTS.md` の役割分担に従い、各マイルストーンを以下の体制で進める：

| マイルストーン | Gemini Neon（リーダー） | Claude Code（メイン実装） | Codex（補助実装・検証） |
| :--- | :--- | :--- | :--- |
| **M0** | 仕様・設計確定、タスク分割、統合確認 | Vite + React + TS + Tailwind + Vitest + Biome 雛形構築 | 設定・lint/typecheck/test 基盤検証 |
| **M1** | 進捗管理・仕様解釈調整・統合 | `src/core/`（ルール・ハッシュ・ブレンド・有限ワールド・JSON/RLE）実装 | 網羅単体テスト・エッジケース検証・独立コードレビュー |
| **M2** | UI/UX 調整・ブラウザ動作確認 | `src/renderer/`（Canvas2D）＋ `src/ui/` 主要機能実装 | プリセット拡充（ルール・対決シナリオ）・UI ロジックテスト・レビュー |
| **M3** | 性能目標判定・統合確認 | 無限ワールド（32×32 疎チャンク）＋ WebGL2 レンダラ実装 | 有限/無限クロス検証テスト・50k/100k ベンチマーク・並行/境界レビュー |
| **M4** | 最終受け入れ・ドキュメント同期 | Undo/Redo・RLE/JSON UI・ショートカット・タッチ仕上げ | 総合レビュー・回帰テスト拡充 |
