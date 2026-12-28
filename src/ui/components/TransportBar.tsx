import { useController, useStore } from '../controller/context';
import { MAX_TPS, MIN_TPS } from '../controller/simulation-loop';
import { Button } from './common';

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="min-w-14 text-center">
      <dt className="text-[10px] text-slate-500 uppercase">{label}</dt>
      <dd className="font-mono text-slate-200 text-xs tabular-nums">{value.toLocaleString()}</dd>
    </div>
  );
}

export function TransportBar() {
  const controller = useController();
  const { playing, tps, maxSpeed } = useStore(controller.ui);
  const stats = useStore(controller.stats);

  return (
    <div className="-translate-x-1/2 absolute bottom-3 left-1/2 flex w-max max-w-[calc(100%-1.5rem)] flex-wrap items-center justify-center gap-x-3 gap-y-2 rounded-xl border border-slate-700 bg-surface/95 px-3 py-2 shadow-xl">
      <div className="flex gap-1">
        <Button
          className="w-20"
          title="再生 / 一時停止 (Space)"
          onClick={() => controller.togglePlay()}
        >
          {playing ? '⏸ 停止' : '▶ 再生'}
        </Button>
        <Button title="1 ステップ進む (. / N)" onClick={() => controller.stepOnce()}>
          ⏭ 1 step
        </Button>
      </div>
      <div className="flex items-center gap-2">
        <input
          type="range"
          aria-label="TPS"
          className="w-28"
          min={MIN_TPS}
          max={MAX_TPS}
          value={tps}
          disabled={maxSpeed}
          onChange={(e) => controller.setTps(Number(e.target.value))}
        />
        <span className="w-14 font-mono text-slate-300 text-xs">
          {maxSpeed ? 'Max' : `${tps} TPS`}
        </span>
        <Button active={maxSpeed} onClick={() => controller.setMaxSpeed(!maxSpeed)}>
          Max
        </Button>
      </div>
      <dl className="flex gap-2">
        <Stat label="Step" value={stats.stepCount} />
        <Stat label="Population" value={stats.population} />
        <Stat label="TPS" value={stats.tps} />
        <Stat label="FPS" value={stats.fps} />
      </dl>
      <div className="flex gap-1">
        <Button title="全セル消去" onClick={() => controller.clear()}>
          クリア
        </Button>
        <Button title="全体表示 (0)" onClick={() => controller.resetCamera()}>
          全体表示
        </Button>
      </div>
    </div>
  );
}
