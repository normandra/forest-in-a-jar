import { EcosystemEngine } from './sim/EcosystemEngine.js';
import { SceneManager } from './render/SceneManager.js';
import { ObservatoryHUD } from './ui/HUD.js';

const viewportEl = document.getElementById('viewport');
const statusOverlay = document.getElementById('status-overlay');
const statusDetail = document.getElementById('status-detail');

function showStatusError(msg) {
  if (!statusOverlay) return;
  statusOverlay.classList.remove('hidden');
  statusOverlay.classList.add('error');
  const titleEl = statusOverlay.querySelector('.status-title');
  if (titleEl) titleEl.textContent = '3D Renderer Notice';
  if (statusDetail) statusDetail.textContent = msg;
}

function hideStatusOverlay() {
  if (!statusOverlay) return;
  statusOverlay.classList.add('hidden');
  statusOverlay.classList.remove('error');
}

window.addEventListener('error', (e) => {
  if (e?.message) showStatusError(e.message);
});
window.addEventListener('unhandledrejection', (e) => {
  const reason = e?.reason?.message || String(e?.reason || 'Module load failure');
  showStatusError(reason);
});

let engine = null;
let sceneManager = null;
let hud = null;

try {
  engine = new EcosystemEngine('balanced');
  sceneManager = new SceneManager(viewportEl, (lostMsg) => {
    if (lostMsg) showStatusError(lostMsg);
    else hideStatusOverlay();
  });
  hud = new ObservatoryHUD(engine, sceneManager);

  // Expose for live scientific inspection & performance profiling
  window.__SIM__ = {
    engine,
    sceneManager,
    hud,
    getPerfStats: () => sceneManager.getPerfStats(),
  };
} catch (err) {
  showStatusError(`WebGL initialization failed: ${err?.message || err}`);
  throw err;
}

let lastTimeMs = performance.now();
let elapsedRealSec = 0;
let firstFrameRendered = false;

function animate(nowMs) {
  requestAnimationFrame(animate);
  const dtReal = Math.min(0.05, Math.max(0.001, (nowMs - lastTimeMs) / 1000));
  lastTimeMs = nowMs;
  elapsedRealSec += dtReal;

  try {
    const ts0 = performance.now();
    engine.step(dtReal);
    sceneManager._perf.simMs = sceneManager._perf.simMs * 0.9 + (performance.now() - ts0) * 0.1;
    sceneManager.render(engine, dtReal, elapsedRealSec);
    hud.update(dtReal);
    if (!firstFrameRendered) {
      firstFrameRendered = true;
      hideStatusOverlay();
    }
  } catch (err) {
    showStatusError(`Render loop error: ${err?.message || err}`);
  }
}

requestAnimationFrame(animate);
