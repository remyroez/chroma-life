import { cellHash, SALT_PARENT_PICK } from './hash';
import type { ColorBlendMode } from './types';

export const DEFAULT_COLOR = 0x38bdf8;

/** 0..255 の各チャンネルを 0x00RRGGBB に詰める。 */
export function packRgb(r: number, g: number, b: number): number {
  return ((r & 0xff) << 16) | ((g & 0xff) << 8) | (b & 0xff);
}

export function unpackRgb(color: number): { r: number; g: number; b: number } {
  return { r: (color >>> 16) & 0xff, g: (color >>> 8) & 0xff, b: color & 0xff };
}

/** `#RRGGBB`（`#` 省略可、大文字小文字不問）を 0x00RRGGBB に変換する。不正形式はエラー。 */
export function parseHexColor(hex: string): number {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) {
    throw new Error(`色の形式が不正です（例: #38BDF8）: "${hex}"`);
  }
  return Number.parseInt(match[1] as string, 16);
}

/** 大文字 `#RRGGBB` に変換する。 */
export function formatHexColor(color: number): string {
  return `#${(color & 0xffffff).toString(16).toUpperCase().padStart(6, '0')}`;
}

/** sRGB 8-bit → Linear sRGB（IEC 61966-2-1 逆ガンマ）の LUT */
export const SRGB_TO_LINEAR: Float32Array = Float32Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});

/** Linear sRGB の 1 チャンネルを `[0, 1]` にクランプし、sRGB 8-bit 整数へ変換する。 */
export function linearToSrgb8(linear: number): number {
  const v = Math.min(1, Math.max(0, linear));
  const encoded = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
  return Math.min(255, Math.max(0, Math.round(encoded * 255)));
}

/** Linear sRGB → Oklab。結果 `[L, a, b]` を `out` に書き込んで返す。 */
export function linearRgbToOklab(
  r: number,
  g: number,
  b: number,
  out: Float64Array = new Float64Array(3),
): Float64Array {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  out[0] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  out[1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  out[2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return out;
}

/** Oklab → Linear sRGB（クランプなし）。結果 `[r, g, b]` を `out` に書き込んで返す。 */
export function oklabToLinearRgb(
  L: number,
  a: number,
  b: number,
  out: Float64Array = new Float64Array(3),
): Float64Array {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  out[0] = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  out[1] = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  out[2] = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  return out;
}

/** ホットパスでのアロケーションを避けるための作業領域 */
const scratch = new Float64Array(3);

function blendOklab(colors: Uint32Array | readonly number[], count: number): number {
  let sumL = 0;
  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < count; i++) {
    const c = colors[i] as number;
    linearRgbToOklab(
      SRGB_TO_LINEAR[(c >>> 16) & 0xff] as number,
      SRGB_TO_LINEAR[(c >>> 8) & 0xff] as number,
      SRGB_TO_LINEAR[c & 0xff] as number,
      scratch,
    );
    sumL += scratch[0] as number;
    sumA += scratch[1] as number;
    sumB += scratch[2] as number;
  }
  oklabToLinearRgb(sumL / count, sumA / count, sumB / count, scratch);
  return packRgb(
    linearToSrgb8(scratch[0] as number),
    linearToSrgb8(scratch[1] as number),
    linearToSrgb8(scratch[2] as number),
  );
}

function blendSrgb(colors: Uint32Array | readonly number[], count: number): number {
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  for (let i = 0; i < count; i++) {
    const c = colors[i] as number;
    sumR += (c >>> 16) & 0xff;
    sumG += (c >>> 8) & 0xff;
    sumB += c & 0xff;
  }
  return packRgb(Math.round(sumR / count), Math.round(sumG / count), Math.round(sumB / count));
}

/**
 * `colors` の先頭 `count` 個（`count >= 1`、固定走査順）をブレンドする。
 * 単一または全要素が同一色なら、浮動小数点ドリフトを避けるため変換せずそのまま返す。
 */
export function blendColors(
  colors: Uint32Array | readonly number[],
  count: number,
  mode: ColorBlendMode,
  seed: number,
  step: number,
  x: number,
  y: number,
): number {
  const first = colors[0] as number;
  let i = 1;
  while (i < count && colors[i] === first) i++;
  if (i >= count) return first;

  switch (mode) {
    case 'oklab':
      return blendOklab(colors, count);
    case 'srgb':
      return blendSrgb(colors, count);
    case 'random':
      return colors[cellHash(seed, step, x, y, SALT_PARENT_PICK) % count] as number;
  }
}
