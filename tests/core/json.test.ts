import { describe, expect, it } from 'vitest';
import {
  createWorldEngine,
  deserializeWorldFromJson,
  parseRule,
  parseWorldJson,
  serializeWorldToJson,
  type WorldJson,
} from '../../src/core';

function sample() {
  const engine = createWorldEngine({
    width: 16,
    height: 12,
    boundary: 'fixed',
    survivalMode: 'majority',
    colorBlendMode: 'srgb',
    defaultColor: 0x00ff00,
    worldSeed: 0xffffffff,
  });
  const conway = parseRule('B3/S23');
  engine.setCell(5, 5, 0x38bdf8, conway);
  engine.setCell(6, 5, 0x38bdf8, parseRule('B36/S23'));
  engine.setCell(7, 5, 0xf43f5e, conway);
  engine.step(3);
  engine.setCell(0, 0, 0x38bdf8, conway);
  engine.setCell(1, 0, 0xf43f5e, conway);
  return engine;
}

describe('JSON v1', () => {
  it('指定した上限ちょうどまで受け入れ、超過時はセル展開前に拒否する', () => {
    const json = serializeWorldToJson(sample());
    expect(parseWorldJson(json, json.cells.length).cells).toHaveLength(json.cells.length);
    expect(() => parseWorldJson({ ...json, cells: new Array(4_194_305) }, 4_194_304)).toThrow(
      '上限',
    );
  });
  it('文字列経由で完全に往復し、その後の進行も一致する', () => {
    const engine = sample();
    const json = serializeWorldToJson(engine, { name: 'テスト' });
    const restored = deserializeWorldFromJson(JSON.stringify(json));
    expect(restored.meta).toEqual({ name: 'テスト' });
    expect(restored.engine.getOptions()).toEqual(engine.getOptions());
    expect(restored.engine.stepCount).toBe(3);
    expect(serializeWorldToJson(restored.engine, restored.meta)).toEqual(json);
    engine.step(5);
    restored.engine.step(5);
    expect(serializeWorldToJson(restored.engine)).toEqual(serializeWorldToJson(engine));
  });

  it('パレットを重複排除する', () => {
    const engine = createWorldEngine();
    engine.setCell(0, 0, 0x38bdf8, 0x01808);
    engine.setCell(1, 0, 0x38bdf8, 0x01808);
    engine.setCell(2, 0, 0xf43f5e, 0x01808);
    const json = serializeWorldToJson(engine);
    expect(json.palette).toEqual({ colors: ['#38BDF8', '#F43F5E'], rules: ['B3/S23'] });
    expect(json.cells).toEqual([
      [0, 0, 0, 0],
      [1, 0, 0, 0],
      [2, 0, 1, 0],
    ]);
  });

  it('infinite はサイズと境界条件がなくても復元できる', () => {
    const { width: _w, height: _h, boundary: _b, ...world } = serializeWorldToJson(sample()).world;
    const json = {
      ...serializeWorldToJson(sample()),
      world: { ...world, topology: 'infinite' },
      cells: [[-100, 2147483647, 0, 0]],
    };
    expect(parseWorldJson(json).cells).toEqual([[-100, 2147483647, 0x38bdf8, 0x01808]]);
    const { engine } = deserializeWorldFromJson(json);
    expect(engine.topology).toBe('infinite');
    expect(engine.getCell(-100, 2147483647).color).toBe(0x38bdf8);
  });

  // biome-ignore lint/suspicious/noExplicitAny: 不正な入力を作るため
  const corruptions: [string, (json: any) => void][] = [
    ['format', (j) => (j.format = 'other')],
    ['version', (j) => (j.version = 2)],
    ['world 欠落', (j) => delete j.world],
    ['サイズ不足', (j) => (j.world.width = 4)],
    ['負の step', (j) => (j.world.step = -1)],
    ['不正な列挙値', (j) => (j.options.birthMode = 'xor')],
    ['真偽値でない', (j) => (j.options.inheritRule = 1)],
    ['不正なシード', (j) => (j.options.worldSeed = -1)],
    ['不正な色', (j) => (j.palette.colors[0] = '#XYZ')],
    ['不正なルール', (j) => (j.palette.rules[0] = 'B9/S')],
    ['B0 ルール', (j) => (j.palette.rules[0] = 'B03/S23')],
    ['色インデックス範囲外', (j) => (j.cells[0][2] = 99)],
    ['ルールインデックス範囲外', (j) => (j.cells[0][3] = -1)],
    ['座標が文字列', (j) => (j.cells[0][0] = '1')],
    ['座標が小数', (j) => (j.cells[0][0] = 1.5)],
    ['座標が範囲外', (j) => (j.cells[0][0] = 16)],
    ['タプル長', (j) => j.cells[0].pop()],
    ['重複座標', (j) => j.cells.push(j.cells[0])],
  ];
  it.each(corruptions)('不正データはエラー: %s', (_label, corrupt) => {
    const json: WorldJson = structuredCloneJson(serializeWorldToJson(sample()));
    corrupt(json);
    expect(() => deserializeWorldFromJson(json)).toThrow();
  });

  it.each(['', '{', 'null', '[]', '"x"'])('JSON でない・オブジェクトでない入力: %j', (text) => {
    expect(() => deserializeWorldFromJson(text)).toThrow();
  });
});

function structuredCloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
