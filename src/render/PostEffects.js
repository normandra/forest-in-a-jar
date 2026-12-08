import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const PhotoFinishShader = {
  uniforms: {
    tDiffuse: { value: null },
    uResolution: { value: new THREE.Vector2(1280, 800) },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    varying vec2 vUv;
    float filmNoise(vec2 p) {
      return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
    }
    void main() {
      vec2 d = vUv - 0.5;
      float r2 = dot(d, d);
      vec2 ca = d * r2 * 0.0018;
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 col = vec3(
        texture2D(tDiffuse, vUv + ca).r,
        tex.g,
        texture2D(tDiffuse, vUv - ca).b
      );
      // Gentle S-curve film contrast + luminance-only prime-lens micro-clarity + warm/cool split
      col = mix(col, smoothstep(0.0, 1.0, col), 0.16);
      vec2 px = 1.0 / max(uResolution, vec2(1.0));
      vec3 wLuma = vec3(0.2126, 0.7152, 0.0722);
      float luma = dot(col, wLuma);
      float lBlur = 0.25 * (
        dot(texture2D(tDiffuse, vUv + vec2(px.x, px.y)).rgb, wLuma) +
        dot(texture2D(tDiffuse, vUv + vec2(-px.x, px.y)).rgb, wLuma) +
        dot(texture2D(tDiffuse, vUv + vec2(px.x, -px.y)).rgb, wLuma) +
        dot(texture2D(tDiffuse, vUv + vec2(-px.x, -px.y)).rgb, wLuma)
      );
      col += vec3(clamp((luma - lBlur) * 0.14, -0.045, 0.045));
      col += vec3(0.008, 0.004, -0.006) * smoothstep(0.45, 0.95, luma);
      // Soft radial optical lens vignette
      float vig = 1.0 - r2 * 0.30;
      col *= clamp(vig, 0.82, 1.0);
      // Subtle fine CMOS micro-grain
      float g = (filmNoise(vUv * 1280.0) - 0.5) * 0.009;
      gl_FragColor = vec4(clamp(col + g, 0.0, 1.0), tex.a);
    }
  `,
};

/**
 * Desktop-grade post-processing & progressive multi-sample photography:
 * 1. Real-time Ultra FX (`EffectComposer` -> `RenderPass` -> `GTAOPass` micro-contact AO
 *    -> `BokehPass` subtle lens DoF -> `OutputPass` AgX tonemapping), with transparent glass
 *    and points masked out of GBuffer/depth passes so glass never blocks interior AO/DoF.
 * 2. 32-sample Progressive `Cinema Photo` Renderer (`captureCinemaPhoto`): jitters thin-lens
 *    camera aperture and area-light sun disk across 32 Vogel-disk samples for optical bokeh
 *    and soft penumbra shadows.
 */
export class PostEffects {
  constructor(renderer, scene, camera, sunLight, isMobile = false) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.sunLight = sunLight;
    this.isMobile = Boolean(isMobile);

    this.ultraFx = false;
    this.photoPipeline = false;
    this.composer = null;
    this.gtaoPass = null;
    this.bokehPass = null;
    this.photoPass = null;
    this._hiddenCache = new Map();
    this._width = Math.max(1, renderer.domElement.clientWidth || window.innerWidth);
    this._height = Math.max(1, renderer.domElement.clientHeight || window.innerHeight);
  }

  _hideTransparentForDepth() {
    this._hiddenCache.clear();
    this.scene.traverse((obj) => {
      if (!obj.visible) return;
      if (obj.isPoints || obj.isLine) {
        this._hiddenCache.set(obj, true);
        obj.visible = false;
      } else if (obj.isMesh && obj.material && obj.material.transparent && obj.material.depthWrite === false) {
        this._hiddenCache.set(obj, true);
        obj.visible = false;
      }
    });
  }

  _restoreTransparentAfterDepth() {
    this._hiddenCache.forEach((_, obj) => {
      obj.visible = true;
    });
    this._hiddenCache.clear();
  }

  _ensureComposer() {
    if (this.composer) return;
    const w = this._width;
    const h = this._height;
    const samples = this.renderer.capabilities.isWebGL2 && !this.isMobile ? 4 : 0;
    const rt = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      samples,
    });
    const composer = new EffectComposer(this.renderer, rt);
    composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.isMobile ? 1.5 : 2));
    composer.setSize(w, h);

    const renderPass = new RenderPass(this.scene, this.camera);
    composer.addPass(renderPass);

    const gtaoPass = new GTAOPass(this.scene, this.camera, w, h);
    gtaoPass.output = GTAOPass.OUTPUT.Default;
    gtaoPass.blendIntensity = 0.72;
    gtaoPass.updateGtaoMaterial({
      radius: 0.28,
      distanceExponent: 1.5,
      thickness: 0.85,
      scale: 1.05,
      samples: 12,
    });
    // Prevent transparent glass shells from occluding interior terrarium AO
    const origOverrideVis = gtaoPass.overrideVisibility.bind(gtaoPass);
    gtaoPass.overrideVisibility = () => {
      origOverrideVis();
      this.scene.traverse((obj) => {
        if (obj.isMesh && obj.material && obj.material.transparent && obj.material.depthWrite === false) {
          obj.visible = false;
        }
      });
    };
    composer.addPass(gtaoPass);

    const bokehPass = new BokehPass(this.scene, this.camera, {
      focus: 5.5,
      aperture: 0.00016,
      maxblur: 0.0034,
    });
    const origBokehRender = bokehPass.render.bind(bokehPass);
    bokehPass.render = (renderer, writeBuffer, readBuffer, deltaTime, maskActive) => {
      this._hideTransparentForDepth();
      try {
        origBokehRender(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
      } finally {
        this._restoreTransparentAfterDepth();
      }
    };
    bokehPass.enabled = false;
    composer.addPass(bokehPass);

    const outputPass = new OutputPass();
    composer.addPass(outputPass);

    const photoPass = new ShaderPass(PhotoFinishShader);
    photoPass.uniforms.uResolution.value.set(w, h);
    composer.addPass(photoPass);

    this.composer = composer;
    this.gtaoPass = gtaoPass;
    this.bokehPass = bokehPass;
    this.photoPass = photoPass;
  }

  setDesktopPhotoPipeline(enabled) {
    const next = Boolean(enabled);
    if (next) {
      try {
        this._ensureComposer();
        this.photoPipeline = true;
        if (this.gtaoPass) this.gtaoPass.enabled = true;
        if (this.bokehPass) this.bokehPass.enabled = Boolean(this.ultraFx);
        if (this.photoPass) this.photoPass.enabled = true;
      } catch (_err) {
        this.photoPipeline = false;
      }
    } else {
      this.photoPipeline = false;
    }
    return this.photoPipeline;
  }

  setUltraFx(enabled) {
    const next = Boolean(enabled);
    if (next) {
      try {
        this._ensureComposer();
        this.ultraFx = true;
        if (this.gtaoPass) this.gtaoPass.enabled = true;
        if (this.bokehPass) this.bokehPass.enabled = true;
        if (this.photoPass) this.photoPass.enabled = true;
      } catch (_err) {
        this.ultraFx = false;
      }
    } else {
      this.ultraFx = false;
      if (this.bokehPass) this.bokehPass.enabled = false;
    }
    return this.ultraFx;
  }

  resize(width, height) {
    this._width = Math.max(1, width);
    this._height = Math.max(1, height);
    if (this.photoPass?.uniforms?.uResolution) {
      this.photoPass.uniforms.uResolution.value.set(this._width, this._height);
    }
    if (this.composer) {
      this.composer.setSize(this._width, this._height);
    }
  }

  render(camera, controls) {
    if ((this.photoPipeline || this.ultraFx) && this.composer) {
      try {
        if (this.bokehPass && this.bokehPass.enabled && controls) {
          const dist = Math.max(0.8, camera.position.distanceTo(controls.target));
          this.bokehPass.uniforms['focus'].value = dist;
        }
        this.composer.render();
        return;
      } catch (_err) {
        this.photoPipeline = false;
        this.ultraFx = false;
      }
    }
    this.renderer.render(this.scene, camera);
  }

  /**
   * Accumulates multi-sample thin-lens DoF + soft area-light shadow photography.
   */
  async captureCinemaPhoto({ samples = 32, onProgress = null } = {}) {
    const glCanvas = this.renderer.domElement;
    const srcW = Math.max(1, glCanvas.width);
    const srcH = Math.max(1, glCanvas.height);
    const scale = Math.min(1, 1440 / Math.max(srcW, srcH));
    const w = Math.max(2, Math.round(srcW * scale));
    const h = Math.max(2, Math.round(srcH * scale));

    const scratch = document.createElement('canvas');
    scratch.width = w;
    scratch.height = h;
    const sCtx = scratch.getContext('2d', { willReadFrequently: true });

    const outCanvas = document.createElement('canvas');
    outCanvas.width = w;
    outCanvas.height = h;
    const oCtx = outCanvas.getContext('2d');
    const outImg = oCtx.createImageData(w, h);
    const accum = new Float32Array(w * h * 3);

    const savedCamPos = this.camera.position.clone();
    const savedCamQuat = this.camera.quaternion.clone();
    const savedTarget = this.camera.position.clone();
    const target = this.sunLight ? new THREE.Vector3(0, 1.2, 0) : new THREE.Vector3(0, 1.2, 0);
    // Preserve exact orbit focus target if passed via SceneManager controls
    const savedSunPos = this.sunLight ? this.sunLight.position.clone() : null;

    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(savedCamQuat);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(savedCamQuat);
    const focalTarget = this._lastFocusTarget ? this._lastFocusTarget.clone() : target;
    const focusDist = Math.max(1.0, savedCamPos.distanceTo(focalTarget));
    const apertureR = 0.068 * Math.min(1.25, focusDist / 5.4);
    const lightJitterR = 0.72;
    const fullW = glCanvas.clientWidth || w;
    const fullH = glCanvas.clientHeight || h;
    const srgbToLin = new Float32Array(256);
    for (let i = 0; i < 256; i++) srgbToLin[i] = Math.pow(i / 255, 2.2);

    const flushPreview = (count, emitDataUrl) => {
      const inv = 1 / count;
      const d = outImg.data;
      const len = w * h;
      for (let p = 0; p < len; p++) {
        const i3 = p * 3;
        const i4 = p * 4;
        d[i4] = Math.min(255, Math.round(Math.pow(Math.max(0, accum[i3] * inv), 1 / 2.2) * 255));
        d[i4 + 1] = Math.min(255, Math.round(Math.pow(Math.max(0, accum[i3 + 1] * inv), 1 / 2.2) * 255));
        d[i4 + 2] = Math.min(255, Math.round(Math.pow(Math.max(0, accum[i3 + 2] * inv), 1 / 2.2) * 255));
        d[i4 + 3] = 255;
      }
      oCtx.putImageData(outImg, 0, 0);
      const url = emitDataUrl ? outCanvas.toDataURL('image/png') : null;
      onProgress?.(count, samples, url);
    };

    try {
      for (let k = 0; k < samples; k++) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const theta = k * 2.399963229728653; // Golden angle Vogel disk
        const rad = Math.sqrt((k + 0.5) / samples);
        const ox = Math.cos(theta) * rad;
        const oy = Math.sin(theta) * rad;

        const jx = (((k * 0.7548776662) % 1) - 0.5) * 0.9;
        const jy = (((k * 0.5698402909) % 1) - 0.5) * 0.9;
        this.camera.setViewOffset(fullW, fullH, jx, jy, fullW, fullH);

        this.camera.position
          .copy(savedCamPos)
          .addScaledVector(right, ox * apertureR)
          .addScaledVector(up, oy * apertureR);
        this.camera.lookAt(focalTarget);
        this.camera.updateMatrixWorld();

        if (this.sunLight && savedSunPos) {
          this.sunLight.position.set(
            savedSunPos.x + ox * lightJitterR,
            savedSunPos.y + oy * lightJitterR * 0.45,
            savedSunPos.z - ox * lightJitterR * 0.55
          );
        }

        // Render and read synchronously before WebGL swaps/clears the drawing buffer
        this.render(this.camera, { target: focalTarget });
        sCtx.drawImage(glCanvas, 0, 0, w, h);
        const px = sCtx.getImageData(0, 0, w, h).data;
        for (let p = 0; p < w * h; p++) {
          const i3 = p * 3;
          const i4 = p * 4;
          accum[i3] += srgbToLin[px[i4]];
          accum[i3 + 1] += srgbToLin[px[i4 + 1]];
          accum[i3 + 2] += srgbToLin[px[i4 + 2]];
        }

        const stepNum = k + 1;
        if (stepNum % 8 === 0 || stepNum === samples) {
          flushPreview(stepNum, true);
        } else if (stepNum % 2 === 0) {
          onProgress?.(stepNum, samples, null);
        }
      }
    } finally {
      this.camera.clearViewOffset();
      this.camera.updateProjectionMatrix();
      this.camera.position.copy(savedCamPos);
      this.camera.quaternion.copy(savedCamQuat);
      this.camera.updateMatrixWorld();
      if (this.sunLight && savedSunPos) {
        this.sunLight.position.copy(savedSunPos);
      }
      void savedTarget;
    }

    const finalUrl = outCanvas.toDataURL('image/png');
    return { dataUrl: finalUrl, width: w, height: h, samples };
  }

  setFocusTarget(vec3) {
    if (!vec3) return;
    if (!this._lastFocusTarget) this._lastFocusTarget = new THREE.Vector3();
    this._lastFocusTarget.copy(vec3);
  }

  dispose() {
    this.gtaoPass?.dispose?.();
    this.bokehPass?.dispose?.();
    if (this.composer) {
      this.composer.renderTarget1?.dispose?.();
      this.composer.renderTarget2?.dispose?.();
      this.composer.dispose();
      this.composer = null;
    }
  }
}
