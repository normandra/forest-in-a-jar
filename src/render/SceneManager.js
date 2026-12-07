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

export const CAMERA_PRESETS = {
  hero: {
    label: 'Hero Jar',
    pos: [0.35, 1.98, 5.55],
    target: [0, 1.38, 0],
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
    pos: [0.58, 1.26, 1.42],
    target: [0.05, 0.88, 0.12],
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

    // 1. Direct Hardware-MSAA WebGL2 Renderer (no EffectComposer/HalfFloat/Bloom NaN propagation)
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: this.isMobile ? 'default' : 'high-performance',
    });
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

    // 2. Scene & Camera (responsive portrait FOV so full jar fits vertical mobile viewports)
    this.scene = new THREE.Scene();
    const aspect = width / height;
    const fov = aspect < 1.0 ? Math.min(58, 40 * Math.pow(1.0 / Math.max(0.42, aspect), 0.38)) : 40;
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

    // 3. Build Movable Jar Assembly + World Environment
    this.textures = createProceduralTextures();
    this.env = buildIndoorEnvironment(this.renderer, this.scene, this.textures, { isMobile: this.isMobile });

    this.jarAssembly = new THREE.Group();
    this.scene.add(this.jarAssembly);

    this.hardscape = buildTerrainAndHardscape(this.jarAssembly, this.textures);
    this.flora = buildFlora(this.jarAssembly, this.textures, this.hardscape);
    this.microfauna = buildMicrofauna(this.jarAssembly, this.flora.mossSurfaceY);
    this.jar = buildJarAndCondensation(this.jarAssembly, this.textures, {
      isMobile: this.isMobile,
      corkParent: this.scene,
    });

    // Reparent interior mist motes & spray particles so they move/tilt with the jar
    this.jarAssembly.add(this.env.motes);

    // Transparent layer renderOrder: jar glass -> inner mist -> droplets -> exterior sunbeam -> mist burst
    this.env.beamMesh.renderOrder = 6;
    this.env.motes.renderOrder = 7;

    // 4. Instanced Dynamic Loose Interior Pebbles / Acorns / Bark Chips
    this.maxPebbles = this.isMobile ? 40 : 64;
    const pebbleGeo = new THREE.IcosahedronGeometry(1, 1);
    const pebbleMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.04,
    });
    this.pebbleMesh = new THREE.InstancedMesh(pebbleGeo, pebbleMat, this.maxPebbles);
    this.pebbleMesh.castShadow = true;
    this.pebbleMesh.receiveShadow = true;
    this.jarAssembly.add(this.pebbleMesh);
    this._pDummy = new THREE.Object3D();
    this._pColor = new THREE.Color();

    // 5. Dual-World Rapier3D Physics & Pointer Interaction
    this.physics = new JarPhysics({
      terrainGeo: this.hardscape.floorMesh.geometry,
      boulderColliders: this.hardscape.boulderColliders,
      woodColliders: this.hardscape.woodColliders,
      isMobile: this.isMobile,
    });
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
          this._hooks.onStartle?.(0.85);
        },
        onDropObject: () => {
          this._hooks.onDropObject?.();
        },
      },
    });

    // 6. Mist Spray Burst Particle System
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

    // 7. CC0 Photogrammetry Scans, HDRI & Desktop Post-Processing
    this.photorealism = new PhotorealismLoader({
      renderer: this.renderer,
      scene: this.scene,
      jarAssembly: this.jarAssembly,
      env: this.env,
      hardscape: this.hardscape,
      flora: this.flora,
      isMobile: this.isMobile,
    });
    this.postEffects = new PostEffects(
      this.renderer,
      this.scene,
      this.camera,
      this.env.sunLight,
      this.isMobile
    );
    this.isCapturingPhoto = false;

    this._camAnim = null;
    this._perf = {
      frames: 0,
      lastFpsTime: performance.now(),
      fps: 60,
      simMs: 0,
      renderMs: 0,
    };
    this._onResize = this.resize.bind(this);
    window.addEventListener('resize', this._onResize);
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
    this._syncPebbleInstances();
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
    const worldPt = new THREE.Vector3(1.06, 1.65, 0.25);
    this.jarAssembly.localToWorld(worldPt);
    const normal = new THREE.Vector3(0.96, 0.1, 0.24).normalize();
    this.interaction.spawnRipple(worldPt, normal);
    this.physics.tapJar(worldPt, normal);
    this._hooks.onStartle?.(0.85);
  }

  shakeJar() {
    this.physics.shakeJar();
    this._hooks.onStartle?.(1.0);
  }

  dropPebble(kind = 'random') {
    const p = this.physics.dropObject(kind);
    this._syncPebbleInstances();
    return p;
  }

  resetJarPose() {
    this.physics.resetJarPose();
    this.jarAssembly.position.set(0, 0, 0);
    this.jarAssembly.quaternion.set(0, 0, 0, 1);
  }

  _syncPebbleInstances() {
    const pebbles = this.physics.pebbles;
    const count = Math.min(this.maxPebbles, pebbles.length);
    this.pebbleMesh.count = count;
    const d = this._pDummy;
    const c = this._pColor;
    for (let i = 0; i < count; i++) {
      const p = pebbles[i];
      d.position.set(p.pos.x, p.pos.y, p.pos.z);
      d.quaternion.set(p.quat.x, p.quat.y, p.quat.z, p.quat.w);
      if (p.kind === 'bark') {
        d.scale.set(p.radius * 1.15, p.radius * 0.48, p.radius * 0.85);
        c.setHSL(0.068 + p.hueShift * 0.025, 0.36, 0.20 + p.hueShift * 0.08);
      } else if (p.kind === 'acorn') {
        d.scale.set(p.radius * 0.72, p.radius * 1.12, p.radius * 0.72);
        c.setHSL(0.085 + p.hueShift * 0.02, 0.48, 0.24 + p.hueShift * 0.10);
      } else {
        d.scale.set(p.radius * 1.04, p.radius * 0.76, p.radius * 0.94);
        c.setHSL(0.08 + p.hueShift * 0.04, 0.14 + p.hueShift * 0.10, 0.34 + p.hueShift * 0.16);
      }
      d.updateMatrix();
      this.pebbleMesh.setMatrixAt(i, d.matrix);
      this.pebbleMesh.setColorAt(i, c);
    }
    this.pebbleMesh.instanceMatrix.needsUpdate = true;
    if (this.pebbleMesh.instanceColor) this.pebbleMesh.instanceColor.needsUpdate = true;
  }

  setCameraPreset(presetId) {
    const p = CAMERA_PRESETS[presetId];
    if (!p) return;
    this._camAnim = {
      startPos: this.camera.position.clone(),
      endPos: new THREE.Vector3(...p.pos),
      startTarget: this.controls.target.clone(),
      endTarget: new THREE.Vector3(...p.target),
      progress: 0,
    };
  }

  triggerMistEffect() {
    this.mistTimer = 1.6;
    this.mistPoints.visible = true;
    const pos = this.mistPos;
    const vel = this.mistVel;
    for (let i = 0; i < this.mistBurstCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 0.25;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = 2.68 - Math.random() * 0.2;
      pos[i * 3 + 2] = Math.sin(a) * r;
      vel[i * 3] = Math.cos(a) * (0.25 + Math.random() * 0.55);
      vel[i * 3 + 1] = -(0.55 + Math.random() * 0.75);
      vel[i * 3 + 2] = Math.sin(a) * (0.25 + Math.random() * 0.55);
    }
    this.mistPoints.geometry.attributes.position.needsUpdate = true;
  }

  resize() {
    const w = Math.max(1, this.container.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    const aspect = w / h;
    this.camera.aspect = aspect;
    this.camera.fov = aspect < 1.0 ? Math.min(58, 40 * Math.pow(1.0 / Math.max(0.42, aspect), 0.38)) : 40;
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
    const physState = this.physics.step(dtReal, simState.sealed);
    this.jarAssembly.position.set(physState.jarPos.x, physState.jarPos.y, physState.jarPos.z);
    this.jarAssembly.quaternion.set(
      physState.jarQuat.x,
      physState.jarQuat.y,
      physState.jarQuat.z,
      physState.jarQuat.w
    );
    this._syncPebbleInstances();
    if (physState.pendingStartle > 0.05) {
      engine.ecology.startleSpringtails(physState.pendingStartle);
    }

    this.env.update(simState, dtReal);
    this.hardscape.update(simState);
    this.flora.update(simState, this.env.sunLight.position, elapsedReal, engine.ecology, physState, dtReal);
    this.microfauna.update(engine.ecology, elapsedReal);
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
    this.renderer.dispose();
  }
}
