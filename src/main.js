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

  const handleDropObject = (kind = 'random') => {
    if (engine.state.sealed) {
      engine.toggleLid();
      hud.syncControlsFromState();
    }
    return sceneManager.dropPebble(kind);
  };

  sceneManager.setInteractionHooks({
    onToggleLid: () => {
      if (sceneManager.physics.glassState === 'shattered') return;
      engine.toggleLid();
      sceneManager.sound.playCorkPop();
      hud.syncControlsFromState();
    },
    onForceUnsealed: () => {
      if (engine.state.sealed) {
        engine.state.sealed = false;
        hud.syncControlsFromState();
      }
    },
    onStartle: (intensity) => {
      engine.ecology.startleSpringtails(intensity);
    },
    onDropObject: handleDropObject,
  });
  hud.onDropObject = handleDropObject;

  // Initialize Rapier3D WASM physics & CC0 photogrammetry asynchronously without blocking first WebGL paint
  sceneManager.initPhysics().then((info) => {
    hud.setPhysicsBadge(info);
  });
  sceneManager.initPhotorealism((st) => {
    hud.setPhotoBadge(st);
  });

  // Expose for live scientific inspection, physics & photorealism control
  window.__SIM__ = {
    engine,
    sceneManager,
    hud,
    visuals: {
      get photoStatus() {
        return { ...sceneManager.photorealism.status };
      },
      get ultraFx() {
        return sceneManager.postEffects.ultraFx;
      },
      get hdriPreset() {
        return sceneManager.photorealism.activeHdri;
      },
      setHdriPreset: (id) => sceneManager.setHdriPreset(id),
      setUltraFx: (enabled) => sceneManager.setUltraFx(enabled),
      captureCinemaPhoto: () => hud.triggerCinemaPhoto(),
    },
    physics: {
      get backend() {
        return sceneManager.physics.backend;
      },
      get version() {
        return sceneManager.physics.version;
      },
      get bodyCount() {
        return sceneManager.physics.getDebugInfo().bodyCount;
      },
      get jarTiltDeg() {
        return sceneManager.physics.getDebugInfo().jarTiltDeg;
      },
      get jarPos() {
        return sceneManager.physics.getDebugInfo().jarPos;
      },
      get pebbleCount() {
        return sceneManager.physics.pebbles.length;
      },
      get glassState() {
        return sceneManager.physics.glassState;
      },
      get soilFillFrac() {
        return sceneManager.physics.soilFillFrac;
      },
      get spilledCount() {
        return sceneManager.physics.spilledDirt.length + sceneManager.physics.spilledLeca.length;
      },
      get grainCount() {
        return sceneManager.physics.granular.getStats().activeCount;
      },
      get shardCount() {
        return sceneManager.physics.glassShards.length;
      },
      tapJar: () => sceneManager.tapJarCenter(),
      pokeAt: (x, y, z, vx = 0, vy = -2.0, vz = 0, radius = 0.28) =>
        sceneManager.physics.pokeAt({ x, y, z }, { x: vx, y: vy, z: vz }, radius, 1.0),
      shakeJar: () => sceneManager.shakeJar(),
      flipAndPour: () => sceneManager.flipAndPourJar(),
      smashJar: () => sceneManager.smashJar(),
      rebuildJar: () => sceneManager.rebuildJar(),
      dropObject: (kind = 'random') => handleDropObject(kind),
      resetJarPose: () => sceneManager.rebuildJar(),
      setInteractMode: (mode) => hud.setInteractMode(mode),
    },
    getPerfStats: () => sceneManager.getPerfStats(),
  };
} catch (err) {
  showStatusError(`WebGL initialization failed: ${err?.message || err}`);
  throw err;
}

let lastTimeMs = performance.now();
let elapsedRealSec = 0;
let firstFrameRendered = false;
let rafId = 0;
let disposed = false;

function animate(nowMs) {
  if (disposed) return;
  rafId = requestAnimationFrame(animate);
  if (document.hidden) {
    lastTimeMs = nowMs;
    return;
  }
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

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) lastTimeMs = performance.now();
});

window.addEventListener('pagehide', () => {
  if (disposed) return;
  disposed = true;
  if (rafId) cancelAnimationFrame(rafId);
  try {
    sceneManager?.dispose();
  } catch (_e) {}
});

rafId = requestAnimationFrame(animate);
