/** グリッド線を表示する最小のセルサイズ（CSS px） */
export const GRID_MIN_CELL_SIZE = 6;

const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

/** 0x00RRGGBB → メモリ上で R, G, B, A の順に並ぶ Uint32 表現（不透明） */
export function toPixel(color: number): number {
  const r = (color >>> 16) & 0xff;
  const g = (color >>> 8) & 0xff;
  const b = color & 0xff;
  return (
    (LITTLE_ENDIAN
      ? (0xff << 24) | (b << 16) | (g << 8) | r
      : (r << 24) | (g << 16) | (b << 8) | 0xff) >>> 0
  );
}

/** ワールド座標 → 物理ピクセルの 1 軸分の変換 */
export interface ScreenAxis {
  /** 1 セルあたりの物理ピクセル数 */
  readonly scale: number;
  /** 丸めていない物理ピクセル位置 */
  position(value: number): number;
  /** セル境界の物理ピクセル位置 */
  edge(value: number): number;
  /** セルの描画開始ピクセル */
  start(value: number): number;
}

/** 物理サイズは軸ごとに整数化されるため、実際のバッファ寸法で変換する。 */
export function createScreenAxis(
  center: number,
  cellSize: number,
  cssSize: number,
  pixels: number,
): ScreenAxis {
  const scale = (cellSize * pixels) / cssSize;
  const position = (value: number) => (value - center) * scale + pixels / 2;
  const edge = (value: number) => Math.round(position(value));
  // 1px 未満ではセル中心を含むピクセルを採用し、右端・下端での欠落を防ぐ。
  const start = scale >= 1 ? edge : (value: number) => Math.floor(position(value + 0.5));
  return { scale, position, edge, start };
}
