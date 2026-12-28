import { describe, expect, it, vi } from 'vitest';
import { type LoopClock, SimulationLoop } from '../../src/ui/controller/simulation-loop';

function setup(stepCost = 0) {
  let now = 0;
  let id = 0;
  const pending = new Map<number, (time: number) => void>();
  const clock: LoopClock = {
    now: () => now,
    requestFrame(callback) {
      pending.set(++id, callback);
      return id;
    },
    cancelFrame(handle) {
      pending.delete(handle);
    },
  };
  const frame = (ms: number) => {
    now += ms;
    const batch = [...pending.values()];
    pending.clear();
    for (const callback of batch) callback(now);
  };
  let count = 0;
  const host = {
    step: vi.fn(() => {
      count++;
      now += stepCost;
    }),
    getCounts: () => ({ stepCount: count, population: 2 }),
    render: vi.fn(),
    onStats: vi.fn(),
  };
  const loop = new SimulationLoop(host, clock);
  loop.start();
  return { loop, host, frame, pending };
}

describe('SimulationLoop', () => {
  it('停止時は dirty のみ描画し、統計は 100ms ごとに発行する', () => {
    const { loop, host, frame, pending } = setup();
    loop.start();
    expect(pending.size).toBe(1);
    for (let i = 0; i < 9; i++) frame(10);
    expect(host.render).toHaveBeenCalledOnce();
    expect(host.onStats).not.toHaveBeenCalled();
    loop.stepOnce();
    loop.requestRender();
    frame(10);
    expect(host.render).toHaveBeenCalledTimes(2);
    expect(host.onStats).toHaveBeenCalledWith({ stepCount: 1, population: 2, tps: 10, fps: 100 });
    loop.stop();
    loop.stop();
    frame(100);
    expect(host.onStats).toHaveBeenCalledOnce();
    expect(pending.size).toBe(0);
  });

  it('初回は即時、以後は経過時間に従い停止中の時間を持ち越さない', () => {
    const { loop, host, frame } = setup();
    loop.setPlaying(true);
    frame(0);
    frame(99);
    expect(host.step).toHaveBeenCalledOnce();
    frame(101);
    expect(host.step).toHaveBeenCalledTimes(3);
    loop.setPlaying(false);
    frame(1000);
    loop.setPlaying(true);
    frame(1);
    expect(host.step).toHaveBeenCalledTimes(4);
  });

  it('低速から高速・Max へ切り替えても過去の時間を再消化しない', () => {
    const { loop, host, frame } = setup(2);
    loop.speed = 0;
    expect(loop.speed).toBe(1);
    loop.setPlaying(true);
    for (let i = 0; i < 4; i++) frame(200);
    expect(host.step).toHaveBeenCalledOnce();
    loop.speed = 999;
    expect(loop.speed).toBe(60);
    frame(5);
    expect(host.step).toHaveBeenCalledTimes(2);
    loop.speed = 'max';
    frame(16);
    expect(host.step).toHaveBeenCalledTimes(8);
    loop.speed = 10;
    frame(10);
    expect(host.step).toHaveBeenCalledTimes(8);
  });

  it('タブ復帰時は大量に追いつかず、次フレームから進める', () => {
    const { loop, host, frame } = setup();
    loop.speed = 60;
    loop.setPlaying(true);
    frame(0);
    frame(60000);
    expect(host.step.mock.calls.length).toBeLessThanOrEqual(2);
    frame(17);
    expect(host.step.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('Max で時計が進まなくても制御を返し、再描画する', () => {
    const { loop, host, frame } = setup();
    loop.speed = 'max';
    loop.setPlaying(true);
    frame(16);
    expect(host.step.mock.calls.length).toBeGreaterThan(0);
    expect(host.render).toHaveBeenCalledOnce();
  });

  it.each(['render', 'onStats'] as const)('%s 内で停止すると次の rAF を予約しない', (method) => {
    const { loop, host, frame, pending } = setup();
    host[method].mockImplementation(() => loop.stop());
    frame(100);
    expect(pending.size).toBe(0);
    loop.start();
    expect(pending.size).toBe(1);
  });
});
