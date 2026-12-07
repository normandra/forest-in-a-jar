import * as THREE from 'three';

/**
 * Real-time 2D physics condensation simulator on cylindrical jar wall UVs:
 * - Directional mist/fog field driven by glassSunTempC / glassShadeTempC & condensateG
 * - Nucleating, coalescing (area-conserving r_new = sqrt(r1^2 + r2^2)), gravity-sliding droplets
 * - Sliding droplets wipe clear transparent streaks through the mist
 * - Generates live tangent-space normalMap and roughnessMap CanvasTextures for MeshPhysicalMaterial
 */
class CondensationSimulator {
  constructor(isMobile = false) {
    this.isMobile = isMobile;
    this.texW = isMobile ? 256 : 512;
    this.texH = isMobile ? 128 : 256;
    this.fogW = isMobile ? 64 : 128;
    this.fogH = isMobile ? 32 : 64;
    this.fog = new Float32Array(this.fogW * this.fogH);

    // Normal & roughness canvas targets
    this.normalCanvas = document.createElement('canvas');
    this.normalCanvas.width = this.texW;
    this.normalCanvas.height = this.texH;
    this.normalCtx = this.normalCanvas.getContext('2d');

    this.roughCanvas = document.createElement('canvas');
    this.roughCanvas.width = this.texW;
    this.roughCanvas.height = this.texH;
    this.roughCtx = this.roughCanvas.getContext('2d');

    // Pre-rendered crisp hemispherical water droplet normal sprite (32x32)
    this.dropSprite = document.createElement('canvas');
    this.dropSprite.width = 32;
    this.dropSprite.height = 32;
    const sCtx = this.dropSprite.getContext('2d');
    const sImg = sCtx.createImageData(32, 32);
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        const dx = (x - 15.5) / 14.5;
        const dy = (y - 15.5) / 14.5;
        const r2 = dx * dx + dy * dy;
        const p = (y * 32 + x) * 4;
        if (r2 < 1.0) {
          const nz = Math.sqrt(Math.max(0.05, 1.0 - r2));
          const nx = -dx * 0.85;
          const ny = dy * 0.85;
          const inv = 1 / Math.hypot(nx, ny, nz);
          sImg.data[p] = Math.round((nx * inv * 0.5 + 0.5) * 255);
          sImg.data[p + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
          sImg.data[p + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
          sImg.data[p + 3] = Math.round((1.0 - Math.pow(r2, 2.5)) * 255);
        } else {
          sImg.data[p] = 128;
          sImg.data[p + 1] = 128;
          sImg.data[p + 2] = 255;
          sImg.data[p + 3] = 0;
        }
      }
    }
    sCtx.putImageData(sImg, 0, 0);

    this.normalTexture = new THREE.CanvasTexture(this.normalCanvas);
    this.normalTexture.wrapS = THREE.RepeatWrapping;
    this.normalTexture.wrapT = THREE.ClampToEdgeWrapping;

    this.roughnessTexture = new THREE.CanvasTexture(this.roughCanvas);
    this.roughnessTexture.wrapS = THREE.RepeatWrapping;
    this.roughnessTexture.wrapT = THREE.ClampToEdgeWrapping;

    // Offscreen fog helper canvas
    this.fogCanvas = document.createElement('canvas');
    this.fogCanvas.width = this.fogW;
    this.fogCanvas.height = this.fogH;
    this.fogCtx = this.fogCanvas.getContext('2d');
    this.fogImg = this.fogCtx.createImageData(this.fogW, this.fogH);

    // Droplets in normalized UV [0..1, 0..1] (y=0 top of glass wall, y=1 bottom)
    this.droplets = [];
    for (let i = 0; i < 240; i++) {
      this.droplets.push({
        u: Math.random(),
        v: 0.14 + Math.random() * 0.72,
        r: 0.0028 + Math.random() * 0.0045,
        vy: 0,
      });
    }

    this._renderAccum = 0;
    this.paintTextures();
  }

  step(simState, dtReal) {
    const condNorm = Math.min(1.0, simState.condensateG / 2.2);
    const sunDirBias = simState.sunAzimuthRad;
    const sunClearing = Math.max(0, (simState.glassSunTempC - simState.dewPointC) * 0.35);
    const dt = Math.min(0.05, dtReal);

    // 1. Update directional micro-fog grid
    const fw = this.fogW;
    const fh = this.fogH;
    for (let j = 0; j < fh; j++) {
      const v = j / (fh - 1);
      // Fog concentrates in upper-mid glass zone (above soil line, below neck)
      const band = v > 0.10 && v < 0.72 ? Math.sin(((v - 0.10) / 0.62) * Math.PI) : 0.05;
      for (let i = 0; i < fw; i++) {
        const u = i / fw;
        const ang = u * Math.PI * 2;
        // Sun-facing side warms and clears faster; shaded wall mists thicker
        const sunFacing = Math.max(0, Math.cos(ang - sunDirBias - 0.5));
        const targetFog = Math.max(
          0,
          Math.min(0.85, condNorm * band * (0.85 - sunFacing * (0.28 + sunClearing)))
        );
        const idx = j * fw + i;
        this.fog[idx] += (targetFog - this.fog[idx]) * dt * 1.4;
      }
    }

    // 2. Grow, nucleate, coalesce, and gravity-slide droplets
    const maxDrops = 340;
    const growthRate = (0.0005 + condNorm * 0.0018) * dt;

    if (condNorm > 0.12 && this.droplets.length < maxDrops && Math.random() < condNorm * 0.65) {
      this.droplets.push({
        u: Math.random(),
        v: 0.12 + Math.random() * 0.56,
        r: 0.0022 + Math.random() * 0.0024,
        vy: 0,
      });
    }

    for (let i = this.droplets.length - 1; i >= 0; i--) {
      const d = this.droplets[i];
      const fi = Math.max(0, Math.min(fw - 1, Math.floor(d.u * fw)));
      const fj = Math.max(0, Math.min(fh - 1, Math.floor(d.v * fh)));
      const localFog = this.fog[fj * fw + fi];

      // Grow in humid mist, shrink slowly when glass is dry
      if (localFog > 0.15) {
        d.r += growthRate * localFog;
      } else {
        d.r -= dt * 0.0004;
      }

      // Gravity threshold -> slide downward, leaving clear wiped streak in fog!
      if (d.r > 0.0095) {
        d.vy = Math.min(0.14, d.vy + (d.r - 0.0085) * 1.6 * dt);
        d.v += d.vy * dt;
        d.u = (d.u + (Math.random() - 0.5) * 0.003 * dt * 20 + 1) % 1;
        // Wipe fog clear along droplet trail
        const wi = Math.max(0, Math.min(fw - 1, Math.floor(d.u * fw)));
        const wj = Math.max(0, Math.min(fh - 1, Math.floor(d.v * fh)));
        this.fog[wj * fw + wi] *= 0.08;
        if (wj > 0) this.fog[(wj - 1) * fw + wi] *= 0.25;
      } else {
        d.vy = 0;
      }

      if (d.r < 0.0016 || d.v > 0.74) {
        this.droplets.splice(i, 1);
      }
    }

    // 3. Coalescence pass (conserving area: r_new = sqrt(r1^2 + r2^2))
    for (let i = 0; i < this.droplets.length; i++) {
      const a = this.droplets[i];
      if (!a) continue;
      for (let j = i + 1; j < this.droplets.length; j++) {
        const b = this.droplets[j];
        if (!b) continue;
        let du = Math.abs(a.u - b.u);
        if (du > 0.5) du = 1 - du;
        const dv = a.v - b.v;
        const distSq = du * du * 4 + dv * dv;
        const sumR = (a.r + b.r) * 1.1;
        if (distSq < sumR * sumR) {
          a.r = Math.min(0.017, Math.hypot(a.r, b.r));
          a.vy = Math.max(a.vy, b.vy);
          this.droplets.splice(j, 1);
          j--;
        }
      }
    }

    this._renderAccum += dt;
    const uploadInterval = this.isMobile ? 0.085 : 0.05;
    if (this._renderAccum >= uploadInterval) {
      this._renderAccum = 0;
      this.paintTextures();
    }
  }

  paintTextures() {
    const w = this.texW;
    const h = this.texH;
    const nCtx = this.normalCtx;
    const rCtx = this.roughCtx;

    // 1. Paint micro-beaded fog roughness (0.025 clear glass -> 0.42 frosted mist, capped so interior stays crisp!)
    const fData = this.fogImg.data;
    for (let i = 0; i < this.fog.length; i++) {
      const f = Math.min(1, Math.max(0, this.fog[i]));
      // Three.js roughnessMap reads green channel * material.roughness
      // Keep base material.roughness = 1.0 and drive actual roughness [0.025 .. 0.44] in texture!
      const val = Math.round((0.025 + f * 0.41) * 255);
      const p = i * 4;
      fData[p] = val;
      fData[p + 1] = val;
      fData[p + 2] = val;
      fData[p + 3] = 255;
    }
    this.fogCtx.putImageData(this.fogImg, 0, 0);

    rCtx.save();
    rCtx.imageSmoothingEnabled = true;
    rCtx.drawImage(this.fogCanvas, 0, 0, w, h);
    rCtx.restore();

    // 2. Flat neutral tangent-space normal background
    nCtx.fillStyle = 'rgb(128, 128, 255)';
    nCtx.fillRect(0, 0, w, h);

    // 3. Stamp glossy hemispherical droplet normals + clear mirror-smooth roughness inside droplets
    for (let i = 0; i < this.droplets.length; i++) {
      const d = this.droplets[i];
      const cx = d.u * w;
      const cy = d.v * h;
      const pxR = Math.max(2.2, d.r * w * 1.15);

      nCtx.drawImage(this.dropSprite, cx - pxR, cy - pxR, pxR * 2, pxR * 2);

      // Droplets are glossy liquid water (roughness ~ 0.015)
      rCtx.fillStyle = 'rgb(4, 4, 4)';
      rCtx.beginPath();
      rCtx.arc(cx, cy, pxR * 0.9, 0, Math.PI * 2);
      rCtx.fill();
    }

    this.normalTexture.needsUpdate = true;
    this.roughnessTexture.needsUpdate = true;
  }
}

export function buildJarAndCondensation(scene, textures, opts = {}) {
  const group = new THREE.Group();
  scene.add(group);

  const condensationSim = new CondensationSimulator(Boolean(opts.isMobile));

  // 1. Lathed Borosilicate Apothecary Bell Jar (outer radius 1.12, height 2.86)
  // UV v runs bottom (0) -> top (1), flip in simulator orientation nicely
  const profile = [
    new THREE.Vector2(0.0, 0.005),
    new THREE.Vector2(1.06, 0.005),
    new THREE.Vector2(1.11, 0.03),
    new THREE.Vector2(1.12, 0.12),
    new THREE.Vector2(1.12, 2.25),
    new THREE.Vector2(1.06, 2.42),
    new THREE.Vector2(0.84, 2.58),
    new THREE.Vector2(0.68, 2.68),
    new THREE.Vector2(0.68, 2.83),
    new THREE.Vector2(0.73, 2.86),
    new THREE.Vector2(0.71, 2.89),
    new THREE.Vector2(0.66, 2.86),
  ];
  const jarGeo = new THREE.LatheGeometry(profile, 72);
  // Flip V on LatheGeometry so v=0 is top and v=1 is bottom for gravity trails
  const uvAttr = jarGeo.attributes.uv;
  for (let i = 0; i < uvAttr.count; i++) {
    uvAttr.setY(i, 1.0 - uvAttr.getY(i));
  }

  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xf7fffc,
    metalness: 0.0,
    roughness: 1.0, // modulated [0.025..0.44] by condensation roughnessMap
    roughnessMap: condensationSim.roughnessTexture,
    normalMap: condensationSim.normalTexture,
    normalScale: new THREE.Vector2(0.62, 0.62),
    transmission: 0.96,
    ior: 1.51,
    thickness: 0.34,
    attenuationColor: new THREE.Color(0xdaf2e8),
    attenuationDistance: 4.5,
    specularIntensity: 1.0,
    envMapIntensity: 1.4,
    clearcoat: 0.35,
    clearcoatRoughness: 0.04,
  });

  const jarMesh = new THREE.Mesh(jarGeo, glassMat);
  jarMesh.renderOrder = 2;
  group.add(jarMesh);

  // Subtle top lip thickness highlight ring
  const rimMesh = new THREE.Mesh(
    new THREE.TorusGeometry(0.695, 0.024, 14, 64),
    new THREE.MeshPhysicalMaterial({
      color: 0xe6f8f0,
      transmission: 0.88,
      roughness: 0.05,
      ior: 1.51,
      thickness: 0.15,
    })
  );
  rimMesh.rotation.x = Math.PI / 2;
  rimMesh.position.y = 2.865;
  group.add(rimMesh);

  // 2. Animated Beveled Cork Stopper
  const corkGeo = new THREE.CylinderGeometry(0.70, 0.635, 0.34, 48, 4);
  const corkMat = new THREE.MeshStandardMaterial({
    map: textures.corkMap,
    normalMap: textures.corkNormal,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughness: 0.86,
    metalness: 0.02,
  });
  const corkGroup = new THREE.Group();
  const corkMesh = new THREE.Mesh(corkGeo, corkMat);
  corkMesh.castShadow = true;
  corkMesh.receiveShadow = true;
  corkGroup.add(corkMesh);

  // Small brass pull ring on top of cork
  const brassRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.065, 0.011, 10, 24),
    new THREE.MeshStandardMaterial({ color: 0xb5914a, roughness: 0.32, metalness: 0.85 })
  );
  brassRing.position.y = 0.21;
  corkGroup.add(brassRing);

  const corkClosedPos = new THREE.Vector3(0, 2.86, 0);
  const corkOpenPos = new THREE.Vector3(1.42, 0.17, 0.55); // rests cleanly on walnut tabletop beside jar when unsealed!
  corkGroup.position.copy(corkClosedPos);
  group.add(corkGroup);

  // 3. Visible False-Bottom LECA Water Table Meniscus Ring (sleek torus waterline so 3D LECA pebbles remain visible)
  const waterRingGeo = new THREE.TorusGeometry(1.061, 0.008, 10, 64);
  waterRingGeo.rotateX(Math.PI / 2);
  const waterRingMat = new THREE.MeshStandardMaterial({
    color: 0x3b7c96,
    roughness: 0.04,
    metalness: 0.35,
    emissive: 0x10303f,
    emissiveIntensity: 0.45,
  });
  const waterRing = new THREE.Mesh(waterRingGeo, waterRingMat);
  waterRing.position.y = 0.14;
  group.add(waterRing);

  let displayMode = 'condensation'; // 'condensation' | 'crystal' | 'hidden'
  let corkAnimT = 0;

  return {
    group,
    condensationSim,
    setDisplayMode(mode) {
      displayMode = mode;
      if (mode === 'hidden') {
        jarMesh.visible = false;
        rimMesh.visible = false;
      } else if (mode === 'crystal') {
        jarMesh.visible = true;
        rimMesh.visible = true;
        glassMat.roughnessMap = null;
        glassMat.normalMap = null;
        glassMat.roughness = 0.025;
        glassMat.needsUpdate = true;
      } else {
        jarMesh.visible = true;
        rimMesh.visible = true;
        glassMat.roughnessMap = condensationSim.roughnessTexture;
        glassMat.normalMap = condensationSim.normalTexture;
        glassMat.roughness = 1.0;
        glassMat.needsUpdate = true;
      }
    },
    getDisplayMode() {
      return displayMode;
    },
    update(simState, dtReal) {
      if (displayMode === 'condensation') {
        condensationSim.step(simState, dtReal);
      }

      // Smoothly lift & set cork on tabletop when unsealed, or seat it back onto the neck when sealed
      const targetT = simState.sealed ? 0 : 1;
      corkAnimT += (targetT - corkAnimT) * Math.min(1, dtReal * 5.0);
      if (corkAnimT < 0.01) {
        corkGroup.position.copy(corkClosedPos);
        corkGroup.rotation.set(0, 0, 0);
      } else {
        // Parabolic lift arc over the jar rim
        const arcY = Math.sin(corkAnimT * Math.PI) * 0.95;
        corkGroup.position.lerpVectors(corkClosedPos, corkOpenPos, corkAnimT);
        corkGroup.position.y += arcY;
        corkGroup.rotation.z = -corkAnimT * 0.25;
      }

      // False-bottom water table meniscus height rises/falls with drainageWaterG
      const hFrac = Math.max(0.02, Math.min(1.0, simState.waterTableHeightFrac));
      waterRing.visible = hFrac > 0.04;
      waterRing.position.y = 0.075 + hFrac * 0.21;
    },
  };
}
