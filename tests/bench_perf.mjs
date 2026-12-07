import { EcosystemEngine } from '../src/sim/EcosystemEngine.js';

function bench(label, fn) {
  const t0 = Date.now();
  const res = fn();
  const ms = Date.now() - t0;
  print(`${label}: ${ms} ms`);
  return { ms, res };
}

// Warm up JIT
{
  const e = new EcosystemEngine('balanced', true);
  e.advanceSeconds(86400);
}

// 1. Real-time 1x (1,000 frames at 60fps)
bench('1,000 frames @ 1x (dt=16.67ms)', () => {
  const e = new EcosystemEngine('balanced', true);
  for (let i = 0; i < 1000; i++) e.step(1 / 60);
});

// 2. Time-lapse 100,000x (120 frames = 2 seconds real-time)
bench('120 frames @ 100,000x (2s wall time)', () => {
  const e = new EcosystemEngine('balanced', true);
  e.setTimeScale(100000);
  for (let i = 0; i < 120; i++) e.step(1 / 60);
});

// 3. Single simulated 24h day
bench('1 simulated day (86,400 s)', () => {
  const e = new EcosystemEngine('balanced', true);
  e.advanceSeconds(86400);
});

// 4. 365 simulated days (overwatered mold + springtails stress case)
bench('365 simulated days (overwatered stress)', () => {
  const e = new EcosystemEngine('overwatered', true);
  for (let d = 0; d < 365; d++) e.advanceSeconds(86400);
});
