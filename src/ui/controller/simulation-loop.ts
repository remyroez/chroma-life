export const MIN_TPS = 1;
export const MAX_TPS = 60;
const STATS_INTERVAL_MS = 100;
/** TPS / FPS を平均する時間幅 */
const RATE_WINDOW_MS = 1000;
/** 1 フレームでシミュレーションに使う時間の上限 */
const STEP_BUDGET_MS = 12;
// 粗い時計でも時間が進まない場合の無限ループを防ぐ。
const MAX_STEPS_WITHOUT_CLOCK_TICK = 1024;

export interface LoopStats {
  stepCount: number;
  population: number;
  fps: number;
  tps: number;
}

export interface LoopHost {
  step(): void;
  render(): void;
  getCounts(): { stepCount: number; population: number };
  onStats(stats: LoopStats): void;
}

export interface LoopClock {
  now(): number;
  requestFrame(callback: (time: number) => void): number;
  cancelFrame(handle: number): void;
}

const browserClock: LoopClock = {
  now: () => performance.now(),
  requestFrame: (callback) => requestAnimationFrame(callback),
  cancelFrame: (handle) => cancelAnimationFrame(handle),
};

/** rAF 駆動のループ。React の state には依存しない。 */
export class SimulationLoop {
  playing = false;
  private currentSpeed: number | 'max' = 10;

  get speed(): number | 'max' {
    return this.currentSpeed;
  }

  /** 低速時に貯めた時間を高速で消化しないよう、次の世代までの進捗だけ引き継ぐ。 */
  set speed(value: number | 'max') {
    const next = value === 'max' ? value : Math.min(MAX_TPS, Math.max(MIN_TPS, Math.round(value)));
    if (next === this.currentSpeed || Number.isNaN(next)) return;
    this.accumulator =
      this.currentSpeed === 'max' || next === 'max'
        ? 0
        : this.accumulator * (this.currentSpeed / next);
    this.currentSpeed = next;
  }

  private readonly host: LoopHost;
  private readonly clock: LoopClock;
  private handle: number | null = null;
  private dirty = true;
  private lastTime = 0;
  private accumulator = 0;
  private lastStatsTime = 0;
  private frames = 0;
  private steps = 0;
  private samples: { time: number; frames: number; steps: number }[] = [];

  constructor(host: LoopHost, clock: LoopClock = browserClock) {
    this.host = host;
    this.clock = clock;
  }

  start(): void {
    if (this.handle !== null) return;
    this.lastTime = this.clock.now();
    this.lastStatsTime = this.lastTime;
    this.samples = [{ time: this.lastTime, frames: this.frames, steps: this.steps }];
    this.dirty = true;
    this.handle = this.clock.requestFrame(this.tick);
  }

  stop(): void {
    if (this.handle === null) return;
    this.clock.cancelFrame(this.handle);
    this.handle = null;
  }

  setPlaying(playing: boolean): void {
    if (this.playing === playing) return;
    this.playing = playing;
    this.lastTime = this.clock.now();
    // 再開直後の 1 ステップ目は待たせない
    this.accumulator = playing && this.speed !== 'max' ? 1000 / this.speed : 0;
  }

  stepOnce(): void {
    this.host.step();
    this.steps++;
    this.dirty = true;
  }

  requestRender(): void {
    this.dirty = true;
  }

  private readonly tick = (): void => {
    const now = this.clock.now();
    // タブ復帰後などに大量のステップをまとめて実行しない
    const elapsed = now - this.lastTime;
    this.lastTime = now;
    this.frames++;

    const handle = this.handle;
    if (this.playing) this.advance(Math.max(0, elapsed));
    if (this.handle !== handle) return;
    if (this.dirty) {
      this.dirty = false;
      this.host.render();
    }
    if (this.handle === handle && now - this.lastStatsTime >= STATS_INTERVAL_MS)
      this.emitStats(now);
    if (this.handle === handle) this.handle = this.clock.requestFrame(this.tick);
  };

  private advance(elapsed: number): void {
    const start = this.clock.now();
    const deadline = start + STEP_BUDGET_MS;
    if (this.speed === 'max') {
      let previous = start;
      let stalled = 0;
      while (stalled < MAX_STEPS_WITHOUT_CLOCK_TICK) {
        this.stepOnce();
        const now = this.clock.now();
        if (!this.playing || this.handle === null || now >= deadline) break;
        stalled = now > previous ? 0 : stalled + 1;
        previous = now;
      }
      return;
    }
    const interval = 1000 / this.speed;
    this.accumulator += elapsed > 250 ? Math.min(interval, 250) : elapsed;
    while (this.accumulator >= interval) {
      this.accumulator -= interval;
      this.stepOnce();
      if (!this.playing || this.handle === null || this.clock.now() >= deadline) {
        this.accumulator = Math.min(this.accumulator, interval);
        break;
      }
    }
  }

  private emitStats(now: number): void {
    this.lastStatsTime = now;
    this.samples.push({ time: now, frames: this.frames, steps: this.steps });
    while (this.samples.length > 2 && now - (this.samples[0]?.time ?? now) > RATE_WINDOW_MS) {
      this.samples.shift();
    }
    const first = this.samples[0];
    const seconds = first ? (now - first.time) / 1000 : 0;
    this.host.onStats({
      ...this.host.getCounts(),
      fps: first && seconds > 0 ? Math.round((this.frames - first.frames) / seconds) : 0,
      tps: first && seconds > 0 ? Math.round((this.steps - first.steps) / seconds) : 0,
    });
  }
}
