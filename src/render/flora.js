import * as THREE from 'three';
import { terrainHeight } from './terrainAndHardscape.js';

function createRng(seed = 5150) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Enhances MeshStandardMaterial with backlit Subsurface Scattering (SSS),
 * dynamic chlorophyll health tinting, and subtle convective leaf micro-sway.
 * Keeps transparent: false so Three.js transmissive glass refracts all foliage sharply!
 */
function createSubsurfaceFoliageMaterial(options, sharedUniforms) {
  const mat = new THREE.MeshStandardMaterial({
    roughness: 0.44,
    metalness: 0.02,
    side: THREE.DoubleSide,
    ...options,
    transparent: false,
  });

  mat.customProgramCacheKey = () => 'sss-foliage-v1';

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = sharedUniforms.uSunDir;
    shader.uniforms.uSssColor = sharedUniforms.uSssColor;
    shader.uniforms.uSssStrength = sharedUniforms.uSssStrength;
    shader.uniforms.uHealth = sharedUniforms.uHealth;
    shader.uniforms.uTime = sharedUniforms.uTime;

    shader.fragmentShader =
      `
      uniform vec3 uSunDir;
      uniform vec3 uSssColor;
      uniform float uSssStrength;
      uniform float uHealth;
      ` + shader.fragmentShader;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `
      #include <color_fragment>
      // Slight chlorotic olive-amber shift if chlorophyllHealth drops below 0.75
      float chlorosis = clamp((0.82 - uHealth) * 1.4, 0.0, 0.65);
      vec3 chloroticTint = vec3(0.42, 0.44, 0.14);
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.45 + chloroticTint * 0.55, chlorosis);
      `
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `
      vec3 viewDirW = normalize(vViewPosition + vec3(1e-5));
      vec3 lightDirV = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz + vec3(1e-5));
      vec3 backScatterVec = normalize(lightDirV + normal * 0.42 + vec3(1e-5));
      float sssDot = pow(max(0.0001, clamp(dot(viewDirW, -backScatterVec), 0.0, 1.0)), 2.4);
      float wrapDiff = clamp(dot(normal, lightDirV) * 0.5 + 0.5, 0.0, 1.0);
      outgoingLight += diffuseColor.rgb * uSssColor * (sssDot * 0.85 + wrapDiff * 0.14) * uSssStrength;
      #include <opaque_fragment>
      `
    );
  };
  return mat;
}

/**
 * Builds a single sculpted 3D Fittonia leaf blade (cupped oval with slightly curved tip).
 */
function createFittoniaLeafGeometry() {
  const segX = 8;
  const segY = 12;
  const geo = new THREE.PlaneGeometry(0.19, 0.27, segX, segY);
  // Shift pivot to base petiole (z = 0) and extend outward along +Z
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, 0, 0.135);

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i); // 0..0.27
    const t = z / 0.27;
    // Ovate leaf silhouette width factor
    const widthScale = Math.sin(Math.pow(t, 0.78) * Math.PI);
    const nx = x * (0.18 + 0.92 * widthScale);
    // Gentle midrib cupping & natural downward arch at tip
    const cup = Math.abs(nx) * 0.14;
    const arch = Math.sin(t * Math.PI) * 0.025 - Math.pow(t, 2.3) * 0.045;
    pos.setXYZ(i, nx, cup + arch, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a single arched fern frond with 18 paired 3D pinnae along a curved rachis.
 */
function createFernFrondGeometry(length = 0.78, width = 0.24, archHeight = 0.36) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  let vOffset = 0;

  function addQuad(p0, p1, p2, p3) {
    const e1 = new THREE.Vector3().subVectors(p1, p0);
    const e2 = new THREE.Vector3().subVectors(p2, p0);
    const n = new THREE.Vector3().crossVectors(e1, e2).normalize();
    for (const p of [p0, p1, p2, p3]) {
      positions.push(p.x, p.y, p.z);
      normals.push(n.x, n.y, n.z);
    }
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    indices.push(vOffset, vOffset + 1, vOffset + 2, vOffset, vOffset + 2, vOffset + 3);
    vOffset += 4;
  }

  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, archHeight * 0.65, length * 0.28),
    new THREE.Vector3(0, archHeight, length * 0.68),
    new THREE.Vector3(0, archHeight * 0.72, length),
  ]);

  const pinnaPairs = 15;
  for (let i = 1; i <= pinnaPairs; i++) {
    const t = i / (pinnaPairs + 1);
    const center = curve.getPointAt(t);
    const tangent = curve.getTangentAt(t).normalize();
    const right = new THREE.Vector3().crossVectors(tangent, new THREE.Vector3(0, 1, 0)).normalize();
    if (right.lengthSq() < 0.001) right.set(1, 0, 0);
    const up = new THREE.Vector3().crossVectors(right, tangent).normalize();

    const env = Math.sin(Math.pow(t, 0.7) * Math.PI);
    const pinnaLen = width * 0.55 * (0.25 + 0.85 * env);
    const pinnaW = 0.028 * (0.45 + 0.7 * env);

    for (const side of [-1, 1]) {
      const dir = right.clone().multiplyScalar(side).addScaledVector(tangent, 0.32).addScaledVector(up, 0.14).normalize();
      const mid = center.clone().addScaledVector(dir, pinnaLen * 0.55).addScaledVector(up, 0.008);
      const tip = center.clone().addScaledVector(dir, pinnaLen).addScaledVector(up, -0.006);
      const baseA = center.clone().addScaledVector(tangent, -pinnaW * 0.5);
      const baseB = center.clone().addScaledVector(tangent, pinnaW * 0.5);
      const midA = mid.clone().addScaledVector(tangent, -pinnaW * 0.42);
      const midB = mid.clone().addScaledVector(tangent, pinnaW * 0.42);

      addQuad(baseA, baseB, midB, midA);
      addQuad(midA, midB, tip.clone().addScaledVector(tangent, 0.004), tip);
    }
  }

  // Central rachis stem ribbon
  const stemSegs = 12;
  for (let i = 0; i < stemSegs; i++) {
    const t0 = i / stemSegs;
    const t1 = (i + 1) / stemSegs;
    const c0 = curve.getPointAt(t0);
    const c1 = curve.getPointAt(t1);
    const w0 = 0.008 * (1 - t0 * 0.7);
    const w1 = 0.008 * (1 - t1 * 0.7);
    addQuad(
      new THREE.Vector3(c0.x - w0, c0.y, c0.z),
      new THREE.Vector3(c0.x + w0, c0.y, c0.z),
      new THREE.Vector3(c1.x + w1, c1.y, c1.z),
      new THREE.Vector3(c1.x - w1, c1.y, c1.z)
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function buildFlora(scene, textures, hardscape) {
  const group = new THREE.Group();
  scene.add(group);
  const rng = createRng(2027);

  const sharedUniforms = {
    uSunDir: { value: new THREE.Vector3(0.5, 0.8, 0.4).normalize() },
    uSssColor: { value: new THREE.Color(0x9eff5a) },
    uSssStrength: { value: 0.75 },
    uHealth: { value: 0.95 },
    uTime: { value: 0 },
  };

  // --- 1. Velvet Cushion Moss Domes + ~3,400 Instanced Gametophyte Tufts + Sporophytes ---
  const mossCushionMat = createSubsurfaceFoliageMaterial(
    { color: 0x26591d, roughness: 0.92 },
    sharedUniforms
  );
  const cushionCenters = [
    { x: -0.34, z: -0.22, rx: 0.44, ry: 0.11, rz: 0.36 },
    { x: -0.18, z: 0.34, rx: 0.34, ry: 0.085, rz: 0.28 },
    { x: 0.36, z: 0.16, rx: 0.32, ry: 0.09, rz: 0.30 },
    { x: 0.06, z: -0.44, rx: 0.30, ry: 0.08, rz: 0.25 },
  ];

  for (const c of cushionCenters) {
    const geo = new THREE.SphereGeometry(1, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.55);
    geo.scale(c.rx, c.ry, c.rz);
    const dome = new THREE.Mesh(geo, mossCushionMat);
    dome.position.set(c.x, terrainHeight(c.x, c.z) - 0.015, c.z);
    dome.receiveShadow = true;
    dome.castShadow = true;
    group.add(dome);
  }

  function mossSurfaceY(x, z) {
    let y = terrainHeight(x, z);
    for (const c of cushionCenters) {
      const dx = (x - c.x) / c.rx;
      const dz = (z - c.z) / c.rz;
      const d2 = dx * dx + dz * dz;
      if (d2 < 1.0) {
        y = Math.max(y, terrainHeight(c.x, c.z) - 0.015 + c.ry * Math.sqrt(1 - d2));
      }
    }
    return y;
  }

  // Curved tapered moss tuft blade
  const tuftGeo = new THREE.ConeGeometry(0.0085, 0.055, 4, 2);
  tuftGeo.translate(0, 0.027, 0);
  const tPos = tuftGeo.attributes.position;
  for (let i = 0; i < tPos.count; i++) {
    const py = tPos.getY(i);
    tPos.setX(i, tPos.getX(i) + py * py * 2.2);
  }
  tuftGeo.computeVertexNormals();

  const mossTuftCount = 3400;
  const mossTuftMat = createSubsurfaceFoliageMaterial(
    { color: 0xffffff, roughness: 0.72 },
    sharedUniforms
  );
  const mossTufts = new THREE.InstancedMesh(tuftGeo, mossTuftMat, mossTuftCount);
  mossTufts.castShadow = true;
  mossTufts.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();
  const mossData = [];

  for (let i = 0; i < mossTuftCount; i++) {
    let mx, mz, my;
    if (i < 2950) {
      // Blanket the cushion domes & floor
      const c = cushionCenters[i % cushionCenters.length];
      const ang = rng() * Math.PI * 2;
      const rad = Math.sqrt(rng()) * 1.08;
      mx = c.x + Math.cos(ang) * c.rx * rad;
      mz = c.z + Math.sin(ang) * c.rz * rad;
      // Keep inside jar radius
      if (Math.hypot(mx, mz) > 0.96) {
        const s = 0.95 / Math.hypot(mx, mz);
        mx *= s;
        mz *= s;
      }
      my = mossSurfaceY(mx, mz);
    } else {
      // Epiphytic moss hugging the upper flank of the driftwood branch!
      const t = 0.1 + rng() * 0.72;
      const pt = hardscape.mainCurve.getPointAt(t);
      const ang = rng() * Math.PI - Math.PI * 0.5;
      mx = pt.x + Math.sin(ang) * 0.045;
      mz = pt.z + Math.cos(ang) * 0.045;
      my = pt.y + 0.032;
    }

    const baseScale = 0.6 + rng() * 0.9;
    const rx = (rng() - 0.5) * 0.45;
    const ry = rng() * Math.PI * 2;
    const rz = (rng() - 0.5) * 0.45;
    dummy.position.set(mx, my - 0.005, mz);
    dummy.rotation.set(rx, ry, rz);
    dummy.scale.set(baseScale, baseScale, baseScale);
    dummy.updateMatrix();
    mossTufts.setMatrixAt(i, dummy.matrix);
    mossData.push({ mx, my, mz, baseScale, rx, ry, rz });

    // Rich emerald to chartreuse tips
    cTmp.setHSL(0.24 + (rng() - 0.5) * 0.05, 0.58 + rng() * 0.2, 0.22 + rng() * 0.14);
    mossTufts.setColorAt(i, cTmp);
  }
  mossTufts.instanceColor.needsUpdate = true;
  group.add(mossTufts);

  // Delicate Moss Sporophyte Capsules (golden-copper nodding filaments)
  const sporoCount = 42;
  const sporoGroup = new THREE.Group();
  const stalkGeo = new THREE.CylinderGeometry(0.0022, 0.003, 0.12, 5);
  stalkGeo.translate(0, 0.06, 0);
  const capGeo = new THREE.CapsuleGeometry(0.0065, 0.014, 4, 6);
  const stalkMat = new THREE.MeshStandardMaterial({ color: 0x8b6e35, roughness: 0.55 });
  const capMat = new THREE.MeshStandardMaterial({ color: 0xc29842, roughness: 0.45 });
  for (let i = 0; i < sporoCount; i++) {
    const c = cushionCenters[i % 3];
    const ang = rng() * Math.PI * 2;
    const rad = rng() * 0.65;
    const sx = c.x + Math.cos(ang) * c.rx * rad;
    const sz = c.z + Math.sin(ang) * c.rz * rad;
    const sy = mossSurfaceY(sx, sz);
    const pivot = new THREE.Group();
    pivot.position.set(sx, sy, sz);
    pivot.rotation.z = (rng() - 0.5) * 0.25;
    const stalk = new THREE.Mesh(stalkGeo, stalkMat);
    const cap = new THREE.Mesh(capGeo, capMat);
    cap.position.set(0.006, 0.122, 0);
    cap.rotation.z = 0.75;
    pivot.add(stalk, cap);
    sporoGroup.add(pivot);
  }
  group.add(sporoGroup);

  // --- 2. Arched Woodland Ferns + Coiled Fiddlehead Croziers ---
  const fernGroup = new THREE.Group();
  group.add(fernGroup);
  const fernMat = createSubsurfaceFoliageMaterial(
    { color: 0x2f7426, roughness: 0.48 },
    sharedUniforms
  );
  const frondGeoLong = createFernFrondGeometry(0.76, 0.25, 0.38);
  const frondGeoMid = createFernFrondGeometry(0.56, 0.20, 0.29);

  const fernCrowns = [
    { x: -0.34, z: -0.28, fronds: 8, baseYaw: 0.3 },
    { x: 0.34, z: -0.10, fronds: 6, baseYaw: 1.9 },
  ];
  const fernPivots = [];

  for (const fc of fernCrowns) {
    const crown = new THREE.Group();
    crown.position.set(fc.x, mossSurfaceY(fc.x, fc.z) - 0.01, fc.z);
    fernGroup.add(crown);

    for (let i = 0; i < fc.fronds; i++) {
      const fPivot = new THREE.Group();
      const yaw = fc.baseYaw + (i / fc.fronds) * Math.PI * 2 + (rng() - 0.5) * 0.25;
      const baseTilt = 0.12 + (i % 2) * 0.18;
      fPivot.rotation.y = yaw;
      fPivot.rotation.x = baseTilt;

      const mesh = new THREE.Mesh(i % 2 === 0 ? frondGeoLong : frondGeoMid, fernMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      fPivot.add(mesh);
      crown.add(fPivot);
      fernPivots.push({ pivot: fPivot, baseTilt, phase: rng() * Math.PI * 2 });
    }

    // Coiled young fiddlehead croziers in center of crown
    for (let f = 0; f < 2; f++) {
      const crozierPts = [];
      for (let k = 0; k <= 14; k++) {
        const u = k / 14;
        if (u < 0.65) {
          crozierPts.push(new THREE.Vector3(0, u * 0.26, u * 0.03));
        } else {
          const spiral = (u - 0.65) / 0.35;
          const a = spiral * Math.PI * 2.1;
          const rad = 0.025 * (1 - spiral * 0.6);
          crozierPts.push(new THREE.Vector3(0, 0.17 + Math.sin(a) * rad, 0.02 + Math.cos(a) * rad));
        }
      }
      const cGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(crozierPts), 16, 0.008, 6, false);
      const crozier = new THREE.Mesh(cGeo, fernMat);
      crozier.rotation.y = rng() * Math.PI * 2;
      crozier.castShadow = true;
      crown.add(crozier);
    }
  }

  // --- 3. Centerpiece Fittonia albivenis (Nerve Plant) with Turgor Wilting ---
  const fittoniaGroup = new THREE.Group();
  group.add(fittoniaGroup);
  const fittoniaMat = createSubsurfaceFoliageMaterial(
    {
      map: textures.fittoniaMap,
      normalMap: textures.fittoniaNormal,
      normalScale: new THREE.Vector2(0.8, 0.8),
      roughness: 0.36,
    },
    sharedUniforms
  );
  const stemMat = new THREE.MeshStandardMaterial({ color: 0x3b6e32, roughness: 0.6 });
  const fitLeafGeo = createFittoniaLeafGeometry();

  const fitRosettes = [
    { x: -0.02, z: 0.06, scale: 1.05, leaves: 9 },
    { x: -0.22, z: 0.22, scale: 0.82, leaves: 7 },
    { x: 0.18, z: 0.24, scale: 0.78, leaves: 6 },
  ];
  const fitLeaves = [];

  for (const r of fitRosettes) {
    const rGroup = new THREE.Group();
    rGroup.position.set(r.x, mossSurfaceY(r.x, r.z) - 0.01, r.z);
    fittoniaGroup.add(rGroup);

    for (let i = 0; i < r.leaves; i++) {
      const tier = Math.floor(i / 4);
      const yaw = i * 2.39996 + rng() * 0.2; // golden angle phyllotaxis!
      const stemH = (0.08 + tier * 0.065) * r.scale;
      const basePitch = 0.22 + tier * 0.18;

      const node = new THREE.Group();
      node.position.y = stemH;
      node.rotation.y = yaw;

      // Tiny petiole stem
      const petiole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.007, 0.009, stemH + 0.03, 5),
        stemMat
      );
      petiole.position.y = -stemH * 0.5;
      rGroup.add(petiole);

      const leafPivot = new THREE.Group();
      leafPivot.rotation.x = basePitch;
      const lScale = r.scale * (1.1 - tier * 0.18) * (0.88 + rng() * 0.22);
      const leafMesh = new THREE.Mesh(fitLeafGeo, fittoniaMat);
      leafMesh.scale.set(lScale, lScale, lScale);
      leafMesh.castShadow = true;
      leafMesh.receiveShadow = true;

      leafPivot.add(leafMesh);
      node.add(leafPivot);
      rGroup.add(node);
      fitLeaves.push({ pivot: leafPivot, basePitch, phase: rng() * Math.PI * 2 });
    }
  }

  // --- 4. Trailing Ficus / Baby-Tears Micro-Vines along Driftwood & Rock ---
  const vineGroup = new THREE.Group();
  group.add(vineGroup);
  const vineLeafGeo = new THREE.CircleGeometry(0.038, 7);
  vineLeafGeo.rotateX(-Math.PI / 2);
  vineLeafGeo.scale(0.85, 1, 1.25);
  const vineLeafMat = createSubsurfaceFoliageMaterial(
    { color: 0x3b862c, roughness: 0.42 },
    sharedUniforms
  );

  const vinePaths = [
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.42, mossSurfaceY(-0.42, -0.25), -0.25),
      new THREE.Vector3(-0.22, 1.12, -0.10),
      new THREE.Vector3(0.06, 1.32, 0.04),
      new THREE.Vector3(0.32, 1.50, 0.14),
    ]),
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.45, mossSurfaceY(0.45, -0.15), -0.15),
      new THREE.Vector3(0.46, 1.06, -0.22),
      new THREE.Vector3(0.36, 1.09, -0.34),
    ]),
  ];

  for (const vp of vinePaths) {
    const vTube = new THREE.Mesh(
      new THREE.TubeGeometry(vp, 20, 0.0065, 5, false),
      stemMat
    );
    vineGroup.add(vTube);
    const leafPairs = 11;
    for (let i = 1; i <= leafPairs; i++) {
      const t = i / (leafPairs + 1);
      const pt = vp.getPointAt(t);
      for (const side of [-1, 1]) {
        const lf = new THREE.Mesh(vineLeafGeo, vineLeafMat);
        lf.position.set(pt.x + side * 0.022, pt.y + 0.008, pt.z + (rng() - 0.5) * 0.02);
        lf.rotation.set((rng() - 0.5) * 0.4, rng() * Math.PI * 2, side * 0.35);
        lf.castShadow = true;
        vineGroup.add(lf);
      }
    }
  }

  // --- 5. Saprotrophic Mycena Bonnet Mushrooms ---
  const mushroomGroup = new THREE.Group();
  group.add(mushroomGroup);
  const mushCapGeo = new THREE.SphereGeometry(0.024, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.58);
  const mushStemGeo = new THREE.CylinderGeometry(0.0028, 0.0042, 0.085, 6);
  mushStemGeo.translate(0, 0.0425, 0);
  const mushMat = new THREE.MeshStandardMaterial({
    color: 0xf4ebd6,
    emissive: 0x26281c,
    emissiveIntensity: 0.22,
    roughness: 0.38,
  });

  const mushSpots = [
    { x: -0.42, z: -0.26, s: 1.0 },
    { x: -0.37, z: -0.31, s: 0.72 },
    { x: -0.45, z: -0.22, s: 0.58 },
    { x: -0.18, z: -0.02, s: 0.85 },
    { x: 0.25, z: 0.14, s: 0.65 },
  ];
  for (const ms of mushSpots) {
    const mPivot = new THREE.Group();
    mPivot.position.set(ms.x, mossSurfaceY(ms.x, ms.z) - 0.005, ms.z);
    mPivot.rotation.z = (rng() - 0.5) * 0.3;
    mPivot.scale.setScalar(ms.s);
    const st = new THREE.Mesh(mushStemGeo, mushMat);
    const cp = new THREE.Mesh(mushCapGeo, mushMat);
    cp.position.y = 0.082;
    cp.castShadow = true;
    mPivot.add(st, cp);
    mushroomGroup.add(mPivot);
  }

  // --- 6. Dynamic Gossamer Surface Mold Patches (reacting visibly to moldC!) ---
  const moldCount = 65;
  const moldGeo = new THREE.IcosahedronGeometry(0.045, 2);
  const moldMat = new THREE.MeshStandardMaterial({
    color: 0xeaece2,
    roughness: 0.96,
    metalness: 0.0,
  });
  const moldMesh = new THREE.InstancedMesh(moldGeo, moldMat, moldCount);
  const moldSpots = [];
  for (let i = 0; i < moldCount; i++) {
    const ang = rng() * Math.PI * 2;
    const rad = 0.15 + Math.sqrt(rng()) * 0.78;
    const x = Math.cos(ang) * rad;
    const z = Math.sin(ang) * rad;
    const y = terrainHeight(x, z) + 0.004;
    moldSpots.push({ x, y, z, rx: 0.7 + rng() * 0.9, ry: 0.22 + rng() * 0.25, rz: 0.7 + rng() * 0.9 });
  }
  group.add(moldMesh);

  return {
    group,
    mossSurfaceY,
    update(simState, sunDirWorld, timeSec) {
      sharedUniforms.uSunDir.value.copy(sunDirWorld).normalize();
      sharedUniforms.uTime.value = timeSec;
      sharedUniforms.uHealth.value = simState.chlorophyllHealth;
      sharedUniforms.uSssStrength.value = 0.35 + Math.min(1, simState.parUmolM2S / 220) * 0.7;

      // Biomass scaling (gentle, organic)
      const fernScale = Math.max(0.55, Math.min(1.35, 0.65 + (simState.fernC / 5.4) * 0.35));
      const fitScale = Math.max(0.55, Math.min(1.35, 0.65 + (simState.fittoniaC / 4.2) * 0.35));
      const vineScale = Math.max(0.6, Math.min(1.3, 0.65 + (simState.vineC / 1.8) * 0.35));
      fernGroup.scale.setScalar(fernScale);
      fittoniaGroup.scale.setScalar(fitScale);
      vineGroup.scale.setScalar(vineScale);

      // Fittonia dramatic turgor wilting (0.1 = deeply wilted drooping leaves, 1.0 = perky horizontal/upward)
      const wilt = Math.max(0, 1.0 - simState.turgor);
      for (const fl of fitLeaves) {
        const sway = Math.sin(timeSec * 0.9 + fl.phase) * 0.014;
        fl.pivot.rotation.x = fl.basePitch + wilt * 0.92 + sway;
      }

      // Ferns gently relax fronds when dehydrated + subtle air-current sway
      for (const fp of fernPivots) {
        const sway = Math.sin(timeSec * 0.75 + fp.phase) * 0.018;
        fp.pivot.rotation.x = fp.baseTilt + wilt * 0.34 + sway;
      }

      // Moss hydration lushness & thickness
      const mossHyd = Math.min(1, simState.mossWaterG / Math.max(25, simState.mossC * 7.5));
      const mossThick = Math.max(0.6, Math.min(1.25, 0.72 + (simState.mossC / 6.1) * 0.28));
      mossCushionMat.color.setRGB(
        0.13 + (1 - mossHyd) * 0.14,
        0.34 + mossHyd * 0.08,
        0.10 + (1 - mossHyd) * 0.03
      );
      mossTufts.visible = true;
      sporoGroup.scale.y = 0.7 + mossHyd * 0.35;
      mossTufts.scale.y = mossThick;

      // Mushrooms sprout when saprotrophic mycelium & humidity thrive
      const mushFactor = Math.max(0.001, Math.min(1.2, (simState.myceliumC / 0.48) * Math.max(0, (simState.relativeHumidityPct - 74) / 22)));
      mushroomGroup.visible = mushFactor > 0.12;
      mushroomGroup.scale.setScalar(mushFactor);

      // Surface mold patches scale cleanly with moldC
      const moldVisFrac = Math.min(1.0, Math.max(0, (simState.moldC - 0.015) / 0.42));
      const activeMold = Math.round(moldVisFrac * moldCount);
      moldMesh.count = activeMold;
      moldMesh.visible = activeMold > 0;
      if (activeMold > 0) {
        const puff = 0.5 + moldVisFrac * 0.85;
        for (let i = 0; i < activeMold; i++) {
          const ms = moldSpots[i];
          dummy.position.set(ms.x, ms.y, ms.z);
          dummy.rotation.set(0, i * 1.1, 0);
          dummy.scale.set(ms.rx * puff, ms.ry * puff, ms.rz * puff);
          dummy.updateMatrix();
          moldMesh.setMatrixAt(i, dummy.matrix);
        }
        moldMesh.instanceMatrix.needsUpdate = true;
      }
    },
  };
}
