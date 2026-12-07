import { EcosystemEngine } from './sim/EcosystemEngine.js';
import { SceneManager } from './render/SceneManager.js';
import { ObservatoryHUD } from './ui/HUD.js';

const viewportEl = document.getElementById('viewport');

const engine = new EcosystemEngine('balanced');
const sceneManager = new SceneManager(viewportEl);
const hud = new ObservatoryHUD(engine, sceneManager);

// Expose for live scientific inspection & browser verification
window.__SIM__ = {
  engine,
  sceneManager,
  hud,
};

let lastTimeMs = performance.now();
let elapsedRealSec = 0;

function animate(nowMs) {
  requestAnimationFrame(animate);
  const dtReal = Math.min(0.05, Math.max(0.001, (nowMs - lastTimeMs) / 1000));
  lastTimeMs = nowMs;
  elapsedRealSec += dtReal;

  engine.step(dtReal);
  sceneManager.render(engine, dtReal, elapsedRealSec);
  hud.update(dtReal);
}

requestAnimationFrame(animate);
