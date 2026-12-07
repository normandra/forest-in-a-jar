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
 * Tapers smoothly to 0.85 at r = 1.065 so it meets the stratified cylinder seamlessly.
 */
export function terrainHeight(x, z) {
  const r = Math.hypot(x, z);
  const edgeFade = Math.max(0, 1 - Math.pow(Math.min(1, r / 1.06), 3.2));
  const hill =
    0.105 * Math.exp(-((x + 0.34) * (x + 0.34) + (z + 0.32) * (z + 0.32)) / 0.28) +
    0.062 * Math.exp(-((x - 0.38) * (x - 0.38) + (z + 0.15) * (z + 0.15)) / 0.22) -
    0.045 * Math.exp(-((x - 0.18) * (x - 0.18) + (z - 0.38) * (z - 0.38)) / 0.18);
  const micro =
    0.018 * Math.sin(x * 5.2 + 0.4) * Math.cos(z * 4.8 - 0.3) +
    0.011 * Math.sin((x + z) * 9.1);
  return 0.85 + (hill + micro) * edgeFade;
}

export function buildTerrainAndHardscape(scene, textures) {
  const group = new THREE.Group();
  scene.add(group);
  const rng = createRng(1402);

  // 1. Upper Stratified Charcoal + Humus Soil Cylinder (y = 0.29 to 0.85)
  // Lower LECA drainage zone (y = 0.065 to 0.29) uses real 3D packed pebbles over dark wet core (zero wall z-fighting!)
  const strataHeight = 0.56;
  const strataGeo = new THREE.CylinderGeometry(1.064, 1.058, strataHeight, 72, 14, true);
  const sPos = strataGeo.attributes.position;
  const sCol = new Float32Array(sPos.count * 3);
  sCol.fill(1.0);
  strataGeo.setAttribute('color', new THREE.BufferAttribute(sCol, 3));

  const strataMat = new THREE.MeshStandardMaterial({
    map: textures.strataMap,
    normalMap: textures.strataNormal,
    normalScale: new THREE.Vector2(0.70, 0.70),
    roughness: 0.88,
    metalness: 0.02,
    vertexColors: true,
    color: new THREE.Color(0xffffff),
  });
  const strataWall = new THREE.Mesh(strataGeo, strataMat);
  strataWall.position.y = 0.29 + strataHeight * 0.5;
  strataWall.rotation.y = Math.PI;
  strataWall.receiveShadow = true;
  group.add(strataWall);

  // Dark wet inner core behind LECA drainage zone (r = 0.96, y = 0.065..0.295)
  const lecaCore = new THREE.Mesh(
    new THREE.CylinderGeometry(0.96, 0.955, 0.23, 48, 1, false),
    new THREE.MeshStandardMaterial({ color: 0x211610, roughness: 0.75, metalness: 0.02 })
  );
  lecaCore.position.y = 0.065 + 0.115;
  group.add(lecaCore);

  // Bottom dark clay disc closing the base cleanly
  const baseDisc = new THREE.Mesh(
    new THREE.CircleGeometry(1.058, 48),
    new THREE.MeshStandardMaterial({ color: 0x1b1410, roughness: 0.95, side: THREE.DoubleSide })
  );
  baseDisc.rotation.x = Math.PI / 2;
  baseDisc.position.y = 0.065;
  group.add(baseDisc);

  // 2. Dense Multi-Tone 3D LECA Expanded Clay Drainage Pebbles packed cleanly between core (0.96) and water/glass (1.07)
  const lecaCount = 480;
  const lecaGeo = new THREE.DodecahedronGeometry(0.029, 1);
  const lecaMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.82,
    metalness: 0.02,
  });
  const lecaMesh = new THREE.InstancedMesh(lecaGeo, lecaMat, lecaCount);
  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();
  for (let i = 0; i < lecaCount; i++) {
    const ang = (i / lecaCount) * Math.PI * 2 * 6 + rng() * 0.25;
    const rad = 0.97 + rng() * 0.065;
    const py = 0.082 + rng() * 0.200;
    dummy.position.set(Math.cos(ang) * rad, py, Math.sin(ang) * rad);
    dummy.rotation.set(rng() * Math.PI, rng() * Math.PI, rng() * Math.PI);
    const sx = 0.78 + rng() * 0.45;
    const sy = 0.68 + rng() * 0.40;
    const sz = 0.78 + rng() * 0.45;
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    lecaMesh.setMatrixAt(i, dummy.matrix);
    cTmp.setHSL(0.038 + rng() * 0.032, 0.42 + rng() * 0.16, 0.20 + rng() * 0.14);
    lecaMesh.setColorAt(i, cTmp);
  }
  lecaMesh.instanceColor.needsUpdate = true;
  group.add(lecaMesh);

  // 3. Sculpted Organic Forest Floor Top Surface
  const segR = 30;
  const segA = 64;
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
  group.add(floorMesh);

  // 4. 3D Fine Dirt & Organic Substrate Granule Simulation (1,400 micro-crumbs, humus clods, bark chips, charcoal, perlite)
  const dirtCount = 1400;
  const dirtGeo = new THREE.DodecahedronGeometry(0.014, 0);
  const dirtMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0.02,
  });
  const dirtMesh = new THREE.InstancedMesh(dirtGeo, dirtMat, dirtCount);
  dirtMesh.receiveShadow = true;
  const dirtMeta = [];

  for (let i = 0; i < dirtCount; i++) {
    const isRimCrumbs = i >= 1220;
    let dx, dz, dy;
    if (isRimCrumbs) {
      // Crumbs nestled cleanly along top inner soil rim (never protruding outside 1.06)
      const ang = rng() * Math.PI * 2;
      const rad = 0.97 + rng() * 0.045;
      dx = Math.cos(ang) * rad;
      dz = Math.sin(ang) * rad;
      dy = terrainHeight(dx, dz) + 0.003;
    } else {
      const ang = rng() * Math.PI * 2;
      const rad = 0.06 + Math.sqrt(rng()) * 0.95;
      dx = Math.cos(ang) * rad;
      dz = Math.sin(ang) * rad;
      dy = terrainHeight(dx, dz) + 0.004 + rng() * 0.005;
    }

    dummy.position.set(dx, dy, dz);
    dummy.rotation.set(rng() * Math.PI, rng() * Math.PI, rng() * Math.PI);
    const kindRoll = rng();
    let sx = 0.55 + rng() * 0.95;
    let sy = 0.42 + rng() * 0.65;
    let sz = 0.55 + rng() * 0.95;
    const baseColor = new THREE.Color();

    if (kindRoll < 0.68) {
      // Dark rich humus crumb / soil clod
      baseColor.setHSL(0.07 + rng() * 0.03, 0.35 + rng() * 0.16, 0.11 + rng() * 0.09);
    } else if (kindRoll < 0.82) {
      // Elongated tan pine-bark chip
      sx *= 1.5;
      sy *= 0.45;
      baseColor.setHSL(0.065 + rng() * 0.02, 0.40 + rng() * 0.15, 0.20 + rng() * 0.10);
    } else if (kindRoll < 0.94) {
      // Matte crushed horticultural charcoal fleck
      sx *= 0.9;
      baseColor.setHSL(0.6, 0.05, 0.06 + rng() * 0.05);
    } else {
      // Tiny porous white perlite grain
      sx *= 0.65;
      sy *= 0.65;
      sz *= 0.65;
      baseColor.setHSL(0.1, 0.1, 0.68 + rng() * 0.12);
    }

    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    dirtMesh.setMatrixAt(i, dummy.matrix);
    dirtMesh.setColorAt(i, baseColor);
    dirtMeta.push({ yNorm: Math.min(1, Math.max(0, (dy - 0.72) / 0.25)), baseColor, isPerlite: kindRoll >= 0.94 });
  }
  dirtMesh.instanceColor.needsUpdate = true;
  group.add(dirtMesh);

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
  group.add(litterMesh);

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
    floorMesh,
    proceduralRocks,
    proceduralWood,
    rockSpecs,
    boulderColliders,
    woodColliders,
    mainCurve,
    twigCurve: forkCurveA,
    strataMat,
    floorMat,
    dirtMesh,
    dirtMeta,
    update(simState) {
      const layers = simState.soilLayerThetaEff;
      const topWet = layers ? layers[0] : Math.min(1, Math.max(0, simState.soilThetaEff));
      const bulkWet = Math.min(1, Math.max(0, simState.soilThetaEff));
      const darkTop = 1.0 - topWet * 0.52;

      floorMat.color.setRGB(darkTop, darkTop, darkTop * 0.96);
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
