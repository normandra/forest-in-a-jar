import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

import { createProceduralTextures } from './textures.js';
import { buildIndoorEnvironment } from './environment.js';
import { buildTerrainAndHardscape } from './terrainAndHardscape.js';
import { buildFlora } from './flora.js';
import { buildMicrofauna } from './microfauna.js';
import { buildJarAndCondensation } from './jarAndCondensation.js';
import { JarInteraction } from './JarInteraction.js';
import { JarPhysics } from '../sim/JarPhysics.js';
import { PhotorealismLoader } from './PhotorealismLoader.js';
import { PostEffects } from './PostEffects.js';
import { createGlassShardsSystem } from './GlassFracture.js';
import { SoundFX } from './SoundFX.js';

export const CAMERA_PRESETS = {
  hero: {
    label: 'Hero Jar',
    pos: [0.22, 2.40, 7.12],
    target: [0.02, 1.45, 0],
  },
  moss: {
    label: 'Macro Moss',
    pos: [-0.85, 1.48, 1.68],
    target: [-0.15, 0.96, -0.05],
  },
  strata: {
    label: 'Soil Strata',
    pos: [0.95, 0.62, 2.35],
    target: [0, 0.48, 0],
  },
  canopy: {
    label: 'Canopy SSS',
    pos: [0.85, 2.25, 1.75],
    target: [-0.05, 1.35, 0.02],
  },
  fauna: {
    label: 'Clean-Up Crew',
    pos: [0.64, 1.26, 1.24],
    target: [0.30, 0.86, 0.48],
  },
  top: {
    label: 'Top View',
    pos: [0.05, 4.95, 1.05],
    target: [0, 0.95, 0],
  },
};

export class SceneManager {
  constructor(container, onContextLost = null) {
    this.container = container;
    this.onContextLost = onContextLost;

    const ua = navigator.userAgent || '';
    this.isMobile =
      /Mobi|Android|iPhone|iPad|iPod/i.test(ua) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

    const width = Math.max(1, container.clientWidth || window.innerWidth);
    const height = Math.max(1, container.clientHeight || window.innerHeight);

    try {
      this.renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: this.isMobile ? 'default' : 'high-performance',
      });
    } catch (_primaryErr) {
      this.renderer = new THREE.WebGLRenderer({
        antialias: false,
        powerPreference: 'default',
        failIfMajorPerformanceCaveat: false,
      });
    }
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.isMobile ? 1.5 : 2));
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      if (this.onContextLost) this.onContextLost('WebGL graphics context lost. Reload or close extra browser tabs.');
    }, false);
    this.renderer.domElement.addEventListener('webglcontextrestored', () => {
      if (this.onContextLost) this.onContextLost(null);
    }, false);

    this.scene = new THREE.Scene();
    const aspect = width / height;
    const fov = aspect < 1.0 ? Math.min(54, 34 * Math.pow(1.0 / Math.max(0.42, aspect), 0.38)) : 34;
    this.camera = new THREE.PerspectiveCamera(fov, aspect, 0.05, 60);
    this.camera.position.set(...CAMERA_PRESETS.hero.pos);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.target.set(...CAMERA_PRESETS.hero.target);
    this.controls.minDistance = 1.15;
    this.controls.maxDistance = 8.5;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.minPolarAngle = 0.15;

    // World-space interior & exterior (zero substitution across intact/pour/smash)
    this.textures = createProceduralTextures();
    this.env = buildIndoorEnvironment(this.renderer, this.scene, this.textures, { isMobile: this.isMobile });

    this.jarAssembly = new THREE.Group();
    this.scene.add(this.jarAssembly);

    this.hardscape = buildTerrainAndHardscape(this.scene, this.textures, { isMobile: this.isMobile });
    this.flora = buildFlora(this.scene, this.textures, this.hardscape);
    this.microfauna = buildMicrofauna(this.scene, this.flora.mossSurfaceY);
    this.jar = buildJarAndCondensation(this.jarAssembly, this.textures, {
      isMobile: this.isMobile,
      corkParent: this.scene,
    });

    this.jarAssembly.add(this.env.motes);
    this.env.beamMesh.renderOrder = 6;
    this.env.motes.renderOrder = 7;

    // Unified destructive Rapier3D + GranularWorld XPBD Physics
    this.physics = new JarPhysics({ isMobile: this.isMobile });
    this._propVisualMap = new Map();
    for (const item of this.hardscape.propItems || []) {
      this.registerPropVisual(item);
    }
    const gw = this.physics.granular;
    for (const item of this.flora.propItems || []) {
      if (gw && (item.kind === 'moss' || item.id === 'proc_fit_1')) {
        const soilY = gw.sampleSoilY(item.origLocalPos.x, item.origLocalPos.z, item.origLocalPos.y);
        const embed = item.kind === 'moss' ? 0.048 : 0.024;
        const seatedY = soilY - embed;
        item.origLocalPos.y = seatedY;
        item.obj.position.y = seatedY;
      }
      this.registerPropVisual(item);
    }

    this.glassFracture = createGlassShardsSystem(this.scene, this.isMobile);
    this.sound = new SoundFX();
    this._lastPokeSoundMs = 0;
    this._hooks = {};

    this.interaction = new JarInteraction({
      domElement: this.renderer.domElement,
      camera: this.camera,
      scene: this.scene,
      controls: this.controls,
      jarAssembly: this.jarAssembly,
      jar: this.jar,
      physics: this.physics,
      callbacks: {
        onToggleLid: () => this._hooks.onToggleLid?.(),
        onTapGlass: (pt, normal) => {
          this.physics.tapJar(pt, normal);
          this.sound.playGlassTap(0.85);
          this._hooks.onStartle?.(0.85);
        },
        onDropObject: () => {
          this._hooks.onDropObject?.();
        },
        onPoke: (point, pushVel, radius, strength) => {
          const hits = this.physics.pokeAt(point, pushVel, radius, strength);
          if (hits > 0) {
            const now = performance.now();
            if (now - this._lastPokeSoundMs > 120) {
              this._lastPokeSoundMs = now;
              this.sound.playPebbleRattle(0.45);
            }
            this._hooks.onStartle?.(0.75);
          }
        },
        getPlayableTargets: () => {
          const hasTableDebris =
            this.physics.glassState === 'shattered' ||
            (this.physics.granular?.stats?.soilFillFrac ?? 1) < 0.98;
          return [
            ...(this.hardscape.granularMeshes || []),
            ...this.flora.mossChunks.map((m) => m.obj),
            this.hardscape.photoRockGroup,
            this.hardscape.photoWoodGroup,
            this.hardscape.proceduralRocks,
            this.hardscape.proceduralWood,
            this.flora.photoFernGroup,
            this.flora.photoCalatheaGroup,
            ...(this.glassFracture.shardMeshes || []),
            this.jar.corkGroup,
            hasTableDebris ? this.env.tableMesh : null,
          ].filter(Boolean);
        },
      },
    });

    // Mist spray burst particles
    this.mistBurstCount = 120;
    this.mistPos = new Float32Array(this.mistBurstCount * 3);
    this.mistVel = new Float32Array(this.mistBurstCount * 3);
    const mistGeo = new THREE.BufferGeometry();
    mistGeo.setAttribute('position', new THREE.BufferAttribute(this.mistPos, 3));
    this.mistMat = new THREE.PointsMaterial({
      color: 0xe6f8ff,
      map: this.textures.particleSprite,
      size: 0.048,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.mistPoints = new THREE.Points(mistGeo, this.mistMat);
    this.mistPoints.visible = false;
    this.mistPoints.renderOrder = 8;
    this.jarAssembly.add(this.mistPoints);
    this.mistTimer = 0;

    // CC0 Photogrammetry Scans, HDRI & Post-Processing
    this.photorealism = new PhotorealismLoader({
      renderer: this.renderer,
      scene: this.scene,
      env: this.env,
      hardscape: this.hardscape,
      flora: this.flora,
      physics: this.physics,
      onRegisterProp: (spec) => this.registerPropVisual(spec),
      isMobile: this.isMobile,
    });
    this.postEffects = new PostEffects(
      this.renderer,
      this.scene,
      this.camera,
      this.env.sunLight,
      this.isMobile
    );
    if (!this.isMobile) {
      this.postEffects.setDesktopPhotoPipeline(true);
    }
    this.isCapturingPhoto = false;

    this._camAnim = null;
    this._perf = { fps: 60, frames: 0, lastFpsTime: performance.now(), simMs: 0, renderMs: 0 };

    this._onResize = this.resize.bind(this);
    window.addEventListener('resize', this._onResize);
    this._syncLiveProps();
    this.hardscape.syncFromGranular(this.physics.granular, null);
  }

  registerPropVisual(spec) {
    if (!spec || !spec.id || !spec.obj) return;
    this._propVisualMap.set(spec.id, spec.obj);
    this.physics.registerProp(spec);
  }

  getPerfStats() {
    const info = this.renderer.info;
    return {
      fps: Math.round(this._perf.fps),
      simMs: Number(this._perf.simMs.toFixed(2)),
      renderMs: Number(this._perf.renderMs.toFixed(2)),
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      isMobile: this.isMobile,
    };
  }

  setInteractionHooks(hooks) {
    this._hooks = hooks || {};
  }

  async initPhysics() {
    await this.physics.init();
    this._syncLiveProps();
    this.hardscape.syncFromGranular(this.physics.granular, null);
    return this.physics.getDebugInfo();
  }

  async initPhotorealism(onStatus = null) {
    return this.photorealism.init(onStatus);
  }

  async setHdriPreset(presetId) {
    return this.photorealism.loadHdri(presetId);
  }

  setUltraFx(enabled) {
    return this.postEffects.setUltraFx(enabled);
  }

  async captureCinemaPhoto(onProgress = null) {
    if (this.isCapturingPhoto) return null;
    this.isCapturingPhoto = true;
    try {
      this.postEffects.setFocusTarget(this.controls.target);
      return await this.postEffects.captureCinemaPhoto({ samples: 32, onProgress });
    } finally {
      this.isCapturingPhoto = false;
    }
  }

  setInteractMode(mode) {
    this.interaction.setMode(mode);
  }

  tapJarCenter() {
    if (this.physics.glassState === 'shattered') return;
    const worldPt = new THREE.Vector3(1.06, 1.65, 0.25);
    this.jarAssembly.localToWorld(worldPt);
    const normal = new THREE.Vector3(0.96, 0.1, 0.24).normalize();
    this.interaction.spawnRipple(worldPt, normal);
    this.physics.tapJar(worldPt, normal);
    this.sound.playGlassTap(0.85);
    this._hooks.onStartle?.(0.85);
  }

  shakeJar() {
    if (this.physics.glassState === 'shattered') return;
    this.physics.shakeJar();
    this.sound.playPebbleRattle(0.9);
    this._hooks.onStartle?.(1.0);
  }

  flipAndPourJar() {
    if (this.physics.glassState === 'shattered') return;
    if (this.physics._lastSealed) {
      this._hooks.onToggleLid?.();
      this.sound.playCorkPop();
    }
    this.physics.flipAndPourJar();
    this._hooks.onStartle?.(1.0);
  }

  smashJar() {
    if (this.physics.glassState === 'shattered') return;
    const ok = this.physics.smashJar();
    if (ok) {
      this.sound.playGlassShatter();
      this.jar.setGlassState('shattered');
      this.env.motes.visible = false;
      this._hooks.onStartle?.(1.0);
      this._hooks.onForceUnsealed?.();
    }
  }

  rebuildJar() {
    this.physics.rebuildJar();
    this.microfauna.reset?.();
    this._syncLiveProps();
    this.hardscape.syncFromGranular(this.physics.granular, null);
    this.glassFracture.reset();
    this.jar.setGlassState('intact');
    this.env.motes.visible = true;
    this.jarAssembly.position.set(0, 0, 0);
    this.jarAssembly.quaternion.set(0, 0, 0, 1);
  }

  setSoundMuted(muted) {
    this.sound.setMuted(muted);
  }

  _syncLiveProps() {
    for (const p of this.physics.granular.props) {
      const obj = this._propVisualMap.get(p.id);
      if (!obj) continue;
      obj.position.set(p.pos.x, p.pos.y, p.pos.z);
      obj.quaternion.set(p.quat.x, p.quat.y, p.quat.z, p.quat.w);
    }
  }

  dropPebble(kind = 'random') {
    const p = this.physics.dropObject(kind);
    this.hardscape.syncFromGranular(this.physics.granular, null);
    return p;
  }

  resetJarPose() {
    this.rebuildJar();
  }

  setCameraPreset(key) {
    const p = CAMERA_PRESETS[key];
    if (!p) return;
    this._camAnim = {
      startPos: this.camera.position.clone(),
      startTarget: this.controls.target.clone(),
      endPos: new THREE.Vector3(...p.pos),
      endTarget: new THREE.Vector3(...p.target),
      progress: 0,
    };
  }

  setGlassMode(mode) {
    this.jar.setDisplayMode(mode);
  }

  triggerMistSpray() {
    this.physics?.granular?.sprayMoisture?.(0.32);
    this.hardscape?.syncFromGranular?.(this.physics.granular, null);
    this.mistTimer = 1.6;
    this.mistPoints.visible = true;
    const pos = this.mistPos;
    const vel = this.mistVel;
    for (let i = 0; i < this.mistBurstCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 0.42;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = 2.68 - Math.random() * 0.2;
      pos[i * 3 + 2] = Math.sin(a) * r;
      vel[i * 3] = Math.cos(a) * (0.25 + Math.random() * 0.55);
      vel[i * 3 + 1] = -(0.55 + Math.random() * 0.75);
      vel[i * 3 + 2] = Math.sin(a) * (0.25 + Math.random() * 0.55);
    }
    this.mistPoints.geometry.attributes.position.needsUpdate = true;
  }

  triggerMistEffect() {
    this.triggerMistSpray();
  }

  resize() {
    const w = Math.max(1, this.container.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    const aspect = w / h;
    this.camera.aspect = aspect;
    this.camera.fov = aspect < 1.0 ? Math.min(54, 34 * Math.pow(1.0 / Math.max(0.42, aspect), 0.38)) : 34;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.postEffects.resize(w, h);
  }

  render(engine, dtReal, elapsedReal) {
    if (this.isCapturingPhoto) return;
    const simState = engine.state;

    if (this._camAnim) {
      this._camAnim.progress = Math.min(1, this._camAnim.progress + dtReal * 1.8);
      const t = 1 - Math.pow(1 - this._camAnim.progress, 3);
      this.camera.position.lerpVectors(this._camAnim.startPos, this._camAnim.endPos, t);
      this.controls.target.lerpVectors(this._camAnim.startTarget, this._camAnim.endTarget, t);
      if (this._camAnim.progress >= 1) this._camAnim = null;
    }
    this.controls.update();

    const t0 = performance.now();
    const wetness = Math.min(1, Math.max(0.25, simState.soilLayerThetaEff?.[0] ?? simState.soilThetaEff ?? 0.72));
    const physState = this.physics.step(dtReal, simState.sealed, wetness);
    this.jarAssembly.position.set(physState.jarPos.x, physState.jarPos.y, physState.jarPos.z);
    this.jarAssembly.quaternion.set(
      physState.jarQuat.x,
      physState.jarQuat.y,
      physState.jarQuat.z,
      physState.jarQuat.w
    );

    this._syncLiveProps();
    this.hardscape.syncFromGranular(this.physics.granular, simState, physState);
    this.glassFracture.sync(this.physics.glassShards, physState.puddleFrac, physState.puddleCenter);
    this.env.updateContactShadow(physState);

    if (physState.events?.cracked) {
      this.sound.playGlassCrack();
      this.jar.setGlassState('cracked', physState.crackAngle);
    }
    if (physState.events?.shattered) {
      this.sound.playGlassShatter();
      this.jar.setGlassState('shattered');
      this.env.motes.visible = false;
      this._hooks.onForceUnsealed?.();
    }
    if (physState.events?.spilling) {
      const now = performance.now();
      if (now - this._lastPokeSoundMs > 120) {
        this._lastPokeSoundMs = now;
        this.sound.playPebbleRattle(0.55);
      }
    }
    if (physState.pendingStartle > 0.05) {
      engine.ecology.startleSpringtails(physState.pendingStartle);
    }

    this.env.update(simState, dtReal);
    this.hardscape.update(simState);
    this.flora.update(simState, this.env.sunLight.position, elapsedReal, engine.ecology, physState, dtReal);
    this.microfauna.update(engine.ecology, elapsedReal, physState, this.physics.granular, dtReal);
    this.jar.update(simState, dtReal, this.env.sunLight.position, physState);
    this.photorealism.updateWetness(simState);
    this.interaction.update(dtReal);

    if (this.mistTimer > 0) {
      this.mistTimer = Math.max(0, this.mistTimer - dtReal);
      const pos = this.mistPos;
      for (let i = 0; i < this.mistBurstCount; i++) {
        const idx = i * 3;
        pos[idx] += this.mistVel[idx] * dtReal;
        pos[idx + 1] += this.mistVel[idx + 1] * dtReal;
        pos[idx + 2] += this.mistVel[idx + 2] * dtReal;
        this.mistVel[idx] *= 0.96;
        this.mistVel[idx + 2] *= 0.96;
        if (pos[idx + 1] < 0.92) pos[idx + 1] = 0.92;
      }
      this.mistPoints.geometry.attributes.position.needsUpdate = true;
      this.mistMat.opacity = Math.min(0.65, this.mistTimer * 0.55);
      if (this.mistTimer <= 0) this.mistPoints.visible = false;
    }

    this.postEffects.render(this.camera, this.controls);
    const t1 = performance.now();
    this._perf.renderMs = this._perf.renderMs * 0.9 + (t1 - t0) * 0.1;
    this._perf.frames++;
    if (t1 - this._perf.lastFpsTime >= 500) {
      this._perf.fps = (this._perf.frames * 1000) / (t1 - this._perf.lastFpsTime);
      this._perf.frames = 0;
      this._perf.lastFpsTime = t1;
    }
  }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    this.interaction.dispose();
    this.postEffects.dispose();
    this.renderer.renderLists?.dispose?.();
    this.renderer.dispose();
  }
}
