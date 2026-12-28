import { describe, expect, it } from 'vitest';
import {
  blendColors,
  cellHash,
  formatHexColor,
  linearRgbToOklab,
  linearToSrgb8,
  oklabToLinearRgb,
  packRgb,
  parseHexColor,
  SALT_PARENT_PICK,
  SRGB_TO_LINEAR,
  unpackRgb,
} from '../../src/core';

describe('color', () => {
  it('pack / unpack / HEX 変換', () => {
    expect(packRgb(0x38, 0xbd, 0xf8)).toBe(0x38bdf8);
    expect(unpackRgb(0x38bdf8)).toEqual({ r: 0x38, g: 0xbd, b: 0xf8 });
    expect(parseHexColor('#38bdf8')).toBe(0x38bdf8);
    expect(formatHexColor(0x38bdf8)).toBe('#38BDF8');
    expect(formatHexColor(0xff)).toBe('#0000FF');
    for (const bad of ['', '#fff', '#GGGGGG', '#1234567']) {
      expect(() => parseHexColor(bad)).toThrow();
    }
  });

  it('sRGB 8-bit → Linear → sRGB が全 256 値で往復一致し、範囲外はクランプする', () => {
    for (let i = 0; i < 256; i++) expect(linearToSrgb8(SRGB_TO_LINEAR[i] as number)).toBe(i);
    expect(linearToSrgb8(-0.1)).toBe(0);
    expect(linearToSrgb8(1.1)).toBe(255);
  });

  it('Oklab の既知値と一致し、逆変換で戻る', () => {
    const red = linearRgbToOklab(1, 0, 0);
    expect(red[0]).toBeCloseTo(0.62796, 4);
    expect(red[1]).toBeCloseTo(0.22486, 4);
    expect(red[2]).toBeCloseTo(0.12585, 4);
    const white = linearRgbToOklab(1, 1, 1);
    expect(white[0]).toBeCloseTo(1, 5);
    expect(white[1]).toBeCloseTo(0, 5);
    expect(white[2]).toBeCloseTo(0, 5);
    const back = oklabToLinearRgb(...(Array.from(red) as [number, number, number]));
    expect(back[0]).toBeCloseTo(1, 5);
    expect(back[1]).toBeCloseTo(0, 5);
    expect(back[2]).toBeCloseTo(0, 5);
  });
});

describe('blendColors', () => {
  it('単一・同一色は全モードで無変換', () => {
    for (const mode of ['oklab', 'srgb', 'random'] as const) {
      expect(blendColors([0x123457], 1, mode, 1, 0, 0, 0)).toBe(0x123457);
      expect(blendColors([0x123457, 0x123457, 0x123457], 3, mode, 1, 0, 0, 0)).toBe(0x123457);
    }
  });

  it('count より後ろの要素（再利用バッファの残骸）を無視する', () => {
    const buffer = new Uint32Array([0x000000, 0x000002, 0xffffff]);
    expect(blendColors(buffer, 2, 'srgb', 1, 0, 0, 0)).toBe(0x000001);
    expect(blendColors(buffer, 1, 'oklab', 1, 0, 0, 0)).toBe(0);
  });

  it('srgb はチャンネル平均を四捨五入する', () => {
    expect(blendColors([0xff0000, 0x0000ff], 2, 'srgb', 1, 0, 0, 0)).toBe(0x800080);
  });

  it('oklab は知覚空間で平均する', () => {
    // 白と黒：L = 0.5 → linear 0.125 → sRGB 99
    expect(blendColors([0x000000, 0xffffff], 2, 'oklab', 1, 0, 0, 0)).toBe(0x636363);
    // 赤と青：CSS color-mix(in oklab, red, blue) と同じ
    expect(blendColors([0xff0000, 0x0000ff], 2, 'oklab', 1, 0, 0, 0)).toBe(0x8c53a2);
  });

  it('random はハッシュで選んだ親の色を返す', () => {
    const colors = [1, 2, 3];
    for (let x = -5; x < 5; x++) {
      expect(blendColors(colors, 3, 'random', 7, 4, x, 2)).toBe(
        colors[cellHash(7, 4, x, 2, SALT_PARENT_PICK) % 3],
      );
    }
  });
});
