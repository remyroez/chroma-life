import { build } from 'vite';
import { test } from 'vitest';

// Vitest のモジュール間参照の計測処理がホットループに入らないよう、本番同様に
// core を 1 モジュールに束ねる。出力はメモリ上だけで、既存の dist は変更しない。
const bundle = await build({
  configFile: false,
  logLevel: 'error',
  build: {
    lib: { entry: 'src/core/index.ts', formats: ['es'] },
    write: false,
  },
});
const output = Array.isArray(bundle) ? bundle[0] : bundle;
if (!output || !('output' in output)) throw new Error('core のビルドに失敗しました');
const url = `data:text/javascript;charset=utf-8,${encodeURIComponent(output.output[0].code)}`;
const { cellHash, createWorldEngine, parseRule }: typeof import('../../src/core') = await import(
  url
);

const rules = ['B3/S23', 'B36/S23', 'B3678/S34678', 'B2/S'].map(parseRule);
const cases = [
  { topology: 'finite', size: 512, population: Math.round(512 * 512 * 0.3) },
  { topology: 'infinite', size: 416, population: 50_000 },
  { topology: 'infinite', size: 576, population: 100_000 },
] as const;

for (const { topology, size, population } of cases) {
  const name = `${topology} ${size}×${size} (${population} cells)`;
  test(name, { timeout: 30_000 }, async ({ bench }) => {
    const world = createWorldEngine({
      topology,
      width: size,
      height: size,
      inheritColor: true,
      inheritRule: true,
      colorBlendMode: 'oklab',
      ruleBlendMode: 'majority',
    });
    // 残りの座標数に応じて抽出確率を変え、重複なしで指定数をランダム配置する。
    const cells: [number, number, number, number][] = [];
    const offset = topology === 'finite' ? 0 : size / 2;
    for (let i = 0; i < size * size; i++) {
      const x = (i % size) - offset;
      const y = Math.floor(i / size) - offset;
      const probability = (population - cells.length) / (size * size - i);
      if (cellHash(42, 0, x, y, 0) / 2 ** 32 >= probability) continue;
      const h = cellHash(42, 0, x, y, 1);
      cells.push([x, y, h >>> 8, rules[h % rules.length] as number]);
    }

    // 配置は計測外。毎回同じ世代から始め、過疎化・全滅による過小評価を防ぐ。
    const reset = () => {
      world.clear();
      for (const [x, y, color, rule] of cells) world.setCell(x, y, color, rule);
      if (world.population !== population) throw new Error('初期生存数が一致しません');
    };
    const result = await bench(name, { beforeEach: reset, async: false }, () => world.step()).run({
      warmupTime: 250,
      warmupIterations: 5,
      time: 1000,
      iterations: 30,
    });
    console.log(
      `${name}: ${result.latency.mean.toFixed(3)} ms/step, ${result.throughput.mean.toFixed(2)} ops/s`,
    );
  });
}
