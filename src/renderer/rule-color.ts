import { linearToSrgb8, maskRule, mix32, oklabToLinearRgb, packRgb } from '../core';

const LIGHTNESS = 0.72;
const CHROMA = 0.15;
const RULE_HASH_SALT = 0x517cc1b7;

const cache = new Map<number, number>();

/** ルール値から決定論的な表示色（0x00RRGGBB）を返す。 */
export function getRuleDisplayColor(rule: number): number {
  const key = maskRule(rule);
  const cached = cache.get(key);
  if (cached !== undefined) return cached;

  const hue = (mix32((key ^ RULE_HASH_SALT) >>> 0) / 0x100000000) * Math.PI * 2;
  const [r = 0, g = 0, b = 0] = oklabToLinearRgb(
    LIGHTNESS,
    CHROMA * Math.cos(hue),
    CHROMA * Math.sin(hue),
  );
  const color = packRgb(linearToSrgb8(r), linearToSrgb8(g), linearToSrgb8(b));
  cache.set(key, color);
  return color;
}
