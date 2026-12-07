import * as THREE from 'three';

function createRng(seed = 777) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Shared organic forest floor elevation function (in Three.js scene units: 1 unit = 10 cm).
 * Sculpted terraced relief: raised rear moss ridge sloping down to foreground stone basin,
 * with organic perimeter undulation so soil never reads as a flat disc or cylinder ring.
 */
export function terrainHeight(x, z) {
  const r = Math.hypot(x, z);
  const edgeFade = Math.max(0, 1 - Math.pow(Math.min(1, r / 1.06), 2.8));
  const rimWave =
    0.022 * Math.sin(Math.atan2(z, x) * 5.0 + 0.6) +
    0.012 * Math.cos(Math.atan2(z, x) * 9.0 - 0.4);
  const terrace =
    0.165 * Math.exp(-((x + 0.30) * (x + 0.30) + (z + 0.36) * (z + 0.36)) / 0.34) +
    0.105 * Math.exp(-((x - 0.36) * (x - 0.36) + (z + 0.20) * (z + 0.20)) / 0.26) -
    0.055 * Math.exp(-((x - 0.14) * (x - 0.14) + (z - 0.42) * (z - 0.42)) / 0.22);
  const micro =
    0.024 * Math.sin(x * 5.4 + 0.4) * Math.cos(z * 5.0 - 0.3) +
    0.015 * Math.sin((x + z) * 9.4) +
    0.009 * Math.cos(x * 16.0 - z * 14.0);
  return 0.85 + rimWave * (0.4 + 0.6 * (r / 1.065)) + (terrace + micro) * edgeFade;
}

export function buildTerrainAndHardscape(scene, textures) {
  const group = new THREE.Group();
  scene.add(group);
  const soilVolumeGroup = new THREE.Group();
  group.add(soilVolumeGroup);
  const rng = createRng(1402);

  // 1. Upper Stratified Charcoal + Humus Soil Cylinder (y = 0.29 to terrainHeight perimeter)
  const strataHeight = 0.58;
  const strataCenterY = 0.29 + strataHeight * 0.5;
  const strataGeo = new THREE.CylinderGeometry(1.064, 1.058, strataHeight, 72, 18, true);
  const sPos = strataGeo.attributes.position;
  for (let i = 0; i < sPos.count; i++) {
    const vx = sPos.getX(i);
    const vy = sPos.getY(i);
    const vz = sPos.getZ(i);
    const vNorm = Math.min(1, Math.max(0, (vy / strataHeight) + 0.5));
    const rad = Math.hypot(vx, vz) || 1;
    const ang = Math.atan2(vz, vx);
    const topTargetY = terrainHeight((vx / rad) * 1.064, (vz / rad) * 1.064);
    const remappedY = 0.29 + vNorm * (topTargetY - 0.29);
    const clodBump =
      (1 - Math.abs(vNorm - 0.5) * 1.6) *
      (0.0055 * Math.sin(ang * 14.0 + vNorm * 11.0) + 0.0035 * Math.cos(ang * 29.0 - vNorm * 19.0));
    const newR = rad + clodBump;
    sPos.setXYZ(i, (vx / rad) * newR, remappedY - strataCenterY, (vz / rad) * newR);
  }
  strataGeo.computeVertexNormals();
  const sCol = new Float32Array(sPos.count * 3);
  sCol.fill(1.0);
  strataGeo.setAttribute('color', new THREE.BufferAttribute(sCol, 3));

  const strataMat = new THREE.MeshStandardMaterial({
    map: textures.strataMap,
    normalMap: textures.strataNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.90,
    metalness: 0.02,
    vertexColors: true,
    color: new THREE.Color(0xffffff),
  });
  const strataWall = new THREE.Mesh(strataGeo, strataMat);
  strataWall.position.y = strataCenterY;
  strataWall.rotation.y = Math.PI;
  strataWall.receiveShadow = true;
  soilVolumeGroup.add(strataWall);

  // Dark wet inner core behind LECA drainage zone (r = 0.96, y = 0.065..0.295)
  const lecaCore = new THREE.Mesh(
    new THREE.CylinderGeometry(0.96, 0.955, 0.23, 48, 1, false),
    new THREE.MeshStandardMaterial({ color: 0x211610, roughness: 0.75, metalness: 0.02 })
  );
  lecaCore.position.y = 0.065 + 0.115;
  soilVolumeGroup.add(lecaCore);

  // Bottom dark clay disc closing the base cleanly
  const baseDisc = new THREE.Mesh(
    new THREE.CircleGeometry(1.058, 48),
    new THREE.MeshStandardMaterial({ color: 0x1b1410, roughness: 0.95, side: THREE.DoubleSide })
  );
  baseDisc.rotation.x = Math.PI / 2;
  baseDisc.position.y = 0.065;
  soilVolumeGroup.add(baseDisc);

  // 2. Dense Multi-Tone 3D LECA Expanded Clay Drainage Pebbles packed cleanly between core (0.96) and glass (1.07)
  const lecaCount = 640;
  const lecaGeo = new THREE.DodecahedronGeometry(0.029, 1);
  const lecaMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    normalMap: textures.floorNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.84,
    metalness: 0.02,
  });
  const lecaMesh = new THREE.InstancedMesh(lecaGeo, lecaMat, lecaCount);
  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();
  for (let i = 0; i < lecaCount; i++) {
    const ang = (i / lecaCount) * Math.PI * 2 * 7 + rng() * 0.25;
    const rad = 0.965 + rng() * 0.072;
    const py = 0.076 + rng() * 0.208;
    dummy.position.set(Math.cos(ang) * rad, py, Math.sin(ang) * rad);
    dummy.rotation.set(rng() * Math.PI, rng() * Math.PI, rng() * Math.PI);
    const sx = 0.78 + rng() * 0.45;
    const sy = 0.68 + rng() * 0.40;
    const sz = 0.78 + rng() * 0.45;
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    lecaMesh.setMatrixAt(i, dummy.matrix);
    const wetDark = py < 0.17 ? 0.68 : 1.0;
    cTmp.setHSL(0.025 + rng() * 0.032, 0.42 + rng() * 0.22, (0.11 + rng() * 0.14) * wetDark);
    lecaMesh.setColorAt(i, cTmp);
  }
  lecaMesh.instanceColor.needsUpdate = true;
  soilVolumeGroup.add(lecaMesh);

  // 2B. Organic 3D Charcoal Chunks + Subterranean Soil Clods + Branching Rootlets pressed inside glass wall
  const charWallCount = 240;
  const charWallGeo = new THREE.IcosahedronGeometry(0.013, 1);
  const charWallMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.96, metalness: 0.03 });
  const charcoalWallMesh = new THREE.InstancedMesh(charWallGeo, charWallMat, charWallCount);
  for (let i = 0; i < charWallCount; i++) {
    const ang = rng() * Math.PI * 2;
    const rad = 1.035 + rng() * 0.022;
    const cy = 0.285 + rng() * 0.092;
    dummy.position.set(Math.cos(ang) * rad, cy, Math.sin(ang) * rad);
    dummy.rotation.set(rng() * Math.PI, rng() * Math.PI, rng() * Math.PI);
    dummy.scale.set(0.75 + rng() * 0.75, 0.50 + rng() * 0.55, 0.75 + rng() * 0.75);
    dummy.updateMatrix();
    charcoalWallMesh.setMatrixAt(i, dummy.matrix);
    cTmp.setHSL(0.58, 0.05, 0.025 + rng() * 0.035);
    charcoalWallMesh.setColorAt(i, cTmp);
  }
  charcoalWallMesh.instanceColor.needsUpdate = true;
  soilVolumeGroup.add(charcoalWallMesh);

  const wallClodCount = 380;
  const wallClodGeo = new THREE.IcosahedronGeometry(0.013, 1);
  const wallClodMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.97, metalness: 0.01 });
  const wallClodMesh = new THREE.InstancedMesh(wallClodGeo, wallClodMat, wallClodCount);
  for (let i = 0; i < wallClodCount; i++) {
    const ang = rng() * Math.PI * 2;
    const rad = 1.042 + rng() * 0.016;
    const cy = 0.39 + rng() * 0.42;
    dummy.position.set(Math.cos(ang) * rad, cy, Math.sin(ang) * rad);
    dummy.rotation.set(rng() * Math.PI, rng() * Math.PI, rng() * Math.PI);
    const isTinyFlecks = rng() < 0.05;
    if (isTinyFlecks) {
      dummy.scale.setScalar(0.38 + rng() * 0.28);
      cTmp.setHSL(0.10, 0.12, 0.44 + rng() * 0.10);
    } else {
      const s = 0.60 + rng() * 0.75;
      dummy.scale.set(s * 1.15, s * 0.65, s);
      cTmp.setHSL(0.07 + rng() * 0.025, 0.34 + rng() * 0.14, 0.045 + rng() * 0.055);
    }
    dummy.updateMatrix();
    wallClodMesh.setMatrixAt(i, dummy.matrix);
    wallClodMesh.setColorAt(i, cTmp);
  }
  wallClodMesh.instanceColor.needsUpdate = true;
  soilVolumeGroup.add(wallClodMesh);

  const rootsGroup = new THREE.Group();
  const rootMat = new THREE.MeshStandardMaterial({ color: 0xa68d67, roughness: 0.88, metalness: 0.01 });
  for (let i = 0; i < 20; i++) {
    const startAng = rng() * Math.PI * 2;
    const startY = 0.58 + rng() * 0.24;
    const pts = [];
    for (let k = 0; k <= 5; k++) {
      const t = k / 5;
      const a = startAng + Math.sin(t * 4.5 + i) * 0.22 + (i % 2 === 0 ? 0.18 : -0.18) * t;
      const py = startY - t * (0.18 + rng() * 0.16);
      const pr = 1.052 + (rng() - 0.5) * 0.004;
      pts.push(new THREE.Vector3(Math.cos(a) * pr, Math.max(0.37, py), Math.sin(a) * pr));
    }
    const rGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, 0.0045 + rng() * 0.0035, 5, false);
    const rMesh = new THREE.Mesh(rGeo, rootMat);
    rootsGroup.add(rMesh);
  }
  soilVolumeGroup.add(rootsGroup);

  // 3. Sculpted High-Res Organic Forest Floor Top Surface (segR=48, segA=96)
  const segR = 48;
  const segA = 96;
  const topGeo = new THREE.BufferGeometry();
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let ir = 0; ir <= segR; ir++) {
    const frac = ir / segR;
    const rad = frac * 1.064;
    for (let ia = 0; ia <= segA; ia++) {
      const ang = (ia / segA) * Math.PI * 2;
      const x = Math.cos(ang) * rad;
      const z = Math.sin(ang) * rad;
      const y = terrainHeight(x, z);
      positions.push(x, y, z);
      uvs.push(x * 0.5 + 0.5, z * 0.5 + 0.5);
    }
  }
  const stride = segA + 1;
  for (let ir = 0; ir < segR; ir++) {
    for (let ia = 0; ia < segA; ia++) {
      const a = ir * stride + ia;
      const b = a + 1;
      const c = (ir + 1) * stride + ia;
      const d = c + 1;
      // CCW winding from +Y: (b - a) x (c - a) = (+theta) x (+r) -> +Y upward normal!
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }
  topGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  topGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  topGeo.setAttribute('uv2', new THREE.Float32BufferAttribute(uvs, 2));
  topGeo.setIndex(indices);
  topGeo.computeVertexNormals();
  // Average normals across the angular wraparound seam (ia = 0 / segA) and center pole (ir = 0)
  const normAttr = topGeo.attributes.normal;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (let ia = 0; ia <= segA; ia++) {
    cx += normAttr.getX(ia);
    cy += normAttr.getY(ia);
    cz += normAttr.getZ(ia);
  }
  const cLen = Math.hypot(cx, cy, cz) || 1;
  for (let ia = 0; ia <= segA; ia++) {
    normAttr.setXYZ(ia, cx / cLen, cy / cLen, cz / cLen);
  }
  for (let ir = 1; ir <= segR; ir++) {
    const i0 = ir * stride;
    const i1 = ir * stride + segA;
    const nx = normAttr.getX(i0) + normAttr.getX(i1);
    const ny = normAttr.getY(i0) + normAttr.getY(i1);
    const nz = normAttr.getZ(i0) + normAttr.getZ(i1);
    const nLen = Math.hypot(nx, ny, nz) || 1;
    normAttr.setXYZ(i0, nx / nLen, ny / nLen, nz / nLen);
    normAttr.setXYZ(i1, nx / nLen, ny / nLen, nz / nLen);
  }
  normAttr.needsUpdate = true;

  const floorMat = new THREE.MeshStandardMaterial({
    map: textures.floorMap,
    normalMap: textures.floorNormal,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughness: 0.90,
    metalness: 0.02,
    color: new THREE.Color(0xffffff),
  });
  const floorMesh = new THREE.Mesh(topGeo, floorMat);
  floorMesh.receiveShadow = true;
  soilVolumeGroup.add(floorMesh);

  // 4. 3D Coarse Granular Soil Substrate (2,400 multi-scale rounded organic humus clods, peat, bark & sand)
  const dirtCount = 2400;
  const dirtGeo = new THREE.IcosahedronGeometry(0.011, 1);
  const dirtMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.95,
    metalness: 0.01,
  });
  const dirtMesh = new THREE.InstancedMesh(dirtGeo, dirtMat, dirtCount);
  dirtMesh.castShadow = true;
  dirtMesh.receiveShadow = true;
  const dirtMeta = [];

  for (let i = 0; i < dirtCount; i++) {
    const isRimCrumbs = i >= 2100;
    let dx, dz, dy;
    if (isRimCrumbs) {
      const ang = rng() * Math.PI * 2;
      const rad = 0.95 + rng() * 0.068;
      dx = Math.cos(ang) * rad;
      dz = Math.sin(ang) * rad;
      dy = terrainHeight(dx, dz) + 0.003;
    } else {
      const ang = rng() * Math.PI * 2;
      const rad = 0.04 + Math.sqrt(rng()) * 0.96;
      dx = Math.cos(ang) * rad;
      dz = Math.sin(ang) * rad;
      dy = terrainHeight(dx, dz) + 0.003 + rng() * 0.006;
    }

    dummy.position.set(dx, dy, dz);
    dummy.rotation.set(rng() * Math.PI, rng() * Math.PI, rng() * Math.PI);
    const kindRoll = rng();
    const clumpBoost = kindRoll < 0.18 ? 1.35 : 1.0;
    let sx = (0.55 + rng() * 0.85) * clumpBoost;
    let sy = (0.42 + rng() * 0.62) * clumpBoost;
    let sz = (0.55 + rng() * 0.85) * clumpBoost;
    const baseColor = new THREE.Color();

    if (kindRoll < 0.72) {
      baseColor.setHSL(0.07 + rng() * 0.025, 0.34 + rng() * 0.14, 0.045 + rng() * 0.065);
    } else if (kindRoll < 0.86) {
      sx *= 1.45;
      sy *= 0.42;
      baseColor.setHSL(0.065 + rng() * 0.02, 0.36 + rng() * 0.14, 0.11 + rng() * 0.07);
    } else if (kindRoll < 0.96) {
      sx *= 0.90;
      baseColor.setHSL(0.6, 0.04, 0.03 + rng() * 0.04);
    } else {
      sx *= 0.48;
      sy *= 0.48;
      sz *= 0.48;
      baseColor.setHSL(0.1, 0.10, 0.45 + rng() * 0.12);
    }

    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    dirtMesh.setMatrixAt(i, dummy.matrix);
    dirtMesh.setColorAt(i, baseColor);
    dirtMeta.push({ yNorm: Math.min(1, Math.max(0, (dy - 0.72) / 0.25)), baseColor, isPerlite: kindRoll >= 0.94 });
  }
  dirtMesh.instanceColor.needsUpdate = true;
  soilVolumeGroup.add(dirtMesh);

  // 5. Layered Slate / River Stones nestled into the terrain
  const stoneMat = new THREE.MeshStandardMaterial({
    map: textures.stoneMap,
    normalMap: textures.stoneNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.72,
    metalness: 0.06,
  });

  function createBoulder(rx, ry, rz, seedOffset) {
    const geo = new THREE.IcosahedronGeometry(1, 3);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const n =
        0.18 * Math.sin(vx * 3.4 + seedOffset) * Math.cos(vy * 4.1 - seedOffset) +
        0.10 * Math.sin((vx + vz) * 6.5 + seedOffset * 2);
      const flatten = vy < -0.2 ? 0.65 : 1.0;
      const scale = 1.0 + n;
      pos.setXYZ(i, vx * rx * scale, vy * ry * scale * flatten, vz * rz * scale);
    }
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, stoneMat);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }

  const rockSpecs = [
    { x: 0.44, z: -0.24, rx: 0.25, ry: 0.17, rz: 0.20, ryRot: 0.5, seed: 1.2 },
    { x: -0.52, z: 0.24, rx: 0.20, ry: 0.12, rz: 0.17, ryRot: 2.1, seed: 3.7 },
    { x: 0.18, z: 0.44, rx: 0.14, ry: 0.085, rz: 0.12, ryRot: 1.1, seed: 5.4 },
  ];
  const proceduralRocks = new THREE.Group();
  group.add(proceduralRocks);
  const boulderColliders = [];
  for (const rs of rockSpecs) {
    const rock = createBoulder(rs.rx, rs.ry, rs.rz, rs.seed);
    const ryPos = terrainHeight(rs.x, rs.z) + rs.ry * 0.28;
    rock.position.set(rs.x, ryPos, rs.z);
    rock.rotation.y = rs.ryRot;
    rock.rotation.z = (rng() - 0.5) * 0.18;
    proceduralRocks.add(rock);
    boulderColliders.push({ x: rs.x, y: ryPos, z: rs.z, r: Math.max(rs.rx, rs.ry, rs.rz) * 0.90 });
  }

  // 6. Gnarled Multi-Forked Bogwood Root Sculpture + Lichen Patches
  const woodMat = new THREE.MeshStandardMaterial({
    map: textures.woodMap,
    normalMap: textures.woodNormal,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughness: 0.84,
    metalness: 0.02,
  });

  function makeGnarledBranch(curve, radiusBase, radiusTip, segs, radSegs, gnarlSeed = 1.0) {
    const geo = new THREE.TubeGeometry(curve, segs, 1.0, radSegs, false);
    const pos = geo.attributes.position;
    const ringSize = radSegs + 1;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const center = curve.getPointAt(t);
      // Flared buttress at base + gnarled burls along trunk
      const flare = t < 0.22 ? 1.0 + Math.pow((0.22 - t) / 0.22, 1.6) * 0.55 : 1.0;
      const burl = 1.0 + 0.14 * Math.sin(t * 17.0 + gnarlSeed);
      const r = (radiusBase * (1 - t) + radiusTip * t) * flare * burl;
      for (let j = 0; j < ringSize; j++) {
        const idx = i * ringSize + j;
        const dx = pos.getX(idx) - center.x;
        const dy = pos.getY(idx) - center.y;
        const dz = pos.getZ(idx) - center.z;
        // Twisted organic bark flutes
        const flute = 1.0 + 0.22 * Math.sin(j * 3.0 + t * 18.0 + gnarlSeed);
        pos.setXYZ(idx, center.x + dx * r * flute, center.y + dy * r * flute, center.z + dz * r * flute);
      }
    }
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, woodMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  const proceduralWood = new THREE.Group();
  group.add(proceduralWood);

  const mainCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.62, terrainHeight(-0.62, -0.34) - 0.05, -0.34),
    new THREE.Vector3(-0.42, 1.02, -0.24),
    new THREE.Vector3(-0.18, 1.21, -0.09),
    new THREE.Vector3(0.06, 1.38, 0.04),
    new THREE.Vector3(0.28, 1.53, 0.11),
    new THREE.Vector3(0.45, 1.64, 0.19),
  ]);
  proceduralWood.add(makeGnarledBranch(mainCurve, 0.105, 0.022, 36, 14, 0.4));

  // Forking gnarled side branches & anchored root toes
  const forkCurveA = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.14, 1.22, -0.07),
    new THREE.Vector3(-0.24, 1.40, 0.09),
    new THREE.Vector3(-0.34, 1.56, 0.24),
    new THREE.Vector3(-0.39, 1.67, 0.29),
  ]);
  proceduralWood.add(makeGnarledBranch(forkCurveA, 0.052, 0.012, 20, 10, 2.2));

  const forkCurveB = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.08, 1.37, 0.04),
    new THREE.Vector3(0.21, 1.44, -0.11),
    new THREE.Vector3(0.32, 1.53, -0.19),
  ]);
  proceduralWood.add(makeGnarledBranch(forkCurveB, 0.036, 0.010, 16, 8, 4.1));

  // Root buttresses plunging into soil
  const rootToeA = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.50, 0.99, -0.27),
    new THREE.Vector3(-0.56, 0.90, -0.06),
    new THREE.Vector3(-0.59, terrainHeight(-0.59, 0.05) - 0.03, 0.05),
  ]);
  proceduralWood.add(makeGnarledBranch(rootToeA, 0.044, 0.016, 14, 8, 5.7));

  const rootToeB = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.46, 1.00, -0.26),
    new THREE.Vector3(-0.28, 0.92, -0.44),
    new THREE.Vector3(-0.18, terrainHeight(-0.18, -0.52) - 0.03, -0.52),
  ]);
  proceduralWood.add(makeGnarledBranch(rootToeB, 0.040, 0.015, 14, 8, 7.3));

  // Subtle pale sage-green lichen specks on upper weathered bogwood
  const lichenMat = new THREE.MeshStandardMaterial({ color: 0x6f8564, roughness: 0.95 });
  const lichenGeo = new THREE.SphereGeometry(0.014, 6, 5);
  lichenGeo.scale(1.4, 0.3, 1.1);
  const lichenMesh = new THREE.InstancedMesh(lichenGeo, lichenMat, 22);
  for (let i = 0; i < 22; i++) {
    const t = 0.25 + rng() * 0.65;
    const pt = mainCurve.getPointAt(t);
    dummy.position.set(pt.x + (rng() - 0.5) * 0.03, pt.y + 0.025, pt.z + (rng() - 0.5) * 0.03);
    dummy.rotation.set((rng() - 0.5) * 0.5, rng() * Math.PI * 2, (rng() - 0.5) * 0.5);
    dummy.scale.setScalar(0.6 + rng() * 0.9);
    dummy.updateMatrix();
    lichenMesh.setMatrixAt(i, dummy.matrix);
  }
  proceduralWood.add(lichenMesh);

  // 7. Dynamic Fallen Leaf Litter (scales with litterC)
  const maxLitter = 160;
  const leafShape = new THREE.Shape();
  leafShape.moveTo(0, 0);
  leafShape.quadraticCurveTo(0.025, 0.025, 0, 0.06);
  leafShape.quadraticCurveTo(-0.025, 0.025, 0, 0);
  const litterGeo = new THREE.ShapeGeometry(leafShape, 4);
  litterGeo.rotateX(-Math.PI / 2);

  const litterMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  const litterMesh = new THREE.InstancedMesh(litterGeo, litterMat, maxLitter);
  litterMesh.castShadow = true;
  litterMesh.receiveShadow = true;
  for (let i = 0; i < maxLitter; i++) {
    const a = rng() * Math.PI * 2;
    const rad = 0.12 + Math.sqrt(rng()) * 0.84;
    const lx = Math.cos(a) * rad;
    const lz = Math.sin(a) * rad;
    const ly = terrainHeight(lx, lz) + 0.015 + rng() * 0.010;
    dummy.position.set(lx, ly, lz);
    dummy.rotation.set((rng() - 0.5) * 0.4, rng() * Math.PI * 2, (rng() - 0.5) * 0.4);
    const sc = 0.65 + rng() * 0.9;
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    litterMesh.setMatrixAt(i, dummy.matrix);
    cTmp.setHSL(0.075 + rng() * 0.04, 0.45 + rng() * 0.2, 0.18 + rng() * 0.16);
    litterMesh.setColorAt(i, cTmp);
  }
  litterMesh.instanceColor.needsUpdate = true;
  soilVolumeGroup.add(litterMesh);

  const detachableHardscape = [];
  for (let i = 0; i < proceduralRocks.children.length; i++) {
    const rObj = proceduralRocks.children[i];
    detachableHardscape.push({
      id: `proc_rock_${i}`,
      obj: rObj,
      parent: proceduralRocks,
      origPos: rObj.position.clone(),
      origQuat: rObj.quaternion.clone(),
      radius: boulderColliders[i]?.r || 0.16,
      mass: 0.75,
    });
  }
  detachableHardscape.push({
    id: 'proc_wood',
    obj: proceduralWood,
    parent: group,
    origPos: proceduralWood.position.clone(),
    origQuat: proceduralWood.quaternion.clone(),
    radius: 0.22,
    mass: 0.55,
  });

  const woodColliders = [];
  const sampleWoodColliders = (curve, rBase, rTip, count) => {
    for (let i = 0; i < count; i++) {
      const t = i / Math.max(1, count - 1);
      const pt = curve.getPointAt(t);
      woodColliders.push({ x: pt.x, y: pt.y, z: pt.z, r: (rBase * (1 - t) + rTip * t) * 1.08 });
    }
  };
  sampleWoodColliders(mainCurve, 0.105, 0.022, 8);
  sampleWoodColliders(forkCurveA, 0.052, 0.012, 4);
  sampleWoodColliders(forkCurveB, 0.036, 0.010, 3);
  sampleWoodColliders(rootToeA, 0.044, 0.016, 3);
  sampleWoodColliders(rootToeB, 0.040, 0.015, 3);

  let lastCrustWet = -1;
  let lastStrataSig = -1;
  const wetColTmp = new THREE.Color();

  return {
    group,
    soilVolumeGroup,
    floorMesh,
    proceduralRocks,
    proceduralWood,
    rockSpecs,
    boulderColliders,
    woodColliders,
    detachableHardscape,
    mainCurve,
    twigCurve: forkCurveA,
    strataMat,
    floorMat,
    dirtMesh,
    dirtMeta,
    setSoilFillFrac(frac) {
      const f = Math.max(0, Math.min(1, frac));
      soilVolumeGroup.visible = f > 0.03;
      if (f > 0.03) {
        const sy = Math.max(0.05, f);
        soilVolumeGroup.scale.set(1, sy, 1);
        soilVolumeGroup.position.y = 0.065 * (1 - sy);
      }
    },
    update(simState) {
      const layers = simState.soilLayerThetaEff;
      const topWet = layers ? layers[0] : Math.min(1, Math.max(0, simState.soilThetaEff));
      const bulkWet = Math.min(1, Math.max(0, simState.soilThetaEff));
      const darkTop = 1.0 - topWet * 0.52;

      floorMat.color.setRGB(0.46 * darkTop, 0.35 * darkTop, 0.25 * darkTop);
      floorMat.roughness = 0.94 - topWet * 0.46;
      strataMat.roughness = 0.92 - bulkWet * 0.42;

      // Update vertical wetting front along strataWall vertex colors when moisture shifts
      const sig = layers
        ? Math.round((layers[0] * 100 + layers[2] * 10 + layers[5]) * 100)
        : Math.round(bulkWet * 1000);
      if (sig !== lastStrataSig) {
        lastStrataSig = sig;
        const posArr = strataGeo.attributes.position;
        const colAttr = strataGeo.attributes.color;
        const cArr = colAttr.array;
        for (let i = 0; i < posArr.count; i++) {
          // strataWall spans y = 0.29..0.85 (charcoal band + 6 Richards humus horizons)
          const v = (posArr.getY(i) / strataHeight) + 0.5;
          let layerWet = bulkWet;
          if (layers) {
            const depthNorm = 1.0 - Math.min(1, Math.max(0, (v - 0.16) / 0.84));
            const idxF = depthNorm * 5.0;
            const i0 = Math.min(5, Math.floor(idxF));
            const i1 = Math.min(5, i0 + 1);
            const frac = idxF - i0;
            layerWet = layers[i0] * (1 - frac) + layers[i1] * frac;
          }
          const d = 1.0 - layerWet * 0.50;
          cArr[i * 3] = d;
          cArr[i * 3 + 1] = d;
          cArr[i * 3 + 2] = d * 0.97;
        }
        colAttr.needsUpdate = true;
      }

      // Dynamically wet/darken the 1,400 3D fine-dirt granules on the forest floor & glass rim
      if (Math.abs(topWet - lastCrustWet) > 0.015) {
        lastCrustWet = topWet;
        const subWet = layers ? layers[1] : bulkWet;
        for (let i = 0; i < dirtMeta.length; i++) {
          const dm = dirtMeta[i];
          const wLocal = dm.yNorm > 0.72 ? topWet : subWet;
          const mult = dm.isPerlite ? 1.0 - wLocal * 0.16 : 1.0 - wLocal * 0.52;
          wetColTmp.copy(dm.baseColor).multiplyScalar(mult);
          dirtMesh.setColorAt(i, wetColTmp);
        }
        dirtMesh.instanceColor.needsUpdate = true;
      }

      const stoneWet = Math.min(1, simState.relativeHumidityPct / 100);
      stoneMat.roughness = 0.78 - stoneWet * 0.34;
      woodMat.roughness = 0.86 - stoneWet * 0.28;

      const visibleLitter = Math.min(maxLitter, Math.max(6, Math.round(simState.litterC * 18)));
      litterMesh.count = visibleLitter;
    },
  };
}
