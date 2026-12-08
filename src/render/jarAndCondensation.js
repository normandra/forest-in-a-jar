import * as THREE from 'three';

/**
 * Computes exact outer glass wall radius at height y along the lathed bell-jar curve.
 * Used to position real 3D condensation droplets flush on the inner wall.
 */
const SHOULDER_PROFILE = new THREE.SplineCurve([
  new THREE.Vector2(1.12, 2.20),
  new THREE.Vector2(1.105, 2.34),
  new THREE.Vector2(1.03, 2.46),
  new THREE.Vector2(0.86, 2.58),
  new THREE.Vector2(0.71, 2.67),
  new THREE.Vector2(0.68, 2.74),
]).getPoints(24);

function jarRadiusAtY(y) {
  if (y < 0.12) {
    const t = Math.max(0, (y - 0.02) / 0.10);
    return 1.07 + t * 0.05;
  }
  if (y <= 2.20) return 1.12;
  for (let i = 1; i < SHOULDER_PROFILE.length; i++) {
    const prev = SHOULDER_PROFILE[i - 1];
    const curr = SHOULDER_PROFILE[i];
    if (y <= curr.y) {
      const t = (y - prev.y) / Math.max(1e-5, curr.y - prev.y);
      return prev.x + t * (curr.x - prev.x);
    }
  }
  return 0.68;
}

/**
 * Real-time 2D condensation physics simulator driving:
 * 1. Real 3D GPU-instanced hemispherical water droplets (InstancedMesh) on the inner jar wall
 * 2. A gentle alpha-only inner condensation mist veil wiped clear in vertical streaks by sliding drops
 */
class CondensationSimulator {
  constructor(isMobile = false) {
    this.isMobile = isMobile;
    this.maxDrops = isMobile ? 360 : 960;
    this.fogW = 192;
    this.fogH = 96;
    this.fog = new Float32Array(this.fogW * this.fogH);

    // Alpha-only mist veil canvas texture (white RGB + alpha fog intensity)
    this.mistCanvas = document.createElement('canvas');
    this.mistCanvas.width = this.fogW;
    this.mistCanvas.height = this.fogH;
    this.mistCtx = this.mistCanvas.getContext('2d');
    this.mistImg = this.mistCtx.createImageData(this.fogW, this.fogH);

    this.mistTexture = new THREE.CanvasTexture(this.mistCanvas);
    this.mistTexture.wrapS = THREE.RepeatWrapping;
    this.mistTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.mistTexture.colorSpace = THREE.SRGBColorSpace;

    // Seed initial droplets: lower sweat-band micro-beads, curved shoulder beads & upper clustered patches
    this.droplets = [];
    const initCount = Math.round(this.maxDrops * 0.68);
    const patchCenters = [0.12, 0.56, 0.86];
    for (let i = 0; i < initCount; i++) {
      const bandSlot = i % 9;
      let u = Math.random();
      if (bandSlot < 4) {
        this.droplets.push({
          u,
          y: 0.80 + Math.random() * 0.65,
          r: 0.0024 + Math.random() * 0.0072,
          vy: 0,
        });
      } else if (bandSlot === 4) {
        this.droplets.push({
          u,
          y: 2.18 + Math.random() * 0.34,
          r: 0.0020 + Math.random() * 0.0052,
          vy: 0,
        });
      } else {
        if (Math.random() < 0.68) {
          const c = patchCenters[i % patchCenters.length];
          u = (c + (Math.random() + Math.random() - 1.0) * 0.11 + 1.0) % 1.0;
        }
        this.droplets.push({
          u,
          y: 0.84 + Math.random() * 1.62,
          r: 0.0026 + Math.random() * 0.0092,
          vy: 0,
        });
      }
    }

    this._renderAccum = 0;
    // O(N) spatial hash grid buckets for droplet coalescence (16 azimuth x 10 height)
    this._gridU = 16;
    this._gridY = 10;
    this._buckets = Array.from({ length: this._gridU * this._gridY }, () => []);

    this.patchMask = new Float32Array(this.fogW * this.fogH);
    for (let j = 0; j < this.fogH; j++) {
      const v = j / (this.fogH - 1);
      const collarFade = Math.min(1, Math.max(0, (1.0 - v) / 0.06));
      const band = Math.max(
        Math.sin(v * Math.PI) * 0.88,
        Math.exp(-Math.pow((v - 0.90) / 0.075, 2.0)) * 0.62 * collarFade
      );
      for (let i = 0; i < this.fogW; i++) {
        const a = (i / this.fogW) * Math.PI * 2;
        const m =
          0.55 +
          0.24 * Math.sin(a * 3.0 + v * 4.2 + 0.7) +
          0.14 * Math.cos(a * 7.0 - v * 6.5 + 1.9) +
          0.09 * Math.sin(a * 11.0 + v * 9.0);
        const mask = Math.min(1.15, Math.max(0.25, m));
        this.patchMask[j * this.fogW + i] = mask;
        const frontCool = Math.max(0, Math.cos(a - 1.1));
        this.fog[j * this.fogW + i] = Math.min(0.86, 0.72 * band * mask * (0.86 - frontCool * 0.42));
      }
    }
    const streakUs = [0.12, 0.44, 0.61, 0.78, 0.89];
    for (const su of streakUs) {
      const ci = Math.floor(su * this.fogW) % this.fogW;
      const jStart = Math.floor(0.18 * this.fogH);
      const jEnd = Math.floor(0.88 * this.fogH);
      for (let j = jStart; j <= jEnd; j++) {
        this.fog[j * this.fogW + ci] *= 0.08;
        this.fog[j * this.fogW + ((ci + 1) % this.fogW)] *= 0.35;
      }
    }
    this.paintMistTexture();
  }

  step(simState, dtReal, physState = null) {
    const condNorm = Math.min(1.0, simState.condensateG / 2.2);
    const sunDirBias = simState.sunAzimuthRad;
    const sunClearing = Math.max(0, (simState.glassSunTempC - simState.dewPointC) * 0.35);
    const dt = Math.min(0.05, dtReal);
    const shakeMag = physState ? Math.min(1.5, Math.max(0, physState.shakeMag || 0)) : 0;
    const slideThresh = Math.max(0.0085, 0.0145 - shakeMag * 0.0055);

    // 1. Update directional micro-fog grid
    const fw = this.fogW;
    const fh = this.fogH;
    for (let j = 0; j < fh; j++) {
      const v = j / (fh - 1); // 0 top .. 1 bottom of upper wall
      const collarFade = Math.min(1, Math.max(0, (1.0 - v) / 0.06));
      const band = Math.max(
        Math.sin(v * Math.PI) * 0.88,
        Math.exp(-Math.pow((v - 0.90) / 0.075, 2.0)) * 0.62 * collarFade
      );
      for (let i = 0; i < fw; i++) {
        const u = i / fw;
        const ang = u * Math.PI * 2;
        const sunFacing = Math.max(0, Math.cos(ang - sunDirBias - 0.5));
        const idx = j * fw + i;
        const targetFog = Math.max(
          0,
          Math.min(0.92, condNorm * band * this.patchMask[idx] * (0.90 - sunFacing * (0.38 + sunClearing)))
        );
        this.fog[idx] += (targetFog - this.fog[idx]) * dt * 1.4;
      }
    }

    // 2. Nucleate, grow, coalesce, and gravity-slide droplets
    const growthRate = (0.0012 + condNorm * 0.0042) * dt;
    if (condNorm > 0.12 && this.droplets.length < this.maxDrops && Math.random() < condNorm * 0.7) {
      this.droplets.push({
        u: Math.random(),
        y: 0.84 + Math.random() * 1.64,
        r: 0.005 + Math.random() * 0.005,
        vy: 0,
      });
    }

    for (let i = this.droplets.length - 1; i >= 0; i--) {
      const d = this.droplets[i];
      const fi = Math.max(0, Math.min(fw - 1, Math.floor(d.u * fw)));
      const vNorm = Math.max(0, Math.min(1, 1 - (d.y - 0.78) / 1.68));
      const fj = Math.max(0, Math.min(fh - 1, Math.floor(vNorm * fh)));
      const localFog = this.fog[fj * fw + fi];

      if (localFog > 0.14) {
        d.r += growthRate * localFog;
      } else {
        d.r -= dt * 0.0011;
      }

      // Gravity + physical shake threshold -> slide downward wiping clear streak through mist veil
      if (d.r > slideThresh) {
        d.vy = Math.min(0.55, d.vy + (Math.max(0.002, d.r - 0.016) * 3.8 + shakeMag * 0.65) * dt);
        d.y -= d.vy * dt;
        d.u = (d.u + (Math.random() - 0.5) * 0.003 * dt * (20 + shakeMag * 18) + 1) % 1;

        const wi = Math.max(0, Math.min(fw - 1, Math.floor(d.u * fw)));
        const wj = Math.max(0, Math.min(fh - 1, Math.floor((1 - (d.y - 0.78) / 1.68) * fh)));
        if (wj >= 0 && wj < fh) {
          this.fog[wj * fw + wi] *= 0.04;
          if (wj > 0) this.fog[(wj - 1) * fw + wi] *= 0.22;
        }
      } else {
        d.vy = 0;
      }

      if (d.r < 0.0038 || d.y < 0.77) {
        this.droplets.splice(i, 1);
      }
    }

    // 3. O(N) Spatial Hash Grid Coalescence pass conserving area (r_new = hypot(r1, r2))
    const gu = this._gridU;
    const gy = this._gridY;
    const buckets = this._buckets;
    for (let b = 0; b < buckets.length; b++) buckets[b].length = 0;

    for (let i = 0; i < this.droplets.length; i++) {
      const d = this.droplets[i];
      const bi = Math.max(0, Math.min(gu - 1, Math.floor(d.u * gu)));
      const bj = Math.max(0, Math.min(gy - 1, Math.floor(((d.y - 0.76) / 1.76) * gy)));
      buckets[bj * gu + bi].push(i);
    }

    for (let i = 0; i < this.droplets.length; i++) {
      const a = this.droplets[i];
      if (!a || a.r <= 0) continue;
      const bi = Math.max(0, Math.min(gu - 1, Math.floor(a.u * gu)));
      const bj = Math.max(0, Math.min(gy - 1, Math.floor(((a.y - 0.76) / 1.76) * gy)));

      for (let dj = -1; dj <= 1; dj++) {
        const nj = bj + dj;
        if (nj < 0 || nj >= gy) continue;
        for (let di = -1; di <= 1; di++) {
          const ni = (bi + di + gu) % gu;
          const cell = buckets[nj * gu + ni];
          for (let c = 0; c < cell.length; c++) {
            const j = cell[c];
            if (j <= i) continue;
            const b = this.droplets[j];
            if (!b || b.r <= 0) continue;
            let du = Math.abs(a.u - b.u);
            if (du > 0.5) du = 1 - du;
            const dx = du * 6.8;
            const dy = a.y - b.y;
            const sumR = (a.r + b.r) * 1.15;
            if (dx * dx + dy * dy < sumR * sumR) {
              a.r = Math.min(0.0175, Math.hypot(a.r, b.r));
              a.vy = Math.max(a.vy, b.vy);
              b.r = 0; // mark dead for single linear compaction
            }
          }
        }
      }
    }

    let writeIdx = 0;
    for (let i = 0; i < this.droplets.length; i++) {
      if (this.droplets[i].r > 0) {
        this.droplets[writeIdx++] = this.droplets[i];
      }
    }
    this.droplets.length = writeIdx;

    this._renderAccum += dt;
    if (this._renderAccum >= (this.isMobile ? 0.1 : 0.06)) {
      this._renderAccum = 0;
      this.paintMistTexture();
    }
  }

  paintMistTexture() {
    const data = this.mistImg.data;
    for (let i = 0; i < this.fog.length; i++) {
      const f = Math.min(1, Math.max(0, this.fog[i]));
      const p = i * 4;
      data[p] = 228;
      data[p + 1] = 242;
      data[p + 2] = 238;
      // Subtle cool-wall micro-fog patches with clear sunlit front window and gravity drip streaks
      data[p + 3] = Math.round(Math.pow(f, 1.15) * 58);
    }
    this.mistCtx.putImageData(this.mistImg, 0, 0);
    this.mistTexture.needsUpdate = true;
  }
}

export function buildJarAndCondensation(scene, textures, opts = {}) {
  const isMobile = Boolean(opts.isMobile);
  const group = new THREE.Group();
  scene.add(group);

  const condensationSim = new CondensationSimulator(isMobile);

  // 1. Smooth Spline-Subdivided Borosilicate Bell Jar Wall (zero polygonal shoulder crease)
  const shoulderCurve = new THREE.SplineCurve([
    new THREE.Vector2(1.12, 2.20),
    new THREE.Vector2(1.105, 2.34),
    new THREE.Vector2(1.03, 2.46),
    new THREE.Vector2(0.86, 2.58),
    new THREE.Vector2(0.71, 2.67),
    new THREE.Vector2(0.68, 2.74),
  ]);
  const shoulderPts = shoulderCurve.getPoints(16);
  const profile = [
    new THREE.Vector2(1.06, 0.018),
    new THREE.Vector2(1.11, 0.04),
    new THREE.Vector2(1.12, 0.12),
    ...shoulderPts,
    new THREE.Vector2(0.68, 2.83),
    new THREE.Vector2(0.73, 2.86),
    new THREE.Vector2(0.71, 2.89),
    new THREE.Vector2(0.66, 2.86),
  ];
  const jarGeo = new THREE.LatheGeometry(profile, 64);

  // Crystal-clear physical transparent glass (true ~4% normal-incidence reflection; Schlick Fresnel + window reflections live in fresnelMat)
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xf4faf8,
    transparent: true,
    opacity: 0.012,
    depthWrite: false,
    roughness: 0.02,
    metalness: 0.0,
    ior: 1.51,
    reflectivity: 0.35,
    clearcoat: 0.0,
    envMapIntensity: 0.42,
    side: THREE.FrontSide,
  });

  const jarMesh = new THREE.Mesh(jarGeo, glassMat);
  jarMesh.renderOrder = 2;
  group.add(jarMesh);

  // Physical borosilicate glass wall-thickness TIR absorption band along outer jar silhouette
  const thicknessMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.FrontSide,
    vertexShader: `
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalV = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      void main() {
        vec3 N = normalize(vNormalV + vec3(1e-5));
        vec3 V = normalize(vViewPos + vec3(1e-5));
        float edge = 1.0 - clamp(abs(dot(N, V)), 0.0, 1.0);
        float tir = smoothstep(0.64, 0.84, edge) * (1.0 - smoothstep(0.92, 0.995, edge));
        vec3 glassAbsorb = vec3(0.05, 0.14, 0.11);
        gl_FragColor = vec4(glassAbsorb, tir * 0.42);
      }
    `,
  });
  const thicknessMesh = new THREE.Mesh(jarGeo, thicknessMat);
  thicknessMesh.renderOrder = 2;
  group.add(thicknessMesh);

  // Borosilicate Schlick Fresnel Optical Rim + Crisp Studio Window Reflection Bands
  const fresnelMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    uniforms: {
      uRimColor: { value: new THREE.Color(0xcdeee2) },
      uEnvScale: { value: 1.0 },
      uGrowMix: { value: 0.0 },
    },
    vertexShader: `
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      varying vec3 vNormalW;
      varying vec3 vViewDirW;
      varying float vLocalY;
      void main() {
        vLocalY = position.y;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDirW = normalize(cameraPosition - wp.xyz + vec3(1e-5));
        vec4 mvPos = viewMatrix * wp;
        vViewPos = -mvPos.xyz;
        vNormalV = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uRimColor;
      uniform float uEnvScale;
      uniform float uGrowMix;
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      varying vec3 vNormalW;
      varying vec3 vViewDirW;
      varying float vLocalY;
      void main() {
        vec3 N = normalize(vNormalV + vec3(1e-5));
        vec3 V = normalize(vViewPos + vec3(1e-5));
        float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
        float fresnel = 0.006 + 0.994 * pow(max(0.0001, 1.0 - ndv), 5.0) * 0.62;
        float innerDark = smoothstep(0.72, 0.86, 1.0 - ndv) * (1.0 - smoothstep(0.86, 0.96, 1.0 - ndv));
        vec3 rimCol = mix(uRimColor, vec3(0.42, 0.68, 0.58), innerDark * 0.65);

        vec3 NW = normalize(vNormalW + vec3(1e-5));
        vec3 VW = normalize(vViewDirW + vec3(1e-5));
        vec3 R = reflect(-VW, NW);
        // High-contrast curved mullioned studio window reflections
        vec3 winDir1 = normalize(vec3(0.76, 0.24, 0.60));
        vec3 winDir2 = normalize(vec3(-0.76, 0.22, 0.61));
        float mullionH = smoothstep(0.025, 0.055, abs(R.y - 0.26));
        float mullionV = smoothstep(0.022, 0.050, abs(R.z - 0.54));
        float mullionMask = 0.22 + 0.78 * mullionH * mullionV;
        float band1 = smoothstep(0.945, 0.992, dot(R, winDir1)) * 0.36 * mullionMask;
        float mullionL = 0.32 + 0.68 * smoothstep(0.024, 0.058, abs(R.y - 0.22));
        float band2 = smoothstep(0.935, 0.992, dot(R, winDir2)) * 0.24 * mullionL;
        vec3 skyDir = normalize(vec3(0.22, 0.88, 0.42));
        float shoulderMask = smoothstep(0.22, 0.62, NW.y);
        float bandSky = smoothstep(0.84, 0.975, dot(R, skyDir)) * 0.24 * shoulderMask;

        vec2 Rh = normalize(R.xz + vec2(1e-5));
        float cylMask = smoothstep(0.14, 0.34, vLocalY) * (1.0 - smoothstep(2.30, 2.66, vLocalY));
        float soilFade = 0.42 + 0.58 * smoothstep(0.45, 1.25, vLocalY);
        float pitchMask = smoothstep(-0.46, -0.18, R.y) * (1.0 - smoothstep(0.32, 0.62, R.y));
        float vertWinRight = pow(clamp(dot(Rh, normalize(vec2(0.95, 0.31))), 0.0, 1.0), 165.0) * 0.30 * cylMask * pitchMask * soilFade;
        float vertWinLeft  = pow(clamp(dot(Rh, normalize(vec2(-0.95, 0.31))), 0.0, 1.0), 125.0) * 0.22 * cylMask * pitchMask * soilFade;
        float vertMullion = 0.30 + 0.70 * smoothstep(0.025, 0.075, abs(vLocalY - 1.38));
        vertWinRight *= vertMullion;
        float lipGlint = smoothstep(2.68, 2.86, vLocalY) * pow(clamp(dot(R, normalize(vec3(0.35, 0.85, 0.42))), 0.0, 1.0), 18.0) * 0.34;

        vec3 skyTint = mix(vec3(0.98, 0.99, 1.0), vec3(1.0, 0.72, 0.92), uGrowMix * 0.75);
        vec3 winRightTint = mix(vec3(1.0, 0.99, 0.95), vec3(0.78, 0.88, 1.0), clamp(1.0 - uEnvScale, 0.0, 1.0) * 0.65);
        vec3 col = rimCol * fresnel * (0.48 + 0.52 * uEnvScale)
          + winRightTint * (band1 + vertWinRight) * uEnvScale
          + vec3(0.86, 0.93, 1.0) * (band2 + vertWinLeft) * uEnvScale
          + skyTint * (bandSky + lipGlint) * max(uEnvScale, uGrowMix * 0.90);
        float alpha = clamp(
          fresnel * (0.48 + 0.52 * uEnvScale) +
          (band1 + band2 + vertWinRight + vertWinLeft) * uEnvScale +
          (bandSky + lipGlint) * max(uEnvScale, uGrowMix * 0.90),
          0.0, 0.92
        );
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  const fresnelMesh = new THREE.Mesh(jarGeo, fresnelMat);
  fresnelMesh.renderOrder = 3;
  group.add(fresnelMesh);

  // Rolled top glass lip ring + inner glass thickness wall lip + thick refractive base puck
  const rimMesh = new THREE.Mesh(
    new THREE.TorusGeometry(0.695, 0.024, 14, 64),
    new THREE.MeshPhysicalMaterial({
      color: 0xd6eae2,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      roughness: 0.04,
      clearcoat: 1.0,
      envMapIntensity: 1.35,
    })
  );
  rimMesh.rotation.x = Math.PI / 2;
  rimMesh.position.y = 2.865;
  rimMesh.renderOrder = 3;
  group.add(rimMesh);

  const innerLipMesh = new THREE.Mesh(
    new THREE.TorusGeometry(0.665, 0.015, 10, 48),
    new THREE.MeshPhysicalMaterial({
      color: 0x9ec4b6,
      transparent: true,
      opacity: 0.20,
      depthWrite: false,
      roughness: 0.05,
      clearcoat: 1.0,
    })
  );
  innerLipMesh.rotation.x = Math.PI / 2;
  innerLipMesh.position.y = 2.835;
  innerLipMesh.renderOrder = 3;
  group.add(innerLipMesh);

  const basePuckMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(1.08, 1.04, 0.068, 64),
    new THREE.MeshPhysicalMaterial({
      color: 0x386a5a,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
      roughness: 0.03,
      metalness: 0.04,
      clearcoat: 1.0,
      envMapIntensity: 1.15,
    })
  );
  basePuckMesh.position.y = 0.034;
  basePuckMesh.renderOrder = 2;
  group.add(basePuckMesh);

  const baseRimMesh = new THREE.Mesh(
    new THREE.TorusGeometry(1.07, 0.018, 10, 64),
    new THREE.MeshPhysicalMaterial({
      color: 0x82b8a6,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      roughness: 0.04,
      clearcoat: 1.0,
      envMapIntensity: 1.35,
    })
  );
  baseRimMesh.rotation.x = Math.PI / 2;
  baseRimMesh.position.y = 0.036;
  baseRimMesh.renderOrder = 3;
  group.add(baseRimMesh);

  const heelMeniscusMesh = new THREE.Mesh(
    new THREE.TorusGeometry(1.092, 0.014, 10, 64),
    new THREE.MeshPhysicalMaterial({
      color: 0x5a9a86,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      roughness: 0.03,
      clearcoat: 1.0,
      envMapIntensity: 1.45,
    })
  );
  heelMeniscusMesh.rotation.x = Math.PI / 2;
  heelMeniscusMesh.position.y = 0.105;
  heelMeniscusMesh.renderOrder = 3;
  group.add(heelMeniscusMesh);

  // Microscopic hand-blown glassmaker seed bubbles embedded inside thick heel & neck lip
  const seedBubbleGeo = new THREE.SphereGeometry(1, 8, 6);
  const seedBubbleMat = new THREE.MeshPhysicalMaterial({
    color: 0xdcf4ec,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
    roughness: 0.02,
    clearcoat: 1.0,
    envMapIntensity: 2.0,
  });
  const seedBubbleCount = 16;
  const seedBubbleMesh = new THREE.InstancedMesh(seedBubbleGeo, seedBubbleMat, seedBubbleCount);
  const sbDummy = new THREE.Object3D();
  for (let i = 0; i < seedBubbleCount; i++) {
    const isHeel = i < 10;
    const tFrac = isHeel ? i / 10 : (i - 10) / 6;
    const by = isHeel ? 0.05 + tFrac * 0.09 : 2.66 + tFrac * 0.18;
    const ang = i * 2.39996 + 0.4;
    const rWall = jarRadiusAtY(by) - 0.014;
    const rBub = 0.004 + ((i * 37) % 11) * 0.00032;
    sbDummy.position.set(Math.cos(ang) * rWall, by, Math.sin(ang) * rWall);
    sbDummy.rotation.set(0, -ang, 0);
    sbDummy.scale.set(rBub, rBub * 1.45, rBub * 0.9);
    sbDummy.updateMatrix();
    seedBubbleMesh.setMatrixAt(i, sbDummy.matrix);
  }
  seedBubbleMesh.instanceMatrix.needsUpdate = true;
  seedBubbleMesh.renderOrder = 3;
  group.add(seedBubbleMesh);

  // 1B. 3D Spiderweb Glass Fracture Lines (18 jagged rays + 3 concentric spiderweb rings)
  const crackGroup = new THREE.Group();
  const crackMat = new THREE.LineBasicMaterial({
    color: 0xeaf9ff,
    transparent: true,
    opacity: 0.88,
  });
  const crackCenterY = 1.42;
  for (let b = 0; b < 18; b++) {
    const dirAng = (b / 18) * Math.PI * 2 + (b % 2) * 0.12;
    const len = 0.34 + ((b * 37) % 11) * 0.068;
    const pts = [];
    for (let s = 0; s <= 7; s++) {
      const f = s / 7;
      const wigg = s === 0 ? 0 : Math.sin(b * 3.1 + s * 2.9) * 0.042 * f;
      const cy = Math.max(0.16, Math.min(2.55, crackCenterY + Math.sin(dirAng) * len * f + wigg));
      const cAng = Math.cos(dirAng) * (len / 1.12) * f * 0.84 + wigg * 0.55;
      const cr = jarRadiusAtY(cy) + 0.005;
      pts.push(new THREE.Vector3(Math.sin(cAng) * cr, cy, Math.cos(cAng) * cr));
    }
    const cGeo = new THREE.BufferGeometry().setFromPoints(pts);
    crackGroup.add(new THREE.Line(cGeo, crackMat));
  }
  for (const ringR of [0.16, 0.34, 0.56]) {
    const ringPts = [];
    for (let s = 0; s <= 24; s++) {
      const a = (s / 24) * Math.PI * 2;
      const jag = 1.0 + Math.sin(a * 5.0 + ringR * 9.0) * 0.14;
      const rr = ringR * jag;
      const cy = Math.max(0.20, Math.min(2.48, crackCenterY + Math.sin(a) * rr * 0.88));
      const cAng = Math.cos(a) * (rr / 1.12) * 0.84;
      const cr = jarRadiusAtY(cy) + 0.005;
      ringPts.push(new THREE.Vector3(Math.sin(cAng) * cr, cy, Math.cos(cAng) * cr));
    }
    crackGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(ringPts), crackMat));
  }
  crackGroup.visible = false;
  crackGroup.renderOrder = 6;
  group.add(crackGroup);

  // 2. Inner Condensation Mist Veil (strictly within straight cylindrical wall y = 0.78..2.22 so it never pokes through shoulder!)
  const mistVeilGeo = new THREE.CylinderGeometry(1.095, 1.095, 1.44, 48, 1, true);
  const mistVeilMat = new THREE.MeshBasicMaterial({
    map: condensationSim.mistTexture,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
  });
  const mistVeilMesh = new THREE.Mesh(mistVeilGeo, mistVeilMat);
  mistVeilMesh.position.y = 1.50;
  mistVeilMesh.renderOrder = 4;
  group.add(mistVeilMesh);

  // 3. Physically Realistic Clear Glassy 3D Water Droplets (Fresnel rim + specular glint + lens crescent, NO white dots!)
  const dropGeo = new THREE.SphereGeometry(1, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.56);
  dropGeo.rotateX(Math.PI / 2); // dome bulges outward along +Z for lookAt alignment
  const dropMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    uniforms: {
      uSunDir: { value: new THREE.Vector3(0.5, 0.7, 0.5).normalize() },
      uLightScale: { value: 1.0 },
    },
    vertexShader: `
      varying vec3 vNormalW;
      varying vec3 vViewDirW;
      void main() {
        #ifdef USE_INSTANCING
          vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
          mat3 instMat = mat3(instanceMatrix);
          vNormalW = normalize(mat3(modelMatrix) * instMat * normal);
        #else
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vNormalW = normalize(mat3(modelMatrix) * normal);
        #endif
        vViewDirW = normalize(cameraPosition - worldPos.xyz + vec3(1e-5));
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDir;
      uniform float uLightScale;
      varying vec3 vNormalW;
      varying vec3 vViewDirW;
      void main() {
        vec3 N = normalize(vNormalW + vec3(1e-5));
        vec3 V = normalize(vViewDirW + vec3(1e-5));
        vec3 L = normalize(uSunDir + vec3(1e-5));
        float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
        // Delicate outer water-bead Fresnel + internal lens refraction contrast
        float fresnel = pow(max(0.0001, 1.0 - ndv), 2.8) * 0.36;
        float upperDark = smoothstep(0.08, 0.68, N.y) * 0.46;
        float lowerCaustic = smoothstep(-0.06, -0.74, N.y) * (0.42 + 0.44 * uLightScale);
        vec3 H = normalize(L + V);
        float spec = pow(max(0.0001, dot(N, H)), 170.0) * (0.35 + 1.65 * uLightScale);
        vec3 baseTint = mix(vec3(0.05, 0.10, 0.09), vec3(0.84, 0.96, 0.96), clamp(fresnel + lowerCaustic * 0.78, 0.0, 1.0));
        vec3 col = baseTint * (1.0 - upperDark * 0.56) + vec3(1.0, 0.99, 0.95) * spec;
        float alpha = clamp(fresnel * 0.38 + lowerCaustic * 0.40 + upperDark * 0.30 + spec * 0.92, 0.0, 0.94);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  const dropMesh = new THREE.InstancedMesh(dropGeo, dropMat, condensationSim.maxDrops);
  dropMesh.renderOrder = 5;
  group.add(dropMesh);

  // 4. Beveled Lathe Cork Stopper + Brass Washer & Ring
  const corkProfile = [
    new THREE.Vector2(0.0, -0.17),
    new THREE.Vector2(0.60, -0.17),
    new THREE.Vector2(0.635, -0.145),
    new THREE.Vector2(0.695, 0.135),
    new THREE.Vector2(0.665, 0.17),
    new THREE.Vector2(0.0, 0.17),
  ];
  const corkGeo = new THREE.LatheGeometry(corkProfile, 48);
  const cPos = corkGeo.attributes.position;
  const cNorm = corkGeo.attributes.normal;
  const corkUv = corkGeo.attributes.uv;
  const corkCol = new Float32Array(cPos.count * 3);
  for (let i = 0; i < cPos.count; i++) {
    const py = cPos.getY(i);
    if (Math.abs(cNorm.getY(i)) > 0.65) {
      corkUv.setXY(i, cPos.getX(i) * 0.85 + 0.5, cPos.getZ(i) * 0.85 + 0.5);
    } else {
      corkUv.setXY(i, corkUv.getX(i) * 3.0, (py + 0.17) * 0.72);
    }
    const aoT = py < 0.05 ? Math.max(0.42, 0.42 + Math.max(0, (py + 0.17) / 0.22) * 0.58) : 1.0;
    corkCol[i * 3] = aoT;
    corkCol[i * 3 + 1] = aoT;
    corkCol[i * 3 + 2] = aoT;
  }
  corkGeo.setAttribute('color', new THREE.BufferAttribute(corkCol, 3));
  corkUv.needsUpdate = true;
  const corkMat = new THREE.MeshStandardMaterial({
    map: textures.corkMap,
    normalMap: textures.corkNormal,
    normalScale: new THREE.Vector2(1.05, 1.05),
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.01,
    envMapIntensity: 0.36,
  });
  corkMat.customProgramCacheKey = () => 'cork-pores-v4';
  corkMat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'varying vec3 vCorkPos;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vCorkPos = position;`
      );
    shader.fragmentShader =
      `varying vec3 vCorkPos;
      float corkHash(vec3 p) {
        p = fract(p * 0.3183099 + vec3(0.13, 0.19, 0.29));
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      float corkNoise(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(corkHash(i + vec3(0.0,0.0,0.0)), corkHash(i + vec3(1.0,0.0,0.0)), f.x),
              mix(corkHash(i + vec3(0.0,1.0,0.0)), corkHash(i + vec3(1.0,1.0,0.0)), f.x), f.y),
          mix(mix(corkHash(i + vec3(0.0,0.0,1.0)), corkHash(i + vec3(1.0,0.0,1.0)), f.x),
              mix(corkHash(i + vec3(0.0,1.0,1.0)), corkHash(i + vec3(1.0,1.0,1.0)), f.x), f.y),
          f.z
        );
      }\n` +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float cellMottle = corkNoise(vCorkPos * 34.0);
        float microPit = smoothstep(0.72, 0.90, corkNoise(vCorkPos * 78.0));
        float dampBase = smoothstep(0.03, -0.16, vCorkPos.y);
        float lipPinch = exp(-pow((vCorkPos.y + 0.015) * 18.0, 2.0));
        float washerAo = smoothstep(0.14, 0.172, vCorkPos.y) * (1.0 - smoothstep(0.048, 0.115, length(vCorkPos.xz)));
        diffuseColor.rgb *= (0.84 + 0.28 * cellMottle) * (1.0 - 0.24 * microPit) * (1.0 - 0.42 * dampBase) * (1.0 - 0.16 * lipPinch) * (1.0 - 0.34 * washerAo);`
      );
  };
  const corkGroup = new THREE.Group();
  const corkMesh = new THREE.Mesh(corkGeo, corkMat);
  corkMesh.castShadow = false;
  corkMesh.receiveShadow = true;
  corkGroup.add(corkMesh);

  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xc9a35a,
    roughness: 0.24,
    metalness: 0.90,
    envMapIntensity: 1.45,
  });
  const brassWasher = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.012, 20), brassMat);
  brassWasher.position.y = 0.172;
  brassWasher.castShadow = true;
  corkGroup.add(brassWasher);

  const brassRing = new THREE.Mesh(new THREE.TorusGeometry(0.065, 0.011, 10, 24), brassMat);
  brassRing.position.y = 0.21;
  brassRing.castShadow = true;
  corkGroup.add(brassRing);

  const corkClosedPos = new THREE.Vector3(0, 2.86, 0);
  const corkOpenPos = new THREE.Vector3(1.42, 0.17, 0.55);
  corkGroup.position.copy(corkClosedPos);
  const corkParent = opts.corkParent || group;
  corkParent.add(corkGroup);

  // 5. Realistic Dark-Amber Perched Water Volume + Subtle Specular Capillary Meniscus (wraps cleanly outside LECA pebbles inside 1.12 glass)
  const waterVolGeo = new THREE.CylinderGeometry(1.090, 1.084, 1.0, 64, 1, true);
  const waterVolMat = new THREE.MeshPhysicalMaterial({
    color: 0x1e383c,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    roughness: 0.04,
    metalness: 0.08,
    clearcoat: 1.0,
    envMapIntensity: 1.6,
  });
  const waterVol = new THREE.Mesh(waterVolGeo, waterVolMat);
  waterVol.renderOrder = 1;
  group.add(waterVol);

  const meniscusGeo = new THREE.TorusGeometry(1.088, 0.0045, 8, 64);
  meniscusGeo.rotateX(Math.PI / 2);
  const meniscusMat = new THREE.MeshPhysicalMaterial({
    color: 0x6ea8a8,
    transparent: true,
    opacity: 0.46,
    depthWrite: false,
    roughness: 0.02,
    metalness: 0.2,
    clearcoat: 1.0,
    envMapIntensity: 2.2,
  });
  const waterMeniscus = new THREE.Mesh(meniscusGeo, meniscusMat);
  waterMeniscus.renderOrder = 1;
  group.add(waterMeniscus);

  const dummy = new THREE.Object3D();
  const lookTarget = new THREE.Vector3();
  let displayMode = 'condensation';
  let glassState = 'intact';
  let corkAnimT = 0;

  const syncGlassVis = () => {
    const intactOrCracked = glassState !== 'shattered';
    if (!intactOrCracked || displayMode === 'hidden') {
      jarMesh.visible = false;
      thicknessMesh.visible = false;
      fresnelMesh.visible = false;
      rimMesh.visible = false;
      innerLipMesh.visible = false;
      basePuckMesh.visible = false;
      baseRimMesh.visible = false;
      heelMeniscusMesh.visible = false;
      seedBubbleMesh.visible = false;
      mistVeilMesh.visible = false;
      dropMesh.visible = false;
      crackGroup.visible = false;
    } else if (displayMode === 'crystal') {
      jarMesh.visible = true;
      thicknessMesh.visible = true;
      fresnelMesh.visible = true;
      rimMesh.visible = true;
      innerLipMesh.visible = true;
      basePuckMesh.visible = true;
      baseRimMesh.visible = true;
      heelMeniscusMesh.visible = true;
      seedBubbleMesh.visible = true;
      mistVeilMesh.visible = false;
      dropMesh.visible = false;
      crackGroup.visible = glassState === 'cracked';
    } else {
      jarMesh.visible = true;
      thicknessMesh.visible = true;
      fresnelMesh.visible = true;
      rimMesh.visible = true;
      innerLipMesh.visible = true;
      basePuckMesh.visible = true;
      baseRimMesh.visible = true;
      heelMeniscusMesh.visible = true;
      seedBubbleMesh.visible = true;
      mistVeilMesh.visible = true;
      dropMesh.visible = true;
      crackGroup.visible = glassState === 'cracked';
    }
  };

  return {
    group,
    jarMesh,
    corkGroup,
    corkClosedPos,
    condensationSim,
    setGlassState(state, impactAngle = 0) {
      glassState = state || 'intact';
      crackGroup.rotation.y = impactAngle || 0;
      syncGlassVis();
    },
    setDisplayMode(mode) {
      displayMode = mode;
      syncGlassVis();
    },
    getDisplayMode() {
      return displayMode;
    },
    update(simState, dtReal, sunDirWorld = null, physState = null) {
      if (sunDirWorld) {
        dropMat.uniforms.uSunDir.value.copy(sunDirWorld).normalize();
      }
      const dayVis = Math.max(0.0, Math.min(1.0, (simState.parUmolM2S || 0) / 260.0));
      dropMat.uniforms.uLightScale.value = simState.growLightMode ? 0.95 : 0.22 + dayVis * 0.88;
      fresnelMat.uniforms.uEnvScale.value = simState.growLightMode ? 0.68 : 0.28 + dayVis * 0.72;
      fresnelMat.uniforms.uGrowMix.value = simState.growLightMode ? 1.0 : 0.0;
      if (displayMode === 'condensation') {
        condensationSim.step(simState, dtReal, physState);

        const drops = condensationSim.droplets;
        const count = Math.min(condensationSim.maxDrops, drops.length);
        dropMesh.count = count;
        for (let i = 0; i < count; i++) {
          const d = drops[i];
          const ang = d.u * Math.PI * 2;
          const rad = jarRadiusAtY(d.y) - 0.012;
          const cosA = Math.cos(ang);
          const sinA = Math.sin(ang);
          const x = cosA * rad;
          const z = sinA * rad;
          const slopeDrDy = (jarRadiusAtY(d.y + 0.02) - jarRadiusAtY(d.y - 0.02)) / 0.04;
          dummy.position.set(x, d.y, z);
          lookTarget.set(x + cosA, d.y - slopeDrDy, z + sinA);
          dummy.lookAt(lookTarget);
          const stretch = d.vy > 0.015 ? 1.0 + Math.min(0.65, d.vy * 1.8) : 1.0;
          dummy.scale.set(d.r * 1.30, d.r * 1.30 * stretch, d.r * 0.88);
          dummy.updateMatrix();
          dropMesh.setMatrixAt(i, dummy.matrix);
        }
        dropMesh.instanceMatrix.needsUpdate = true;
      }

      if (physState && physState.corkPose) {
        corkGroup.position.set(physState.corkPose.pos.x, physState.corkPose.pos.y, physState.corkPose.pos.z);
        corkGroup.quaternion.set(
          physState.corkPose.quat.x,
          physState.corkPose.quat.y,
          physState.corkPose.quat.z,
          physState.corkPose.quat.w
        );
      } else {
        const targetT = simState.sealed ? 0 : 1;
        corkAnimT += (targetT - corkAnimT) * Math.min(1, dtReal * 5.0);
        if (corkAnimT < 0.01) {
          corkGroup.position.copy(corkClosedPos);
          corkGroup.rotation.set(0, 0, 0);
        } else {
          const arcY = Math.sin(corkAnimT * Math.PI) * 0.95;
          corkGroup.position.lerpVectors(corkClosedPos, corkOpenPos, corkAnimT);
          corkGroup.position.y += arcY;
          corkGroup.rotation.z = -corkAnimT * 0.25;
        }
      }

      const hFrac = Math.max(0.02, Math.min(1.0, simState.waterTableHeightFrac));
      const waterHeight = Math.max(0.015, hFrac * 0.21);
      const showWater = hFrac > 0.04 && glassState !== 'shattered';
      waterVol.visible = showWater;
      waterMeniscus.visible = showWater;
      waterVol.scale.y = waterHeight;
      waterVol.position.y = 0.068 + waterHeight * 0.5;
      waterMeniscus.position.y = 0.068 + waterHeight;
      const sloshX = physState ? Math.max(-0.24, Math.min(0.24, physState.sloshX || 0)) : 0;
      const sloshZ = physState ? Math.max(-0.24, Math.min(0.24, physState.sloshZ || 0)) : 0;
      waterVol.rotation.set(sloshZ, 0, -sloshX);
      waterMeniscus.rotation.set(sloshZ, 0, -sloshX);
    },
  };
}
