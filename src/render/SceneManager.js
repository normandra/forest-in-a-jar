import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { createProceduralTextures } from './textures.js';
import { buildIndoorEnvironment } from './environment.js';
import { buildTerrainAndHardscape } from './terrainAndHardscape.js';
import { buildFlora } from './flora.js';
import { buildMicrofauna } from './microfauna.js';
import { buildJarAndCondensation } from './jarAndCondensation.js';

export const CAMERA_PRESETS = {
  hero: {
    label: 'Hero Jar',
    pos: [0.25, 2.05, 4.35],
    target: [0, 1.32, 0],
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
};

export class SceneManager {
  constructor(container, onContextLost = null) {
    this.container = container;
    this.onContextLost = onContextLost;

    const ua = navigator.userAgent || '';
    this.isMobile =
      /Mobi|Android|iPhone|iPad|iPod/i.test(ua) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isSafari = /Safari/i.test(ua) && !/Chrome|Chromium|Edg/i.test(ua);

    const width = Math.max(1, container.clientWidth || window.innerWidth);
    const height = Math.max(1, container.clientHeight || window.innerHeight);

    // 1. WebGL2 Renderer (conservative mobile DPR & transmission resolution so mobile VRAM never overflows)
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: this.isMobile ? 'default' : 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.isMobile ? 1.5 : 2));
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.transmissionResolutionScale = this.isMobile ? 0.5 : 1.0;
    container.appendChild(this.renderer.domElement);

    this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      if (this.onContextLost) this.onContextLost('WebGL graphics context lost. Reload or reduce browser tabs.');
    }, false);
    this.renderer.domElement.addEventListener('webglcontextrestored', () => {
      if (this.onContextLost) this.onContextLost(null);
    }, false);

    // 2. Scene & Camera (responsive portrait FOV so full jar fits vertical phone viewports)
    this.scene = new THREE.Scene();
    const aspect = width / height;
    const fov = aspect < 0.85 ? Math.min(58, 40 * Math.pow(0.85 / Math.max(0.35, aspect), 0.45)) : 40;
    this.camera = new THREE.PerspectiveCamera(fov, aspect, 0.05, 60);
    this.camera.position.set(...CAMERA_PRESETS.hero.pos);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.target.set(...CAMERA_PRESETS.hero.target);
    this.controls.minDistance = 1.15;
    this.controls.maxDistance = 8.5;
    this.controls.maxPolarAngle = Math.PI * 0.495; // stay above walnut tabletop
    this.controls.minPolarAngle = 0.15;

    // 3. Build Subsystems
    this.textures = createProceduralTextures();
    this.env = buildIndoorEnvironment(this.renderer, this.scene, this.textures, { isMobile: this.isMobile });
    this.hardscape = buildTerrainAndHardscape(this.scene, this.textures);
    this.flora = buildFlora(this.scene, this.textures, this.hardscape);
    this.microfauna = buildMicrofauna(this.scene, this.flora.mossSurfaceY);
    this.jar = buildJarAndCondensation(this.scene, this.textures, { isMobile: this.isMobile });

    // Ensure sunbeam & mist motes render smoothly
    this.env.beamMesh.renderOrder = 3;
    this.env.motes.renderOrder = 4;

    // 4. Mist Spray Burst Particle System
    this.mistBurstCount = 120;
    this.mistPos = new Float32Array(this.mistBurstCount * 3);
    this.mistVel = new Float32Array(this.mistBurstCount * 3);
    const mistGeo = new THREE.BufferGeometry();
    mistGeo.setAttribute('position', new THREE.BufferAttribute(this.mistPos, 3));
    this.mistMat = new THREE.PointsMaterial({
      color: 0xe6f8ff,
      size: 0.035,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.mistPoints = new THREE.Points(mistGeo, this.mistMat);
    this.mistPoints.visible = false;
    this.mistPoints.renderOrder = 5;
    this.scene.add(this.mistPoints);
    this.mistTimer = 0;

    // 5. Post-Processing Pipeline
    // Bypass EffectComposer on mobile and when float color buffer extensions are absent,
    // avoiding multisampled HalfFloat framebuffer completeness failures on iOS/Android WebGL2.
    this.composer = null;
    this.bloomPass = null;
    const gl = this.renderer.getContext();
    const supportsFloatColor =
      Boolean(gl.getExtension('EXT_color_buffer_half_float')) ||
      Boolean(gl.getExtension('EXT_color_buffer_float'));

    if (!this.isMobile && supportsFloatColor) {
      const rt = new THREE.WebGLRenderTarget(width, height, {
        type: THREE.HalfFloatType,
        samples: isSafari ? 0 : 4,
      });
      this.composer = new EffectComposer(this.renderer, rt);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloomPass = new UnrealBloomPass(
        new THREE.Vector2(width, height),
        0.16, // subtle specular droplet & sun-rim bloom
        0.38,
        0.92
      );
      this.composer.addPass(this.bloomPass);
      this.composer.addPass(new OutputPass());
    }

    // Camera transition state
    this._camAnim = null;

    this._onResize = this.resize.bind(this);
    window.addEventListener('resize', this._onResize);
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
    this.camera.fov = aspect < 0.85 ? Math.min(58, 40 * Math.pow(0.85 / Math.max(0.35, aspect), 0.45)) : 40;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    if (this.composer) {
      this.composer.setSize(w, h);
    }
    if (this.bloomPass) {
      this.bloomPass.setSize(w, h);
    }
  }

  render(engine, dtReal, elapsedReal) {
    const simState = engine.state;

    // Smooth camera preset animation
    if (this._camAnim) {
      this._camAnim.progress = Math.min(1, this._camAnim.progress + dtReal * 1.8);
      const t = 1 - Math.pow(1 - this._camAnim.progress, 3);
      this.camera.position.lerpVectors(this._camAnim.startPos, this._camAnim.endPos, t);
      this.controls.target.lerpVectors(this._camAnim.startTarget, this._camAnim.endTarget, t);
      if (this._camAnim.progress >= 1) this._camAnim = null;
    }
    this.controls.update();

    // Update scene subsystems
    this.env.update(simState, dtReal);
    this.hardscape.update(simState);
    this.flora.update(simState, this.env.sunLight.position, elapsedReal);
    this.microfauna.update(engine.ecology, elapsedReal);
    this.jar.update(simState, dtReal);

    // Mist spray animation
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

    if (this.composer) {
      try {
        this.composer.render();
      } catch (_err) {
        this.composer = null;
        this.bloomPass = null;
        this.renderer.render(this.scene, this.camera);
      }
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    this.renderer.dispose();
  }
}
