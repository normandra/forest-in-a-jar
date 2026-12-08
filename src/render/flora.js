import * as THREE from 'three';
import { terrainHeight } from './terrainAndHardscape.js';

function createRng(seed = 5150) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function createSubsurfaceFoliageMaterial(options) {
  return new THREE.MeshStandardMaterial({
    roughness: 0.44,
    metalness: 0.02,
    side: THREE.DoubleSide,
    emissive: new THREE.Color(0x1f4d14),
    emissiveIntensity: 0.16,
    ...options,
    transparent: false,
  });
}

/**
 * Generates curved 3D root tendrils dangling below a plant root-ball or moss sod clump.
 */
function buildDanglingRootsMesh(rootMat, count = 5, maxDepth = 0.20, spread = 0.09, seedOffset = 1) {
  const rng = createRng(4100 + seedOffset * 97);
  const group = new THREE.Group();
  for (let i = 0; i < count; i++) {
    const ang = (i / count) * Math.PI * 2 + rng() * 0.45;
    const pts = [];
    const depth = maxDepth * (0.55 + rng() * 0.45);
    const radialReach = spread * (0.45 + rng() * 0.65);
    for (let s = 0; s <= 4; s++) {
      const t = s / 4;
      const a = ang + Math.sin(t * 4.0 + i) * 0.35;
      const r = radialReach * t;
      pts.push(new THREE.Vector3(Math.cos(a) * r, -depth * t - 0.055, Math.sin(a) * r));
    }
    const rGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 8, 0.0032 * (0.75 + rng() * 0.4), 5, false);
    const mesh = new THREE.Mesh(rGeo, rootMat);
    mesh.castShadow = false;
    group.add(mesh);
  }
  return group;
}

function createFittoniaLeafGeometry() {
  const segX = 8;
  const segY = 12;
  const geo = new THREE.PlaneGeometry(0.19, 0.27, segX, segY);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, 0, 0.135);

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const t = Math.max(0, Math.min(1, z / 0.27));
    const widthScale = Math.sin(Math.pow(t, 0.78) * Math.PI);
    const nx = x * (0.18 + 0.92 * widthScale);
    const cup = Math.abs(nx) * 0.14;
    const arch = Math.sin(t * Math.PI) * 0.025 - Math.pow(t, 2.3) * 0.045;
    pos.setXYZ(i, nx, cup + arch, z);
  }
  geo.computeVertexNormals();
  return geo;
}

function createFernFrondGeometry(length = 0.78, width = 0.24, archHeight = 0.36) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  let vOffset = 0;

  function addQuad(p0, p1, p2, p3) {
    const e1 = new THREE.Vector3().subVectors(p1, p0);
    const e2 = new THREE.Vector3().subVectors(p2, p0);
    const cross = new THREE.Vector3().crossVectors(e1, e2);
    const n = cross.lengthSq() > 1e-10 ? cross.normalize() : new THREE.Vector3(0, 1, 0);
    for (const p of [p0, p1, p2, p3]) {
      positions.push(p.x, p.y, p.z);
      normals.push(n.x, n.y, n.z);
    }
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    indices.push(vOffset, vOffset + 1, vOffset + 2, vOffset, vOffset + 2, vOffset + 3);
    vOffset += 4;
  }

  function addTri(p0, p1, p2) {
    const e1 = new THREE.Vector3().subVectors(p1, p0);
    const e2 = new THREE.Vector3().subVectors(p2, p0);
    const cross = new THREE.Vector3().crossVectors(e1, e2);
    const n = cross.lengthSq() > 1e-10 ? cross.normalize() : new THREE.Vector3(0, 1, 0);
    for (const p of [p0, p1, p2]) {
      positions.push(p.x, p.y, p.z);
      normals.push(n.x, n.y, n.z);
    }
    uvs.push(0, 0, 1, 0, 0.5, 1);
    indices.push(vOffset, vOffset + 1, vOffset + 2);
    vOffset += 3;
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
      addTri(midA, midB, tip);
    }
  }

  for (let i = 0; i < 12; i++) {
    const p0 = curve.getPointAt(i / 12);
    const p1 = curve.getPointAt((i + 1) / 12);
    const w0 = 0.007 * (1 - (i / 12) * 0.65);
    const w1 = 0.007 * (1 - ((i + 1) / 12) * 0.65);
    addQuad(
      new THREE.Vector3(p0.x - w0, p0.y, p0.z),
      new THREE.Vector3(p0.x + w0, p0.y, p0.z),
      new THREE.Vector3(p1.x + w1, p1.y, p1.z),
      new THREE.Vector3(p1.x - w1, p1.y, p1.z)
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

function createFallenLeafGeometry() {
  const geo = new THREE.PlaneGeometry(0.052, 0.088, 4, 6);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const u = x / 0.026; // -1..1
    const v = z / 0.044; // -1..1
    const taper = Math.max(0.14, Math.cos(v * Math.PI * 0.45));
    const nx = x * taper;
    const cup = (u * u) * 0.0055 + Math.sin(v * Math.PI) * 0.0045 - (v * v) * 0.0065;
    pos.setXYZ(i, nx, cup, z);
  }
  geo.computeVertexNormals();
  return geo;
}

function createFiddleheadGeometry() {
  const pts = [
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0.055, 0.002),
    new THREE.Vector3(0, 0.105, 0.008),
  ];
  const turns = 1.35;
  const spiralSteps = 10;
  for (let k = 0; k <= spiralSteps; k++) {
    const t = k / spiralSteps;
    const theta = t * Math.PI * 2 * turns;
    const rad = 0.022 * (1 - t * 0.77);
    pts.push(
      new THREE.Vector3(
        0,
        0.118 + Math.sin(theta) * rad,
        0.022 - Math.cos(theta) * rad
      )
    );
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  const tubSegs = 22;
  const radSegs = 5;
  const geo = new THREE.TubeGeometry(curve, tubSegs, 0.0046, radSegs, false);
  const pos = geo.attributes.position;
  const ringVerts = radSegs + 1;
  for (let ring = 0; ring <= tubSegs; ring++) {
    const t = ring / tubSegs;
    const center = curve.getPointAt(t);
    const taper = 1.0 - 0.62 * Math.pow(t, 1.35);
    const startIdx = ring * ringVerts;
    for (let j = 0; j < ringVerts; j++) {
      const idx = startIdx + j;
      if (idx >= pos.count) break;
      const vx = pos.getX(idx) - center.x;
      const vy = pos.getY(idx) - center.y;
      const vz = pos.getZ(idx) - center.z;
      pos.setXYZ(idx, center.x + vx * taper, center.y + vy * taper, center.z + vz * taper);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds unified world-space botanical flora:
 * - 16 live physical moss sod-chunks (with root-wad base, velvet tufts, sporophytes, mushrooms, & bound 3D moss_01 fronds)
 * - Live rooted woodland ferns & calathea/fittonia with dangling 3D roots (anchored while buried, uprooting on pour/poke/smash)
 * - Trailing micro-vines attached directly to live driftwood
 */
export function buildFlora(worldRoot, textures, hardscape) {
  const group = new THREE.Group();
  worldRoot.add(group);
  const rng = createRng(2027);

  const rootMat = new THREE.MeshStandardMaterial({ color: 0x5a4630, roughness: 0.90, metalness: 0.01 });

  // --- 1. 30 Live Discrete Cohesive Moss Sod-Chunks (asymmetrical organic shorelines + front glass pillows + monolith collar) ---
  const chunkSpecs = [
    { x: -0.44, z: -0.28, r: 0.17 },
    { x: -0.28, z: -0.14, r: 0.17 },
    { x: -0.46, z: -0.08, r: 0.15 },
    { x: -0.18, z: -0.34, r: 0.16 },
    { x: -0.24, z: 0.24, r: 0.16 },
    { x: -0.10, z: 0.40, r: 0.16 },
    { x: -0.34, z: 0.42, r: 0.14 },
    { x: 0.06, z: 0.28, r: 0.15 },
    { x: 0.26, z: 0.12, r: 0.16 },
    { x: 0.44, z: 0.18, r: 0.16 },
    { x: 0.34, z: 0.32, r: 0.14 },
    { x: 0.48, z: -0.02, r: 0.15 },
    { x: -0.02, z: -0.46, r: 0.16 },
    { x: 0.14, z: -0.38, r: 0.15 },
    { x: 0.18, z: -0.54, r: 0.14 },
    { x: 0.04, z: -0.16, r: 0.15 },
    { x: -0.68, z: -0.22, r: 0.18 },
    { x: -0.66, z: 0.16, r: 0.17 },
    { x: -0.48, z: 0.56, r: 0.16 },
    { x: -0.44, z: -0.58, r: 0.17 },
    { x: 0.58, z: -0.46, r: 0.17 },
    { x: 0.68, z: -0.14, r: 0.16 },
    { x: 0.12, z: 0.14, r: 0.16 },
    { x: -0.02, z: 0.16, r: 0.15 },
    { x: -0.64, z: 0.48, r: 0.17 },
    { x: -0.34, z: 0.68, r: 0.17 },
    { x: -0.04, z: 0.72, r: 0.16 },
    { x: 0.28, z: 0.66, r: 0.17 },
    { x: 0.58, z: 0.46, r: 0.17 },
    { x: 0.72, z: 0.18, r: 0.16 },
  ];

  const peatMat = new THREE.MeshStandardMaterial({
    color: 0x1b140d,
    map: textures.floorMap,
    normalMap: textures.floorNormal,
    normalScale: new THREE.Vector2(1.4, 1.4),
    roughness: 0.97,
    metalness: 0.0,
    envMapIntensity: 0.42,
  });

  const tuftGeo = new THREE.ConeGeometry(0.0068, 0.028, 4, 1);
  tuftGeo.translate(0, 0.014, 0);
  const mossTuftMat = createSubsurfaceFoliageMaterial({ color: 0xffffff, roughness: 0.80 });
  const stalkCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.005, 0.085, 0.002),
    new THREE.Vector3(0.015, 0.155, 0.004),
  ]);
  const stalkGeo = new THREE.TubeGeometry(stalkCurve, 7, 0.0014, 4, false);
  const capGeo = new THREE.CapsuleGeometry(0.0036, 0.0078, 4, 6);
  const stalkMat = new THREE.MeshStandardMaterial({ color: 0x9c7238, roughness: 0.52 });
  const capMat = new THREE.MeshStandardMaterial({
    color: 0xd8a846,
    emissive: 0x3b2608,
    emissiveIntensity: 0.14,
    roughness: 0.40,
  });
  const mushCapGeo = new THREE.SphereGeometry(0.020, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.58);
  const mushStemGeo = new THREE.CylinderGeometry(0.0024, 0.0038, 0.072, 5);
  mushStemGeo.translate(0, 0.036, 0);
  const mushMat = new THREE.MeshStandardMaterial({
    color: 0xf4ebd6,
    emissive: 0x26281c,
    emissiveIntensity: 0.04,
    roughness: 0.38,
  });

  const mossChunks = [];
  const propItems = [];
  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();
  const fallenLeafGeo = createFallenLeafGeometry();
  const fallenLeafMats = [0x6b4321, 0x7d4e26, 0x56381c, 0x8a5b2c].map(
    (col) =>
      new THREE.MeshStandardMaterial({
        color: col,
        roughness: 0.56,
        metalness: 0.0,
        side: THREE.DoubleSide,
        envMapIntensity: 0.55,
      })
  );
  const fiddleGeo = createFiddleheadGeometry();
  const fiddleMat = createSubsurfaceFoliageMaterial({
    color: 0xaee64a,
    roughness: 0.44,
    emissive: new THREE.Color(0x3a7412),
    emissiveIntensity: 0.28,
  });
  const dewGeo = new THREE.SphereGeometry(0.0038, 10, 8);
  const dewUniforms = {
    uSunDir: { value: new THREE.Vector3(0.45, 0.78, 0.35).normalize() },
    uDewVis: { value: 0.75 },
  };
  const dewMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    uniforms: dewUniforms,
    vertexShader: `
      varying vec3 vNormalW;
      varying vec3 vViewDirW;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDirW = normalize(cameraPosition - worldPos.xyz + vec3(1e-5));
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDir;
      uniform float uDewVis;
      varying vec3 vNormalW;
      varying vec3 vViewDirW;
      void main() {
        vec3 N = normalize(vNormalW + vec3(1e-5));
        vec3 V = normalize(vViewDirW + vec3(1e-5));
        vec3 L = normalize(uSunDir + vec3(1e-5));
        float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
        float fresnel = pow(max(0.0001, 1.0 - ndv), 2.6) * 0.42;
        float lowerCaustic = smoothstep(-0.10, -0.78, N.y) * 0.65;
        vec3 H = normalize(L + V);
        float spec = pow(max(0.0001, dot(N, H)), 160.0) * 1.45;
        vec3 body = mix(vec3(0.05, 0.14, 0.08), vec3(0.76, 0.94, 0.86), clamp(fresnel + lowerCaustic * 0.7, 0.0, 1.0));
        vec3 col = body + vec3(1.0, 0.99, 0.94) * spec;
        float alpha = clamp((fresnel * 0.32 + lowerCaustic * 0.28 + spec * 0.90) * uDewVis, 0.0, 0.88);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  for (let ci = 0; ci < chunkSpecs.length; ci++) {
    const cs = chunkSpecs[ci];
    const chunk = new THREE.Group();
    const cy = terrainHeight(cs.x, cs.z) - 0.032;
    chunk.position.set(cs.x, cy, cs.z);
    group.add(chunk);

    // Smooth compact peat root-wad nestled deeply under the moss canopy (zero flat disc edge)
    const padGeo = new THREE.SphereGeometry(cs.r * 0.34, 10, 7);
    padGeo.scale(1.0, 0.42, 1.0);
    const pad = new THREE.Mesh(padGeo, peatMat);
    pad.position.y = -0.025;
    pad.castShadow = true;
    pad.receiveShadow = true;
    chunk.add(pad);

    // Short dangling peat root fibers beneath each sod chunk
    const cRoots = buildDanglingRootsMesh(rootMat, 4, 0.08, cs.r * 0.48, ci + 1);
    cRoots.position.y = -0.025;
    chunk.add(cRoots);

    // Velvet gametophyte sprigs attached cleanly on upper surface of the sod chunk
    const sprigCount = 95;
    const sprigs = new THREE.InstancedMesh(tuftGeo, mossTuftMat, sprigCount);
    sprigs.receiveShadow = true;
    for (let i = 0; i < sprigCount; i++) {
      const a = rng() * Math.PI * 2;
      const rr = Math.sqrt(rng()) * cs.r * 0.88;
      const sx = Math.cos(a) * rr;
      const sz = Math.sin(a) * rr;
      const sy = Math.max(0.0, (1 - rr / (cs.r * 1.15)) * cs.r * 0.24);
      dummy.position.set(sx, sy, sz);
      dummy.rotation.set((rng() - 0.5) * 0.28, rng() * Math.PI * 2, (rng() - 0.5) * 0.28);
      dummy.scale.setScalar(0.65 + rng() * 0.85);
      dummy.updateMatrix();
      sprigs.setMatrixAt(i, dummy.matrix);
      cTmp.setHSL(0.28 + (rng() - 0.5) * 0.05, 0.58 + rng() * 0.2, 0.13 + rng() * 0.13);
      sprigs.setColorAt(i, cTmp);
    }
    sprigs.instanceColor.needsUpdate = true;
    chunk.add(sprigs);

    // 2-3 hair-thin arched sporophyte stalks & nodding golden capsules (skip center rosette zone)
    if (ci !== 7 && ci !== 15) {
      const stalkCount = ci % 3 === 0 ? 3 : 2;
      const baseY = cs.r * 0.44;
      for (let s = 0; s < stalkCount; s++) {
        const a = rng() * Math.PI * 2;
        const rr = 0.025 + rng() * cs.r * 0.52;
        const sx = Math.cos(a) * rr;
        const sz = Math.sin(a) * rr;
        const yaw = rng() * Math.PI * 2;
        const sc = 0.95 + rng() * 0.42;
        const st = new THREE.Mesh(stalkGeo, stalkMat);
        st.position.set(sx, baseY, sz);
        st.rotation.y = yaw;
        st.scale.setScalar(sc);
        const cp = new THREE.Mesh(capGeo, capMat);
        cp.position.set(
          sx + Math.cos(yaw) * 0.015 * sc,
          baseY + 0.155 * sc,
          sz - Math.sin(yaw) * 0.015 * sc
        );
        cp.rotation.y = yaw;
        cp.rotation.z = -0.62;
        cp.scale.setScalar(sc);
        chunk.add(st, cp);
      }
    }

    // Delicate Mycena fairy-bonnet mushroom clusters attached to shaded live moss sod chunks
    if (ci === 4 || ci === 10) {
      const mycenaSpecs = [
        { ox: -0.020, oz: 0.012, sc: 0.68, rz: 0.16 },
        { ox: 0.004, oz: -0.008, sc: 0.95, rz: -0.05 },
        { ox: 0.024, oz: 0.016, sc: 0.55, rz: -0.18 },
      ];
      for (const ms of mycenaSpecs) {
        const stemH = 0.072 * ms.sc;
        const mSt = new THREE.Mesh(mushStemGeo, mushMat);
        mSt.scale.set(ms.sc, ms.sc, ms.sc);
        mSt.position.set(ms.ox, cs.r * 0.42, ms.oz);
        mSt.rotation.z = ms.rz;
        const mCp = new THREE.Mesh(mushCapGeo, mushMat);
        mCp.scale.setScalar(ms.sc);
        mCp.position.set(
          ms.ox - Math.sin(ms.rz) * stemH,
          cs.r * 0.42 + Math.cos(ms.rz) * stemH,
          ms.oz
        );
        mCp.rotation.z = ms.rz * 0.85;
        mCp.castShadow = true;
        chunk.add(mSt, mCp);
      }
    } else if (ci === 0 || ci === 8) {
      const mSt = new THREE.Mesh(mushStemGeo, mushMat);
      mSt.scale.setScalar(0.85);
      mSt.position.set(0.02, cs.r * 0.42, -0.02);
      const mCp = new THREE.Mesh(mushCapGeo, mushMat);
      mCp.scale.setScalar(0.85);
      mCp.position.set(0.02, cs.r * 0.42 + 0.072 * 0.85, -0.02);
      mCp.castShadow = true;
      chunk.add(mSt, mCp);
    }

    // Unfurling woodland fern fiddlehead croziers attached directly to live moss sod chunks
    if (ci === 4 || ci === 7 || ci === 9 || ci === 23) {
      const fidCount = ci === 7 || ci === 23 ? 2 : 1;
      for (let fi = 0; fi < fidCount; fi++) {
        const fa = rng() * Math.PI * 2;
        const fr = 0.015 + rng() * cs.r * 0.28;
        const fid = new THREE.Mesh(fiddleGeo, fiddleMat);
        fid.position.set(Math.cos(fa) * fr, cs.r * 0.18, Math.sin(fa) * fr);
        fid.rotation.set(0.12 + rng() * 0.12, rng() * Math.PI * 2, (rng() - 0.5) * 0.18);
        fid.scale.setScalar(0.85 + rng() * 0.30);
        fid.castShadow = true;
        fid.receiveShadow = true;
        chunk.add(fid);
      }
    }

    // Curled dried fallen woodland leaves bound physically to live moss sod-chunks
    if (ci % 2 === 0 || ci === 5 || ci === 11) {
      const leafCount = ci % 4 === 0 ? 2 : 1;
      for (let li = 0; li < leafCount; li++) {
        const la = rng() * Math.PI * 2;
        const lr = 0.02 + rng() * cs.r * 0.45;
        const leaf = new THREE.Mesh(
          fallenLeafGeo,
          fallenLeafMats[(ci + li) % fallenLeafMats.length]
        );
        leaf.position.set(
          Math.cos(la) * lr,
          cs.r * (0.20 + rng() * 0.06),
          Math.sin(la) * lr
        );
        leaf.rotation.set(
          (rng() - 0.5) * 0.34,
          rng() * Math.PI * 2,
          (rng() - 0.5) * 0.34
        );
        leaf.scale.setScalar(0.65 + rng() * 0.45);
        leaf.castShadow = true;
        leaf.receiveShadow = true;
        chunk.add(leaf);
      }
    }

    // Sparkling micro-dew droplets clinging onto physical moss tips
    if (ci % 2 === 1 || ci === 4 || ci === 10) {
      const dewCount = 2 + (ci % 2);
      for (let di = 0; di < dewCount; di++) {
        const da = rng() * Math.PI * 2;
        const dr = 0.01 + rng() * cs.r * 0.42;
        const bead = new THREE.Mesh(dewGeo, dewMat);
        bead.position.set(
          Math.cos(da) * dr,
          cs.r * (0.28 + rng() * 0.07),
          Math.sin(da) * dr
        );
        bead.scale.setScalar(0.65 + rng() * 0.55);
        bead.renderOrder = 2;
        chunk.add(bead);
      }
    }

    const id = `moss_chunk_${ci}`;
    mossChunks.push({ id, obj: chunk, sprigs, origPos: chunk.position.clone(), origQuat: chunk.quaternion.clone(), r: cs.r });
    propItems.push({
      id,
      kind: 'moss',
      obj: chunk,
      radius: 0.125,
      spheres: [{ ox: 0, oy: 0.115, oz: 0, r: 0.125 }],
      mass: 0.20,
      origLocalPos: chunk.position.clone(),
      origLocalQuat: chunk.quaternion.clone(),
      buriedRadius: 0.26,
    });
  }

  function mossSurfaceY(x, z) {
    let bestY = terrainHeight(x, z);
    for (const mc of mossChunks) {
      const d = Math.hypot(x - mc.obj.position.x, z - mc.obj.position.z);
      if (d < mc.r * 1.15) {
        bestY = Math.max(bestY, mc.obj.position.y + mc.r * 0.34 * (1 - d / (mc.r * 1.2)));
      }
    }
    return bestY;
  }

  // --- 2. Rooted Woodland Ferns (live root-balls, hidden when CC0 ferns load) ---
  const fernGroup = new THREE.Group();
  group.add(fernGroup);
  const fernMat = createSubsurfaceFoliageMaterial({ color: 0x22641e, roughness: 0.46 });
  const frondGeoLong = createFernFrondGeometry(0.58, 0.21, 0.34);
  const frondGeoMid = createFernFrondGeometry(0.46, 0.18, 0.27);
  const frondGeoSmall = createFernFrondGeometry(0.34, 0.14, 0.20);

  const fernCrowns = [
    { x: -0.26, z: -0.22, fronds: 8, baseYaw: 0.3 },
    { x: 0.26, z: -0.08, fronds: 7, baseYaw: 1.9 },
    { x: -0.02, z: -0.34, fronds: 6, baseYaw: 0.9 },
  ];
  const fernPivots = [];

  for (let ci = 0; ci < fernCrowns.length; ci++) {
    const fc = fernCrowns[ci];
    const crown = new THREE.Group();
    crown.position.set(fc.x, mossSurfaceY(fc.x, fc.z) - 0.01, fc.z);
    fernGroup.add(crown);
    crown.add(buildDanglingRootsMesh(rootMat, 5, 0.20, 0.11, 20 + ci));

    for (let i = 0; i < fc.fronds; i++) {
      const fPivot = new THREE.Group();
      const yaw = fc.baseYaw + (i / fc.fronds) * Math.PI * 2 + (rng() - 0.5) * 0.25;
      const baseTilt = 0.12 + (i % 2) * 0.18;
      fPivot.rotation.y = yaw;
      fPivot.rotation.x = baseTilt;
      const fGeo = i % 3 === 0 ? frondGeoLong : i % 3 === 1 ? frondGeoMid : frondGeoSmall;
      const mesh = new THREE.Mesh(fGeo, fernMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      fPivot.add(mesh);
      crown.add(fPivot);
      fernPivots.push({ pivot: fPivot, baseTilt, yaw, phase: rng() * Math.PI * 2 });
    }
    propItems.push({
      id: `proc_fern_${ci}`,
      kind: 'fern',
      obj: crown,
      radius: 0.14,
      mass: 0.26,
      origLocalPos: crown.position.clone(),
      origLocalQuat: crown.quaternion.clone(),
    });
  }

  // --- 3. Rooted Fittonia albivenis Rosettes (hidden when CC0 Calathea load) ---
  const fittoniaGroup = new THREE.Group();
  group.add(fittoniaGroup);
  const fittoniaMat = createSubsurfaceFoliageMaterial({
    map: textures.fittoniaMap,
    normalMap: textures.fittoniaNormal,
    normalScale: new THREE.Vector2(0.8, 0.8),
    roughness: 0.36,
  });
  const stemMat = new THREE.MeshStandardMaterial({ color: 0x3b6e32, roughness: 0.6 });
  const fitLeafGeo = createFittoniaLeafGeometry();

  const fitRosettes = [
    { x: -0.02, z: 0.06, scale: 1.12, leaves: 11 },
    { x: -0.34, z: 0.30, scale: 0.92, leaves: 8 },
    { x: 0.18, z: 0.24, scale: 0.82, leaves: 7 },
  ];
  const fitLeaves = [];
  const fitGroups = [];

  for (let ri = 0; ri < fitRosettes.length; ri++) {
    const r = fitRosettes[ri];
    const rGroup = new THREE.Group();
    const fitDepth = ri === 1 ? 0.012 : 0.095;
    rGroup.position.set(r.x, terrainHeight(r.x, r.z) - fitDepth, r.z);
    fittoniaGroup.add(rGroup);
    fitGroups.push(rGroup);
    rGroup.add(buildDanglingRootsMesh(rootMat, 4, 0.17, 0.09, 40 + ri));

    for (let i = 0; i < r.leaves; i++) {
      const tier = Math.floor(i / 4);
      const yaw = i * 2.39996 + rng() * 0.2;
      const stemH = (0.08 + tier * 0.065) * r.scale;
      const basePitch = 0.22 + tier * 0.18;

      const node = new THREE.Group();
      node.position.y = stemH;
      node.rotation.y = yaw;

      const petiole = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.009, stemH + 0.03, 5), stemMat);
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
      fitLeaves.push({ pivot: leafPivot, basePitch, yaw, phase: rng() * Math.PI * 2 });
    }
    propItems.push({
      id: `proc_fit_${ri}`,
      kind: 'calathea',
      obj: rGroup,
      radius: 0.08,
      mass: 0.22,
      origLocalPos: rGroup.position.clone(),
      origLocalQuat: rGroup.quaternion.clone(),
    });
  }

  // --- 4. Trailing Micro-Vine clinging directly onto Driftwood Branch ---
  const vineGroup = new THREE.Group();
  const vineLeafGeo = new THREE.CircleGeometry(0.035, 7);
  vineLeafGeo.rotateX(-Math.PI / 2);
  vineLeafGeo.scale(0.85, 1, 1.25);
  const vineLeafMat = createSubsurfaceFoliageMaterial({ color: 0x3b862c, roughness: 0.42 });

  const vLocalPath = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.26, -0.14, -0.15),
    new THREE.Vector3(-0.04, 0.04, 0.01),
    new THREE.Vector3(0.18, 0.22, 0.14),
    new THREE.Vector3(0.42, 0.36, 0.24),
  ]);
  const vTube = new THREE.Mesh(new THREE.TubeGeometry(vLocalPath, 18, 0.0065, 5, false), stemMat);
  vineGroup.add(vTube);
  const vineLeafInst = new THREE.InstancedMesh(vineLeafGeo, vineLeafMat, 22);
  vineLeafInst.castShadow = true;
  let vlIdx = 0;
  for (let i = 1; i <= 11; i++) {
    const t = i / 12;
    const pt = vLocalPath.getPointAt(t);
    for (const side of [-1, 1]) {
      dummy.position.set(pt.x + side * 0.022, pt.y + 0.008, pt.z + (rng() - 0.5) * 0.02);
      dummy.rotation.set((rng() - 0.5) * 0.4, rng() * Math.PI * 2, side * 0.35);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      vineLeafInst.setMatrixAt(vlIdx++, dummy.matrix);
    }
  }
  vineGroup.add(vineLeafInst);
  if (hardscape.proceduralWood) {
    hardscape.proceduralWood.add(vineGroup);
  } else {
    group.add(vineGroup);
  }

  // --- 5. Surface Mold Dust Overlay (tracked across mossChunks) ---
  const moldCount = 48;
  const moldGeo = new THREE.IcosahedronGeometry(0.038, 1);
  const moldMat = new THREE.MeshStandardMaterial({ color: 0xeaece2, roughness: 0.96, metalness: 0.0 });
  const moldMesh = new THREE.InstancedMesh(moldGeo, moldMat, moldCount);
  moldMesh.frustumCulled = false;
  const moldBindings = [];
  for (let i = 0; i < moldCount; i++) {
    const mc = mossChunks[i % mossChunks.length];
    const ang = rng() * Math.PI * 2;
    const rr = rng() * mc.r * 0.72;
    moldBindings.push({
      chunk: mc.obj,
      lx: Math.cos(ang) * rr,
      ly: mc.r * 0.25,
      lz: Math.sin(ang) * rr,
      rx: 0.7 + rng() * 0.7,
      ry: 0.22 + rng() * 0.2,
      rz: 0.7 + rng() * 0.7,
    });
  }
  group.add(moldMesh);

  const foliageMats = [mossTuftMat, fernMat, fittoniaMat, vineLeafMat];
  const healthyEmit = new THREE.Color(0x215216);
  const chloroticEmit = new THREE.Color(0x3a3b12);
  const photoFernGroup = new THREE.Group();
  const photoCalatheaGroup = new THREE.Group();
  const photoMossGroup = new THREE.Group();
  group.add(photoFernGroup, photoCalatheaGroup, photoMossGroup);
  const photoFernPivots = [];
  const photoCalatheaPivots = [];
  const photoMossBindings = []; // { inst, items: [{ chunkIdx, localMat }] }
  const photoFoliageMats = [];
  const sssUniforms = {
    uSssSunDir: { value: new THREE.Vector3(0.45, 0.78, 0.35).normalize() },
    uSssStrength: { value: 0.42 },
  };
  let swayX = 0;
  let swayVelX = 0;
  let swayZ = 0;
  let swayVelZ = 0;
  const tmpChunkMat = new THREE.Matrix4();
  const tmpWorldMat = new THREE.Matrix4();
  const tmpPos = new THREE.Vector3();

  return {
    group,
    mossSurfaceY,
    mossChunks,
    propItems,
    vineGroup,
    photoFernGroup,
    photoCalatheaGroup,
    photoMossGroup,
    sssUniforms,
    buildDanglingRootsMesh: (count, maxDepth, spread, seedOffset) =>
      buildDanglingRootsMesh(rootMat, count, maxDepth, spread, seedOffset),

    attachVinesToWood(woodRoot) {
      if (!woodRoot) return;
      vineGroup.position.set(0.05, 0.22, 0.0);
      vineGroup.rotation.set(0.25, 0.4, -0.3);
      woodRoot.add(vineGroup);
    },

    registerPhotogrammetryFlora({ ferns = null, calathea = null, mossBindings = null, materials = null } = {}) {
      if (ferns && ferns.length > 0) {
        photoFernPivots.length = 0;
        photoFernGroup.clear();
        for (let fi = 0; fi < ferns.length; fi++) {
          const f = ferns[fi];
          f.root.add(buildDanglingRootsMesh(rootMat, 5, 0.22, 0.12, 100 + fi));
          photoFernGroup.add(f.root);
          photoFernPivots.push(f);
        }
        fernGroup.visible = false;
      }
      if (calathea && calathea.length > 0) {
        photoCalatheaPivots.length = 0;
        photoCalatheaGroup.clear();
        for (let ci = 0; ci < calathea.length; ci++) {
          const c = calathea[ci];
          c.root.add(buildDanglingRootsMesh(rootMat, 5, 0.20, 0.11, 200 + ci));
          photoCalatheaGroup.add(c.root);
          photoCalatheaPivots.push(c);
        }
        // Keep Fittonia rosette #1 visible as vivid veined foreground accent beside CC0 Calathea
        for (let fi = 0; fi < fitGroups.length; fi++) {
          fitGroups[fi].visible = fi === 1;
        }
      }
      if (mossBindings && mossBindings.length > 0) {
        photoMossBindings.length = 0;
        photoMossGroup.clear();
        for (const mc of mossChunks) {
          if (mc.sprigs) mc.sprigs.visible = false;
        }
        for (const mb of mossBindings) {
          mb.inst.frustumCulled = false;
          photoMossGroup.add(mb.inst);
          photoMossBindings.push(mb);
        }
      }
      if (materials && materials.length > 0) {
        for (const mat of materials) {
          if (mat && !photoFoliageMats.some((e) => e.mat === mat)) {
            photoFoliageMats.push({
              mat,
              baseRoughness: typeof mat.roughness === 'number' ? mat.roughness : 0.6,
            });
          }
        }
      }
    },

    update(simState, sunDirWorld, timeSec, _ecology = null, physState = null, dtReal = 0.016) {
      const dtPhys = Math.min(0.05, Math.max(0.001, dtReal));
      if (physState && physState.localAccel) {
        const ax = Math.max(-18, Math.min(18, physState.localAccel.x));
        const az = Math.max(-18, Math.min(18, physState.localAccel.z));
        const fx = -ax * 0.042 - 28.0 * swayX - 4.2 * swayVelX;
        const fz = -az * 0.042 - 28.0 * swayZ - 4.2 * swayVelZ;
        swayVelX += fx * dtPhys;
        swayVelZ += fz * dtPhys;
        swayX = Math.max(-0.24, Math.min(0.24, swayX + swayVelX * dtPhys));
        swayZ = Math.max(-0.24, Math.min(0.24, swayZ + swayVelZ * dtPhys));
      } else {
        swayVelX *= 0.85;
        swayVelZ *= 0.85;
        swayX *= 0.9;
        swayZ *= 0.9;
      }

      const parFactor = Math.min(1, simState.parUmolM2S / 220);
      dewUniforms.uDewVis.value = Math.max(0.08, Math.min(1.0, (simState.relativeHumidityPct - 55) / 45));
      if (sunDirWorld && sunDirWorld.lengthSq() > 1e-6) {
        dewUniforms.uSunDir.value.copy(sunDirWorld).normalize();
      }
      const emitStrength = 0.05 + parFactor * 0.24;
      const healthMix = Math.max(0, Math.min(1, (0.85 - simState.chlorophyllHealth) * 1.8));
      if (sunDirWorld && sunDirWorld.lengthSq() > 1e-6) {
        sssUniforms.uSssSunDir.value.copy(sunDirWorld).normalize();
      }
      sssUniforms.uSssStrength.value = (0.14 + parFactor * 0.48) * (1.0 - healthMix * 0.35);
      for (const m of foliageMats) {
        m.emissive.copy(healthyEmit).lerp(chloroticEmit, healthMix);
        m.emissiveIntensity = emitStrength;
      }

      const wilt = Math.max(0, 1.0 - simState.turgor);
      for (const fl of fitLeaves) {
        const sway = Math.sin(timeSec * 0.9 + fl.phase) * 0.014;
        const inertial = (swayZ * Math.cos(fl.yaw) - swayX * Math.sin(fl.yaw)) * 0.55;
        fl.pivot.rotation.x = fl.basePitch + wilt * 0.92 + sway + inertial;
        fl.pivot.rotation.z = (swayX * Math.cos(fl.yaw) + swayZ * Math.sin(fl.yaw)) * 0.35;
      }
      for (const pc of photoCalatheaPivots) {
        const sway = Math.sin(timeSec * 0.85 + pc.phase) * 0.012;
        const inertial = (swayZ * Math.cos(pc.yaw) - swayX * Math.sin(pc.yaw)) * 0.55;
        pc.pivot.rotation.x = pc.basePitch + wilt * 0.36 + sway + inertial;
        pc.pivot.rotation.z = (swayX * Math.cos(pc.yaw) + swayZ * Math.sin(pc.yaw)) * 0.38;
      }
      for (const fp of fernPivots) {
        const sway = Math.sin(timeSec * 0.75 + fp.phase) * 0.018;
        const inertial = (swayZ * Math.cos(fp.yaw) - swayX * Math.sin(fp.yaw)) * 0.92;
        fp.pivot.rotation.x = fp.baseTilt + wilt * 0.34 + sway + inertial;
        fp.pivot.rotation.z = (swayX * Math.cos(fp.yaw) + swayZ * Math.sin(fp.yaw)) * 0.52;
      }
      for (const pf of photoFernPivots) {
        const sway = Math.sin(timeSec * 0.72 + pf.phase) * 0.016;
        const inertial = (swayZ * Math.cos(pf.yaw) - swayX * Math.sin(pf.yaw)) * 0.85;
        pf.pivot.rotation.x = pf.baseTilt + wilt * 0.25 + sway + inertial;
        pf.pivot.rotation.z = (swayX * Math.cos(pf.yaw) + swayZ * Math.sin(pf.yaw)) * 0.45;
      }

      if (photoFoliageMats.length > 0) {
        const humWet = Math.min(1, Math.max(0, (simState.relativeHumidityPct - 45) / 55));
        for (const entry of photoFoliageMats) {
          entry.mat.roughness = Math.max(0.32, entry.baseRoughness * (1 - humWet * 0.22));
          entry.mat.emissive.copy(healthyEmit).lerp(chloroticEmit, healthMix);
          entry.mat.emissiveIntensity = emitStrength * 0.10;
        }
      }

      // Sync all 3D photogrammetry moss_01 fronds directly to their live mossChunk rigid bodies!
      if (photoMossBindings.length > 0) {
        for (const binding of photoMossBindings) {
          const inst = binding.inst;
          const items = binding.items;
          for (let i = 0; i < items.length; i++) {
            const it = items[i];
            const chunkObj = mossChunks[it.chunkIdx].obj;
            tmpChunkMat.compose(chunkObj.position, chunkObj.quaternion, chunkObj.scale);
            tmpWorldMat.multiplyMatrices(tmpChunkMat, it.localMat);
            inst.setMatrixAt(i, tmpWorldMat);
          }
          inst.instanceMatrix.needsUpdate = true;
        }
      }

      // Mold spots follow their host mossChunk positions
      const moldVisFrac = Math.min(1.0, Math.max(0, (simState.moldC - 0.015) / 0.42));
      const activeMold = Math.round(moldVisFrac * moldCount);
      moldMesh.count = activeMold;
      moldMesh.visible = activeMold > 0;
      if (activeMold > 0) {
        const puffBase = 0.45 + moldVisFrac * 0.85;
        for (let i = 0; i < activeMold; i++) {
          const mb = moldBindings[i];
          tmpPos.set(mb.lx, mb.ly, mb.lz).applyQuaternion(mb.chunk.quaternion).add(mb.chunk.position);
          dummy.position.copy(tmpPos);
          dummy.quaternion.copy(mb.chunk.quaternion);
          dummy.scale.set(mb.rx * puffBase, mb.ry * puffBase, mb.rz * puffBase);
          dummy.updateMatrix();
          moldMesh.setMatrixAt(i, dummy.matrix);
        }
        moldMesh.instanceMatrix.needsUpdate = true;
      }
    },
  };
}
