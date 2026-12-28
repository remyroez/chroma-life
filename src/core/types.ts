/**
 * B/S ルールの有効ビットマスク。
 * Bit 1..8 = B1..B8、Bit 9..17 = S0..S8。Bit 0（B0）は常に無効。
 */
export const RULE_MASK = 0x3fffe;

/** 誕生・生存判定の集約モード */
export type AggregateMode = 'or' | 'and' | 'majority';

/** 複数親からの誕生時のルールブレンド方式 */
export type RuleBlendMode = 'majority' | 'or' | 'and' | 'random';

/** 複数親からの誕生時の色ブレンド方式 */
export type ColorBlendMode = 'oklab' | 'srgb' | 'random';

export type WorldTopology = 'finite' | 'infinite';

/** 有限ワールドの境界条件 */
export type BoundaryMode = 'torus' | 'fixed';

export interface WorldOptions {
  topology: WorldTopology;
  /** 有限ワールドの幅（無限ワールドでは参照しない） */
  width: number;
  /** 有限ワールドの高さ（無限ワールドでは参照しない） */
  height: number;
  /** 有限ワールドの境界条件（無限ワールドでは参照しない） */
  boundary: BoundaryMode;
  birthMode: AggregateMode;
  survivalMode: AggregateMode;
  inheritColor: boolean;
  inheritRule: boolean;
  /** 色継承 OFF 時の既定色（0x00RRGGBB） */
  defaultColor: number;
  /** ルール継承 OFF 時の既定ルール */
  defaultRule: number;
  ruleBlendMode: RuleBlendMode;
  colorBlendMode: ColorBlendMode;
  /** 決定論的ハッシュのシード（uint32） */
  worldSeed: number;
}

export interface CellSnapshot {
  readonly alive: boolean;
  /** 0x00RRGGBB */
  readonly color: number;
  /** RULE_MASK 適用済みの 18bit 値（B0 === 0） */
  readonly rule: number;
}

export interface ChunkView {
  readonly cx: number;
  readonly cy: number;
  /** チャンク左上のワールド座標 */
  readonly originX: number;
  readonly originY: number;
  readonly width: number;
  readonly height: number;
  readonly alive: Uint8Array;
  readonly color: Uint32Array;
  readonly rule: Uint32Array;
  /** 変更検知用（テクスチャ再アップロードの最適化） */
  readonly version: number;
}

/** 有限・無限の両実装および将来の WASM ラッパーが共通して実装する契約 */
export interface WorldEngine {
  readonly topology: WorldTopology;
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

  /** シリアライズ用：全生存セルを列挙する */
  forEachAliveCell(visitor: (x: number, y: number, color: number, rule: number) => void): void;
}
