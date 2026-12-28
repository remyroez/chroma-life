import { parseRuleLenient } from '../rule';

export interface RlePattern {
  width: number;
  height: number;
  /** `#N` 行のパターン名 */
  name?: string;
  /** ヘッダの `rule`（`maskRule` 適用済み） */
  rule?: number;
  /** ヘッダの `rule` から B0 を除去したか（ユーザーへの通知用） */
  strippedB0: boolean;
  /** 生存セルの相対座標 `(x, y)`。左上が原点 */
  cells: Array<[number, number]>;
}

const HEADER = /^x\s*=\s*(\d+)\s*,\s*y\s*=\s*(\d+)\s*(?:,\s*rule\s*=\s*(.+))?$/i;

/**
 * 標準 RLE（2 状態）を解析する。ヘッダと終端 `!` は必須で、`!` 以降は無視する。
 * 未対応トークン、およびヘッダの寸法からはみ出す生存セルはエラー。
 */
export function parseRle(text: string): RlePattern {
  let name: string | undefined;
  let header: RegExpExecArray | null = null;
  let body = '';
  for (const rawLine of text.split(/\r\n|\r|\n/)) {
    const line = rawLine.trim();
    if (line === '') continue;
    if (line.startsWith('#')) {
      if (line.startsWith('#N')) name ??= line.slice(2).trim() || undefined;
    } else if (!header) {
      header = HEADER.exec(line);
      if (!header) {
        throw new Error(`RLE のヘッダが不正です（例: x = 3, y = 3, rule = B3/S23）: "${line}"`);
      }
    } else {
      body += line;
      if (line.includes('!')) break;
    }
  }
  if (!header) throw new Error('RLE のヘッダ行（x = ..., y = ...）がありません');

  const width = Number(header[1]);
  const height = Number(header[2]);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)) {
    throw new RangeError('RLE の寸法が安全な整数の上限を超えます');
  }
  const parsedRule = header[3] === undefined ? undefined : parseRuleLenient(header[3]);

  const cells: Array<[number, number]> = [];
  let x = 0;
  let y = 0;
  let digits = '';
  let terminated = false;
  for (const token of body) {
    if (/\s/.test(token)) continue;
    if (token >= '0' && token <= '9') {
      digits += token;
      continue;
    }
    if (token === '!') {
      if (digits !== '') throw new Error('RLE の終端 "!" の前に余分な数値があります');
      terminated = true;
      break;
    }
    const run = digits === '' ? 1 : Number(digits);
    digits = '';
    if (!Number.isSafeInteger(run) || run < 1)
      throw new Error('RLE のランレングスは 1 以上の安全な整数が必要です');
    if (token === 'b') {
      x += run;
    } else if (token === 'o') {
      if (x + run > width || y >= height) {
        throw new Error(`RLE の生存セルがヘッダの寸法 ${width}x${height} を超えています`);
      }
      for (let i = 0; i < run; i++) cells.push([x++, y]);
    } else if (token === '$') {
      y += run;
      x = 0;
    } else {
      throw new Error(`RLE に未対応の文字があります: "${token}"`);
    }
  }
  if (!terminated) throw new Error('RLE の終端 "!" がありません');

  return {
    width,
    height,
    ...(name !== undefined && { name }),
    ...(parsedRule && { rule: parsedRule.rule }),
    strippedB0: parsedRule?.strippedB0 ?? false,
    cells,
  };
}
