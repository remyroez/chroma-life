import { RULE_MASK } from './types';

export { RULE_MASK };

/** 既定ルール：Conway's Life（B3/S23） */
export const DEFAULT_RULE = 0x01808;

const SURVIVAL_SHIFT = 9;

/** 有効ビットのみを残す。結果は常に B0 = 0、Bit 18 以上 = 0。 */
export function maskRule(rule: number): number {
  return rule & RULE_MASK;
}

/** 近傍生存数 `neighborCount`（0..8）での誕生を許可するか。B0 は常に不許可。 */
export function allowsBirth(rule: number, neighborCount: number): boolean {
  return ((maskRule(rule) >>> neighborCount) & 1) === 1;
}

/** 近傍生存数 `neighborCount`（0..8）での生存継続を許可するか。 */
export function allowsSurvival(rule: number, neighborCount: number): boolean {
  return ((rule >>> (SURVIVAL_SHIFT + neighborCount)) & 1) === 1;
}

/** 正規化形式 `B<昇順>/S<昇順>` に変換する（B0 は出力しない）。 */
export function formatRule(rule: number): string {
  let birth = '';
  let survival = '';
  for (let n = 0; n <= 8; n++) {
    if (allowsBirth(rule, n)) birth += n;
    if (allowsSurvival(rule, n)) survival += n;
  }
  return `B${birth}/S${survival}`;
}

/**
 * B/S 表記をビットマスクへ変換する。大文字小文字・数字の順序と重複・空白混入・
 * S 側が先の表記（`S23/B3`）を受理する。構文不正と `B0` はエラー。
 */
export function parseRule(input: string): number {
  const { rule, strippedB0 } = parseRuleLenient(input);
  if (strippedB0) {
    throw new Error(`B0 はサポートされていません: "${input}"`);
  }
  return rule;
}

/** RLE インポート向け。`B0` は除去して `strippedB0` で通知する。構文不正はエラー。 */
export function parseRuleLenient(input: string): { rule: number; strippedB0: boolean } {
  const match = /^(?:B([0-8]*)\/S([0-8]*)|S([0-8]*)\/B([0-8]*))$/i.exec(input.replace(/\s+/g, ''));
  if (!match) {
    throw new Error(`ルールの形式が不正です（例: B3/S23）: "${input}"`);
  }
  const birth = match[1] ?? match[4] ?? '';
  const survival = match[2] ?? match[3] ?? '';
  let raw = 0;
  for (const digit of birth) raw |= 1 << Number(digit);
  for (const digit of survival) raw |= 1 << (SURVIVAL_SHIFT + Number(digit));
  return { rule: maskRule(raw), strippedB0: (raw & 1) === 1 };
}
