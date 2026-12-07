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
 * Creates a clean standard botanical foliage material with backlit chlorophyll glow
 * (safe across all WebGL2/mobile GPUs without fragile onBeforeCompile shader patching).
 */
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
    const t = Math.max(0, Math.min(1, z / 0.27));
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

  // --- 1. Displaced Lumpy Dark-Peat Moss Mounds + ~3,800 Velvety Gametophyte Sprigs + Sporophytes ---
  const mossCushionMat = new THREE.MeshStandardMaterial({
    color: 0x162211,
    map: textures.floorMap,
    normalMap: textures.floorNormal,
    normalScale: new THREE.Vector2(1.4, 1.4),
    roughness: 0.97,
    metalness: 0.0,
    envMapIntensity: 0.45,
  });
  const cushionCenters = [
    { x: -0.34, z: -0.22, rx: 0.46, ry: 0.115, rz: 0.38 },
    { x: -0.18, z: 0.34, rx: 0.36, ry: 0.088, rz: 0.30 },
    { x: 0.36, z: 0.16, rx: 0.34, ry: 0.092, rz: 0.31 },
    { x: 0.06, z: -0.44, rx: 0.32, ry: 0.082, rz: 0.27 },
  ];

  const mossCushionGroup = new THREE.Group();
  group.add(mossCushionGroup);
  for (let ci = 0; ci < cushionCenters.length; ci++) {
    const c = cushionCenters[ci];
    const geo = new THREE.SphereGeometry(1, 48, 20, 0, Math.PI * 2, 0, Math.PI * 0.52);
    geo.scale(c.rx * 0.78, c.ry * 0.92, c.rz * 0.78);
    const pos = geo.attributes.position;
    for (let k = 0; k < pos.count; k++) {
      const px = pos.getX(k);
      const py = pos.getY(k);
      const pz = pos.getZ(k);
      const ang = Math.atan2(pz, px);
      const lobe = 1.0 + 0.14 * Math.sin(ang * 3 + ci * 1.7) + 0.08 * Math.cos(ang * 5 - ci * 1.1);
      const lump =
        0.014 * Math.sin(px * 18.0 + ci) * Math.cos(pz * 18.0 - ci) +
        0.008 * Math.sin((px + pz) * 32.0);
      pos.setXYZ(k, px * lobe, Math.max(0, py + lump * Math.min(1, py * 12)), pz * lobe);
    }
    geo.computeVertexNormals();
    const dome = new THREE.Mesh(geo, mossCushionMat);
    dome.position.set(c.x, terrainHeight(c.x, c.z) - 0.044, c.z);
    dome.receiveShadow = true;
    dome.castShadow = true;
    mossCushionGroup.add(dome);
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

  // Shorter, finer velvety moss sprig (blends into dense emerald velvet carpet instead of thick mint pyramids)
  const tuftGeo = new THREE.ConeGeometry(0.0072, 0.030, 5, 2);
  tuftGeo.translate(0, 0.015, 0);
  const tPos = tuftGeo.attributes.position;
  for (let i = 0; i < tPos.count; i++) {
    const py = tPos.getY(i);
    tPos.setX(i, tPos.getX(i) + py * py * 3.2);
  }
  tuftGeo.computeVertexNormals();

  const mossTuftCount = 3800;
  const mossTuftMat = createSubsurfaceFoliageMaterial(
    { color: 0xffffff, roughness: 0.80 }
  );
  const mossTufts = new THREE.InstancedMesh(tuftGeo, mossTuftMat, mossTuftCount);
  mossTufts.castShadow = false;
  mossTufts.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();

  for (let i = 0; i < mossTuftCount; i++) {
    let mx, mz, my;
    if (i < 3300) {
      const c = cushionCenters[i % cushionCenters.length];
      const ang = rng() * Math.PI * 2;
      const rad = Math.sqrt(rng()) * 1.06;
      mx = c.x + Math.cos(ang) * c.rx * rad;
      mz = c.z + Math.sin(ang) * c.rz * rad;
      if (Math.hypot(mx, mz) > 0.94) {
        const s = 0.93 / Math.hypot(mx, mz);
        mx *= s;
        mz *= s;
      }
      my = mossSurfaceY(mx, mz);
    } else {
      // Epiphytic moss hugging the gnarled bogwood trunk & fork
      const useFork = i > 3620;
      const curveRef = useFork ? hardscape.twigCurve : hardscape.mainCurve;
      const t = 0.08 + rng() * 0.74;
      const pt = curveRef.getPointAt(t);
      const ang = rng() * Math.PI - Math.PI * 0.5;
      mx = pt.x + Math.sin(ang) * 0.042;
      mz = pt.z + Math.cos(ang) * 0.042;
      my = pt.y + 0.026;
    }

    const baseScale = 0.65 + rng() * 0.85;
    const rx = (rng() - 0.5) * 0.55;
    const ry = rng() * Math.PI * 2;
    const rz = (rng() - 0.5) * 0.55;
    dummy.position.set(mx, my - 0.004, mz);
    dummy.rotation.set(rx, ry, rz);
    dummy.scale.set(baseScale, baseScale, baseScale);
    dummy.updateMatrix();
    mossTufts.setMatrixAt(i, dummy.matrix);

    // Deep forest emerald & lush jade moss palette (much richer than pale chartreuse)
    cTmp.setHSL(0.28 + (rng() - 0.5) * 0.06, 0.58 + rng() * 0.2, 0.13 + rng() * 0.13);
    mossTufts.setColorAt(i, cTmp);
  }
  mossTufts.instanceColor.needsUpdate = true;
  group.add(mossTufts);

  // Delicate Moss Sporophyte Capsules (kept outside Fittonia rosettes so stalks never pierce leaves)
  const sporoCount = 42;
  const sporoGroup = new THREE.Group();
  const stalkGeo = new THREE.CylinderGeometry(0.0020, 0.0028, 0.11, 5);
  stalkGeo.translate(0, 0.055, 0);
  const capGeo = new THREE.CapsuleGeometry(0.006, 0.013, 4, 6);
  const stalkMat = new THREE.MeshStandardMaterial({ color: 0x8b6e35, roughness: 0.55 });
  const capMat = new THREE.MeshStandardMaterial({ color: 0xc29842, roughness: 0.45 });
  const stalkInst = new THREE.InstancedMesh(stalkGeo, stalkMat, sporoCount);
  const capInst = new THREE.InstancedMesh(capGeo, capMat, sporoCount);
  const capDummy = new THREE.Object3D();
  const fitCenters = [
    [-0.02, 0.06],
    [-0.22, 0.22],
    [0.18, 0.24],
  ];
  for (let i = 0; i < sporoCount; i++) {
    let sx = 0, sz = 0;
    for (let attempt = 0; attempt < 12; attempt++) {
      const c = cushionCenters[(i + attempt) % 3];
      const ang = rng() * Math.PI * 2;
      const rad = 0.25 + rng() * 0.55;
      sx = c.x + Math.cos(ang) * c.rx * rad;
      sz = c.z + Math.sin(ang) * c.rz * rad;
      const nearFit = fitCenters.some(([fx, fz]) => Math.hypot(sx - fx, sz - fz) < 0.24);
      if (!nearFit && Math.hypot(sx, sz) < 0.85) break;
    }
    const sy = mossSurfaceY(sx, sz);
    const tiltZ = (rng() - 0.5) * 0.25;
    dummy.position.set(sx, sy, sz);
    dummy.rotation.set(0, 0, tiltZ);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    stalkInst.setMatrixAt(i, dummy.matrix);

    capDummy.position.set(sx - Math.sin(tiltZ) * 0.112, sy + Math.cos(tiltZ) * 0.112, sz);
    capDummy.rotation.set(0, 0, tiltZ + 0.75);
    capDummy.scale.setScalar(1);
    capDummy.updateMatrix();
    capInst.setMatrixAt(i, capDummy.matrix);
  }
  sporoGroup.add(stalkInst, capInst);
  group.add(sporoGroup);

  // --- 2. Arched Woodland Ferns (3 staggered crowns, 22 fronds sized cleanly inside 1.07 glass radius) ---
  const fernGroup = new THREE.Group();
  group.add(fernGroup);
  const fernMat = createSubsurfaceFoliageMaterial(
    { color: 0x22641e, roughness: 0.46 }
  );
  const frondGeoLong = createFernFrondGeometry(0.58, 0.21, 0.34);
  const frondGeoMid = createFernFrondGeometry(0.46, 0.18, 0.27);
  const frondGeoSmall = createFernFrondGeometry(0.34, 0.14, 0.20);

  const fernCrowns = [
    { x: -0.26, z: -0.22, fronds: 9, baseYaw: 0.3 },
    { x: 0.26, z: -0.08, fronds: 7, baseYaw: 1.9 },
    { x: -0.02, z: -0.34, fronds: 6, baseYaw: 0.9 },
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

      const fGeo = i % 3 === 0 ? frondGeoLong : i % 3 === 1 ? frondGeoMid : frondGeoSmall;
      const mesh = new THREE.Mesh(fGeo, fernMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      fPivot.add(mesh);
      crown.add(fPivot);
      fernPivots.push({ pivot: fPivot, baseTilt, yaw, phase: rng() * Math.PI * 2 });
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
    }
  );
  const stemMat = new THREE.MeshStandardMaterial({ color: 0x3b6e32, roughness: 0.6 });
  const fitLeafGeo = createFittoniaLeafGeometry();

  const fitRosettes = [
    { x: -0.02, z: 0.06, scale: 1.12, leaves: 11 },
    { x: -0.22, z: 0.22, scale: 0.88, leaves: 8 },
    { x: 0.18, z: 0.24, scale: 0.82, leaves: 7 },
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
      fitLeaves.push({ pivot: leafPivot, basePitch, yaw, phase: rng() * Math.PI * 2 });
    }
  }

  // --- 4. Trailing Ficus / Baby-Tears Micro-Vines along Driftwood & Rock ---
  const vineGroup = new THREE.Group();
  group.add(vineGroup);
  const vineLeafGeo = new THREE.CircleGeometry(0.038, 7);
  vineLeafGeo.rotateX(-Math.PI / 2);
  vineLeafGeo.scale(0.85, 1, 1.25);
  const vineLeafMat = createSubsurfaceFoliageMaterial(
    { color: 0x3b862c, roughness: 0.42 }
  );

  const vinePaths = [
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.42, mossSurfaceY(-0.42, -0.25), -0.25),
      new THREE.Vector3(-0.22, 1.14, -0.10),
      new THREE.Vector3(0.06, 1.35, 0.04),
      new THREE.Vector3(0.32, 1.54, 0.14),
    ]),
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.45, mossSurfaceY(0.45, -0.15), -0.15),
      new THREE.Vector3(0.48, 1.08, -0.22),
      new THREE.Vector3(0.36, 1.11, -0.34),
    ]),
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.46, mossSurfaceY(-0.46, 0.14), 0.14),
      new THREE.Vector3(-0.52, 1.01, 0.23),
      new THREE.Vector3(-0.42, 0.99, 0.34),
      new THREE.Vector3(-0.30, mossSurfaceY(-0.30, 0.38) + 0.02, 0.38),
    ]),
  ];

  // Broadleaf Peperomia / Pilea groundcover (18 leaves -> 1 InstancedMesh)
  const pepMat = createSubsurfaceFoliageMaterial({ color: 0x2a7644, roughness: 0.32 });
  const pepGeo = new THREE.SphereGeometry(0.036, 10, 6);
  pepGeo.scale(1.0, 0.22, 1.15);
  const pepClusters = [
    { x: 0.27, z: -0.02 },
    { x: -0.40, z: 0.36 },
    { x: 0.06, z: 0.38 },
  ];
  const pepMesh = new THREE.InstancedMesh(pepGeo, pepMat, pepClusters.length * 6);
  pepMesh.castShadow = true;
  let pepIdx = 0;
  for (const pc of pepClusters) {
    const py = mossSurfaceY(pc.x, pc.z);
    for (let k = 0; k < 6; k++) {
      const ang = k * 1.05 + rng() * 0.4;
      const rad = 0.02 + rng() * 0.05;
      dummy.position.set(pc.x + Math.cos(ang) * rad, py + 0.02 + rng() * 0.035, pc.z + Math.sin(ang) * rad);
      dummy.rotation.set((rng() - 0.5) * 0.4, ang, (rng() - 0.5) * 0.4);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      pepMesh.setMatrixAt(pepIdx++, dummy.matrix);
    }
  }
  vineGroup.add(pepMesh);

  // Trailing micro-vine stems + 66 leaves consolidated into 1 InstancedMesh!
  const leafPairs = 11;
  const vineLeafInst = new THREE.InstancedMesh(vineLeafGeo, vineLeafMat, vinePaths.length * leafPairs * 2);
  vineLeafInst.castShadow = true;
  let vlIdx = 0;
  for (const vp of vinePaths) {
    const vTube = new THREE.Mesh(
      new THREE.TubeGeometry(vp, 20, 0.0065, 5, false),
      stemMat
    );
    vineGroup.add(vTube);
    for (let i = 1; i <= leafPairs; i++) {
      const t = i / (leafPairs + 1);
      const pt = vp.getPointAt(t);
      for (const side of [-1, 1]) {
        dummy.position.set(pt.x + side * 0.022, pt.y + 0.008, pt.z + (rng() - 0.5) * 0.02);
        dummy.rotation.set((rng() - 0.5) * 0.4, rng() * Math.PI * 2, side * 0.35);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        vineLeafInst.setMatrixAt(vlIdx++, dummy.matrix);
      }
    }
  }
  vineGroup.add(vineLeafInst);

  // --- 5. Saprotrophic Mycena Bonnet Mushrooms (5 stems + 5 caps -> 2 InstancedMeshes) ---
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
  const mushStemInst = new THREE.InstancedMesh(mushStemGeo, mushMat, mushSpots.length);
  const mushCapInst = new THREE.InstancedMesh(mushCapGeo, mushMat, mushSpots.length);
  mushCapInst.castShadow = true;
  for (let i = 0; i < mushSpots.length; i++) {
    const ms = mushSpots[i];
    const my = mossSurfaceY(ms.x, ms.z) - 0.005;
    const rotZ = (rng() - 0.5) * 0.3;
    dummy.position.set(ms.x, my, ms.z);
    dummy.rotation.set(0, 0, rotZ);
    dummy.scale.setScalar(ms.s);
    dummy.updateMatrix();
    mushStemInst.setMatrixAt(i, dummy.matrix);

    capDummy.position.set(ms.x - Math.sin(rotZ) * 0.082 * ms.s, my + Math.cos(rotZ) * 0.082 * ms.s, ms.z);
    capDummy.rotation.set(0, 0, rotZ);
    capDummy.scale.setScalar(ms.s);
    capDummy.updateMatrix();
    mushCapInst.setMatrixAt(i, capDummy.matrix);
  }
  mushroomGroup.add(mushStemInst, mushCapInst);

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

  const foliageMats = [mossCushionMat, mossTuftMat, fernMat, fittoniaMat, vineLeafMat, pepMat];
  const healthyEmit = new THREE.Color(0x215216);
  const chloroticEmit = new THREE.Color(0x3a3b12);
  const photoFernGroup = new THREE.Group();
  const photoCalatheaGroup = new THREE.Group();
  const photoMossGroup = new THREE.Group();
  group.add(photoFernGroup, photoCalatheaGroup, photoMossGroup);
  const photoFernPivots = [];
  const photoCalatheaPivots = [];
  const photoFoliageMats = [];
  const detachableFlora = [];
  let swayX = 0;
  let swayZ = 0;
  let swayVelX = 0;
  let swayVelZ = 0;

  return {
    group,
    mossSurfaceY,
    mossCushionGroup,
    sporoGroup,
    photoMossGroup,
    mossTufts,
    vineGroup,
    pepMesh,
    mushroomGroup,
    moldMesh,
    detachableFlora,
    registerPhotogrammetryFlora({ ferns = null, calathea = null, mossMeshes = null, materials = null } = {}) {
      if (ferns && ferns.length > 0) {
        photoFernPivots.length = 0;
        photoFernGroup.clear();
        for (const f of ferns) {
          photoFernGroup.add(f.root);
          photoFernPivots.push(f);
          detachableFlora.push({
            id: f.id || `fern_${detachableFlora.length}`,
            obj: f.root,
            parent: photoFernGroup,
            origPos: f.root.position.clone(),
            origQuat: f.root.quaternion.clone(),
            radius: 0.16,
            mass: 0.25,
          });
        }
        fernGroup.visible = false;
      }
      if (calathea && calathea.length > 0) {
        photoCalatheaPivots.length = 0;
        photoCalatheaGroup.clear();
        for (const c of calathea) {
          photoCalatheaGroup.add(c.root);
          photoCalatheaPivots.push(c);
          detachableFlora.push({
            id: c.id || `calathea_${detachableFlora.length}`,
            obj: c.root,
            parent: photoCalatheaGroup,
            origPos: c.root.position.clone(),
            origQuat: c.root.quaternion.clone(),
            radius: 0.14,
            mass: 0.22,
          });
        }
        fittoniaGroup.visible = false;
      }
      if (mossMeshes && mossMeshes.length > 0) {
        photoMossGroup.clear();
        for (const m of mossMeshes) {
          photoMossGroup.add(m);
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
    update(simState, sunDirWorld, timeSec, ecology = null, physState = null, dtReal = 0.016) {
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
      const emitStrength = 0.05 + parFactor * 0.24;
      const healthMix = Math.max(0, Math.min(1, (0.85 - simState.chlorophyllHealth) * 1.8));
      for (const m of foliageMats) {
        m.emissive.copy(healthyEmit).lerp(chloroticEmit, healthMix);
        m.emissiveIntensity = emitStrength;
      }

      // Biomass scaling (gentle, organic)
      const fernScale = Math.max(0.55, Math.min(1.35, 0.65 + (simState.fernC / 5.4) * 0.35));
      const fitScale = Math.max(0.55, Math.min(1.35, 0.65 + (simState.fittoniaC / 4.2) * 0.35));
      const vineScale = Math.max(0.6, Math.min(1.3, 0.65 + (simState.vineC / 1.8) * 0.35));
      fernGroup.scale.setScalar(fernScale);
      fittoniaGroup.scale.setScalar(fitScale);
      photoFernGroup.scale.setScalar(fernScale);
      photoCalatheaGroup.scale.setScalar(fitScale);
      vineGroup.scale.setScalar(vineScale);

      // Fittonia dramatic turgor wilting + inertial jar acceleration flex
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

      // Ferns gently relax fronds when dehydrated + inertial spring sway from jar shaking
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

      // Moss hydration lushness & thickness (deep dark Icelandic peat base under micro-sprigs + 3D moss_01)
      const mossHyd = Math.min(1, simState.mossWaterG / Math.max(25, simState.mossC * 7.5));
      const mossThick = Math.max(0.6, Math.min(1.25, 0.72 + (simState.mossC / 6.1) * 0.28));
      mossCushionMat.color.setRGB(
        0.06 + (1 - mossHyd) * 0.03,
        0.10 + mossHyd * 0.04,
        0.045
      );
      sporoGroup.scale.y = 0.7 + mossHyd * 0.35;
      mossTufts.scale.y = mossThick;
      photoMossGroup.scale.y = mossThick;

      // Dynamic wetness sheen & subtle health tint across scanned photogrammetry foliage
      if (photoFoliageMats.length > 0) {
        const humWet = Math.min(1, Math.max(0, (simState.relativeHumidityPct - 45) / 55));
        for (const entry of photoFoliageMats) {
          entry.mat.roughness = Math.max(0.14, entry.baseRoughness * (1 - humWet * 0.38));
          entry.mat.emissive.copy(healthyEmit).lerp(chloroticEmit, healthMix);
          entry.mat.emissiveIntensity = emitStrength * 0.10;
        }
      }

      // Mushrooms sprout when saprotrophic mycelium & humidity thrive
      const mushFactor = Math.max(0.001, Math.min(1.2, (simState.myceliumC / 0.48) * Math.max(0, (simState.relativeHumidityPct - 74) / 22)));
      mushroomGroup.visible = mushFactor > 0.12;
      mushroomGroup.scale.setScalar(mushFactor);

      // Spatial surface mold patches sample ecology.patchMold directly so springtail grazing is visibly localized!
      const moldVisFrac = Math.min(1.0, Math.max(0, (simState.moldC - 0.015) / 0.42));
      const activeMold = Math.round(moldVisFrac * moldCount);
      moldMesh.count = activeMold;
      moldMesh.visible = activeMold > 0;
      if (activeMold > 0) {
        const puffBase = 0.45 + moldVisFrac * 0.85;
        for (let i = 0; i < activeMold; i++) {
          const ms = moldSpots[i];
          let localBoost = 1.0;
          if (ecology) {
            const pIdx = ecology.coordToPatch(ms.x * 0.1, ms.z * 0.1);
            const avgPatch = Math.max(1e-6, simState.moldC / 280);
            localBoost = Math.max(0.2, Math.min(1.6, ecology.patchMold[pIdx] / avgPatch));
          }
          const puff = puffBase * localBoost;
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
