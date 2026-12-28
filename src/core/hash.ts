/** `random` 方式での親選択用ソルト（色・ルールで共有しペア継承を保証する） */
export const SALT_PARENT_PICK = 0x1001;
/** ルール多数決の同数ビット `b` に対し `SALT_RULE_TIE_BASE + b` を使う */
export const SALT_RULE_TIE_BASE = 0x2000;

/** 32-bit unsigned 整数ミキサ（Murmur3 fmix32 ベース） */
export function mix32(h: number): number {
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** 処理順に依存しない決定論的ハッシュ（docs/spec.md 4.2）。uint32 を返す。 */
export function cellHash(seed: number, step: number, x: number, y: number, salt: number): number {
  let h = mix32((seed ^ 0x9e3779b9) >>> 0);
  h = mix32((h ^ (step >>> 0)) >>> 0);
  h = mix32((h ^ (x | 0)) >>> 0);
  h = mix32((h ^ (y | 0)) >>> 0);
  h = mix32((h ^ (salt >>> 0)) >>> 0);
  return h >>> 0;
}
