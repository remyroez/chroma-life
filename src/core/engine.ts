import { FiniteWorldEngine } from './finite-world';
import { createDefaultWorldOptions } from './options';
import type { WorldEngine, WorldOptions } from './types';

export { createDefaultWorldOptions };

/**
 * オプションに応じたエンジンを生成する。
 * @param initialStep 開始ステップ番号。ハッシュがステップ番号に依存するため、保存データの復元時に指定する。
 */
export function createWorldEngine(
  options: Partial<WorldOptions> = {},
  initialStep = 0,
): WorldEngine {
  const resolved = createDefaultWorldOptions(options);
  if (resolved.topology === 'infinite') {
    throw new Error('無限ワールド（topology: "infinite"）は未実装です（M3 で実装予定）');
  }
  return new FiniteWorldEngine(resolved, initialStep);
}
