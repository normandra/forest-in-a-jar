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
  // Higher mossy mound in back-left (-0.3, -0.35), gentle sunken hollow in front-right
  const hill =
    0.095 * Math.exp(-((x + 0.34) * (x + 0.34) + (z + 0.32) * (z + 0.32)) / 0.28) +
    0.055 * Math.exp(-((x - 0.38) * (x - 0.38) + (z + 0.15) * (z + 0.15)) / 0.22) -
    0.042 * Math.exp(-((x - 0.18) * (x - 0.18) + (z - 0.38) * (z - 0.38)) / 0.18);
  const micro = 0.016 * Math.sin(x * 5.2 + 0.4) * Math.cos(z * 4.8 - 0.3) + 0.009 * Math.sin((x + z) * 9.1);
  return 0.85 + (hill + micro) * edgeFade;
}

export function buildTerrainAndHardscape(scene, textures) {
  const group = new THREE.Group();
  scene.add(group);
  const rng = createRng(1402);

  // 1. Outer Stratified Soil Cross-Section Cylinder (y = 0.065 to 0.85)
  const strataHeight = 0.785;
  const strataGeo = new THREE.CylinderGeometry(1.064, 1.052, strataHeight, 72, 12, true);
  const strataMat = new THREE.MeshStandardMaterial({
    map: textures.strataMap,
    normalMap: textures.strataNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.88,
    metalness: 0.02,
    color: new THREE.Color(0xffffff),
  });
  const strataWall = new THREE.Mesh(strataGeo, strataMat);
  strataWall.position.y = 0.065 + strataHeight * 0.5;
  strataWall.receiveShadow = true;
  group.add(strataWall);

  // Bottom dark clay disc closing the base cleanly
  const baseDisc = new THREE.Mesh(
    new THREE.CircleGeometry(1.052, 48),
    new THREE.MeshStandardMaterial({ color: 0x1b1410, roughness: 0.95 })
  );
  baseDisc.rotation.x = Math.PI / 2;
  baseDisc.position.y = 0.065;
  group.add(baseDisc);

  // 2. 3D LECA Expanded Clay Drainage Pebbles tucked along outer bottom rim (visible behind glass)
  const lecaCount = 180;
  const lecaGeo = new THREE.DodecahedronGeometry(0.046, 1);
  const lecaMat = new THREE.MeshStandardMaterial({
    color: 0x7c4932,
    roughness: 0.82,
    metalness: 0.02,
  });
  const lecaMesh = new THREE.InstancedMesh(lecaGeo, lecaMat, lecaCount);
  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();
  for (let i = 0; i < lecaCount; i++) {
    const ang = (i / lecaCount) * Math.PI * 2 * 3 + rng() * 0.4;
    const rad = 0.96 + rng() * 0.08;
    const py = 0.095 + rng() * 0.19;
    dummy.position.set(Math.cos(ang) * rad, py, Math.sin(ang) * rad);
    dummy.rotation.set(rng() * Math.PI, rng() * Math.PI, rng() * Math.PI);
    const sx = 0.85 + rng() * 0.55;
    const sy = 0.72 + rng() * 0.45;
    const sz = 0.85 + rng() * 0.55;
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    lecaMesh.setMatrixAt(i, dummy.matrix);
    cTmp.setHSL(0.045 + rng() * 0.03, 0.42 + rng() * 0.14, 0.28 + rng() * 0.12);
    lecaMesh.setColorAt(i, cTmp);
  }
  lecaMesh.instanceColor.needsUpdate = true;
  group.add(lecaMesh);

  // 3. Sculpted Organic Forest Floor Top Surface
  const floorGeo = new THREE.CircleGeometry(1.064, 64);
  // Subdivide polar disc nicely via Ring/Plane projection -> use high-res radial disc
  const segR = 28;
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
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }
  topGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  topGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  topGeo.setIndex(indices);
  topGeo.computeVertexNormals();
  floorGeo.dispose();

  const floorMat = new THREE.MeshStandardMaterial({
    map: textures.floorMap,
    normalMap: textures.floorNormal,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughness: 0.88,
    metalness: 0.02,
    color: new THREE.Color(0xffffff),
  });
  const floorMesh = new THREE.Mesh(topGeo, floorMat);
  floorMesh.receiveShadow = true;
  floorMesh.castShadow = false;
  group.add(floorMesh);

  // 4. Layered Slate / River Stones nestled into the terrain
  const stoneMat = new THREE.MeshStandardMaterial({
    map: textures.stoneMap,
    normalMap: textures.stoneNormal,
    normalScale: new THREE.Vector2(0.75, 0.75),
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
        0.16 * Math.sin(vx * 3.4 + seedOffset) * Math.cos(vy * 4.1 - seedOffset) +
        0.09 * Math.sin((vx + vz) * 6.5 + seedOffset * 2);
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
    { x: 0.42, z: -0.26, rx: 0.24, ry: 0.16, rz: 0.19, ryRot: 0.5, seed: 1.2 },
    { x: -0.52, z: 0.24, rx: 0.19, ry: 0.11, rz: 0.16, ryRot: 2.1, seed: 3.7 },
    { x: 0.16, z: 0.44, rx: 0.13, ry: 0.08, rz: 0.11, ryRot: 1.1, seed: 5.4 },
  ];
  for (const rs of rockSpecs) {
    const rock = createBoulder(rs.rx, rs.ry, rs.rz, rs.seed);
    rock.position.set(rs.x, terrainHeight(rs.x, rs.z) + rs.ry * 0.28, rs.z);
    rock.rotation.y = rs.ryRot;
    rock.rotation.z = (rng() - 0.5) * 0.18;
    group.add(rock);
  }

  // 5. Gnarled Spline-Extruded Driftwood Branch + Side Twig
  const woodMat = new THREE.MeshStandardMaterial({
    map: textures.woodMap,
    normalMap: textures.woodNormal,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughness: 0.84,
    metalness: 0.02,
  });

  function makeTaperedBranch(curve, radiusBase, radiusTip, segs, radSegs) {
    const geo = new THREE.TubeGeometry(curve, segs, 1.0, radSegs, false);
    const pos = geo.attributes.position;
    const ringSize = radSegs + 1;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const center = curve.getPointAt(t);
      const r = radiusBase * (1 - t) + radiusTip * t;
      for (let j = 0; j < ringSize; j++) {
        const idx = i * ringSize + j;
        const dx = pos.getX(idx) - center.x;
        const dy = pos.getY(idx) - center.y;
        const dz = pos.getZ(idx) - center.z;
        const twist = 1 + 0.14 * Math.sin(j * 2.5 + t * 14.0);
        pos.setXYZ(idx, center.x + dx * r * twist, center.y + dy * r * twist, center.z + dz * r * twist);
      }
    }
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, woodMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  const mainCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.62, terrainHeight(-0.62, -0.34) - 0.04, -0.34),
    new THREE.Vector3(-0.36, 1.05, -0.20),
    new THREE.Vector3(-0.08, 1.24, -0.05),
    new THREE.Vector3(0.22, 1.44, 0.09),
    new THREE.Vector3(0.46, 1.62, 0.18),
  ]);
  group.add(makeTaperedBranch(mainCurve, 0.095, 0.032, 32, 12));

  const twigCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.14, 1.21, -0.07),
    new THREE.Vector3(-0.24, 1.38, 0.12),
    new THREE.Vector3(-0.32, 1.54, 0.25),
  ]);
  group.add(makeTaperedBranch(twigCurve, 0.042, 0.015, 16, 8));

  // 6. Dynamic Fallen Leaf Litter (scales with litterC)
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
  const litterTransforms = [];
  for (let i = 0; i < maxLitter; i++) {
    const a = rng() * Math.PI * 2;
    const rad = 0.12 + Math.sqrt(rng()) * 0.86;
    const lx = Math.cos(a) * rad;
    const lz = Math.sin(a) * rad;
    const ly = terrainHeight(lx, lz) + 0.008 + rng() * 0.012;
    dummy.position.set(lx, ly, lz);
    dummy.rotation.set((rng() - 0.5) * 0.4, rng() * Math.PI * 2, (rng() - 0.5) * 0.4);
    const sc = 0.65 + rng() * 0.9;
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    litterMesh.setMatrixAt(i, dummy.matrix);
    litterTransforms.push(dummy.matrix.clone());
    // Autumnal toasted oak/birch tones
    cTmp.setHSL(0.075 + rng() * 0.04, 0.45 + rng() * 0.2, 0.18 + rng() * 0.16);
    litterMesh.setColorAt(i, cTmp);
  }
  litterMesh.instanceColor.needsUpdate = true;
  group.add(litterMesh);

  return {
    group,
    mainCurve,
    twigCurve,
    update(simState) {
      // Wetness-reactive substrate darkening & glossy wet roughness
      const wet = Math.min(1, Math.max(0, simState.soilThetaEff));
      const darkFactor = 1.0 - wet * 0.48;
      strataMat.color.setRGB(darkFactor, darkFactor, darkFactor * 0.98);
      strataMat.roughness = 0.92 - wet * 0.42;

      floorMat.color.setRGB(darkFactor, darkFactor, darkFactor * 0.96);
      floorMat.roughness = 0.92 - wet * 0.44;

      const stoneWet = Math.min(1, simState.relativeHumidityPct / 100);
      stoneMat.roughness = 0.78 - stoneWet * 0.34;
      woodMat.roughness = 0.86 - stoneWet * 0.28;

      // Visible fallen leaf litter scales directly with litterC
      const visibleLitter = Math.min(maxLitter, Math.max(6, Math.round(simState.litterC * 18)));
      litterMesh.count = visibleLitter;
    },
  };
}
