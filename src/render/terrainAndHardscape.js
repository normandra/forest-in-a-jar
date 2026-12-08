import * as THREE from 'three';
import {
  GRAIN_LECA,
  GRAIN_CHARCOAL,
  GRAIN_HUMUS,
  GRAIN_PEBBLE,
  defaultTerrainHeight,
} from '../sim/GranularWorld.js';

function createRng(seed = 777) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export const terrainHeight = defaultTerrainHeight;

function createSmoothClodGeo(radius = 1, wSegs = 10, hSegs = 7, amp = 0.20, seed = 1.3) {
  // Indexed SphereGeometry produces smooth organic clod normals instead of sharp low-poly crystal facets
  const geo = new THREE.SphereGeometry(radius, wSegs, hSegs);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n =
      1.0 +
      amp * Math.sin(x * 3.8 + seed) * Math.cos(y * 3.6 - seed * 0.7) +
      amp * 0.50 * Math.cos((y + z) * 5.8 + seed * 1.9);
    pos.setXYZ(i, x * n, y * n, z * n);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds world-space live granular InstancedMeshes (LECA, charcoal, humus, pebbles/litter,
 * falling water drops, damp wood stains) driven 100% by GranularWorld, plus fallback procedural
 * rocks & driftwood registered as live props in world space.
 */
export function buildTerrainAndHardscape(worldRoot, textures, opts = {}) {
  const isMobile = Boolean(opts.isMobile);
  const group = new THREE.Group();
  worldRoot.add(group);
  const rng = createRng(1402);

  const maxTotal = isMobile ? 1500 : 3300;
  const capLeca = Math.ceil(maxTotal * 0.30);
  const capChar = Math.ceil(maxTotal * 0.20);
  const capHumus = Math.ceil(maxTotal * 0.60);
  const capPebble = 260;

  // 1. Live LECA Expanded Clay Drainage Pebbles
  const lecaGeo = createSmoothClodGeo(1, 10, 7, 0.14, 2.1);
  const lecaMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    normalMap: textures.floorNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.84,
    metalness: 0.02,
  });
  const lecaInst = new THREE.InstancedMesh(lecaGeo, lecaMat, capLeca);
  lecaInst.castShadow = true;
  lecaInst.receiveShadow = true;
  lecaInst.frustumCulled = false;
  group.add(lecaInst);

  // 2. Live Angular Charcoal Chips
  const charGeo = createSmoothClodGeo(1, 7, 5, 0.28, 5.4);
  const charMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.96,
    metalness: 0.03,
  });
  const charInst = new THREE.InstancedMesh(charGeo, charMat, capChar);
  charInst.castShadow = true;
  charInst.receiveShadow = true;
  charInst.frustumCulled = false;
  group.add(charInst);

  // 3. Live Crumbly Humus Clods (smooth indexed organic lumps + normalMap -> dense dark organic earth)
  const humusGeo = createSmoothClodGeo(1, 10, 7, 0.22, 3.7);
  const humusMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.floorMap,
    normalMap: textures.floorNormal,
    normalScale: new THREE.Vector2(1.45, 1.45),
    roughness: 0.96,
    metalness: 0.01,
    envMapIntensity: 0.36,
  });
  const humusInst = new THREE.InstancedMesh(humusGeo, humusMat, capHumus);
  humusInst.castShadow = true;
  humusInst.receiveShadow = true;
  humusInst.frustumCulled = false;
  group.add(humusInst);

  // 4. Live Surface Stones, Bark Chips & Acorns/Litter
  const pebbleGeo = createSmoothClodGeo(1, 9, 6, 0.14, 7.1);
  const pebbleMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0.04,
  });
  const pebbleInst = new THREE.InstancedMesh(pebbleGeo, pebbleMat, capPebble);
  pebbleInst.castShadow = true;
  pebbleInst.receiveShadow = true;
  pebbleInst.frustumCulled = false;
  group.add(pebbleInst);

  // 5. Real Falling Perched Water Beads & Subtle Damp Wood Stains
  const waterGeo = new THREE.SphereGeometry(1, 10, 8);
  const waterMat = new THREE.MeshPhysicalMaterial({
    color: 0xc2e6de,
    transparent: true,
    opacity: 0.52,
    roughness: 0.03,
    metalness: 0.05,
    clearcoat: 1.0,
    envMapIntensity: 1.5,
  });
  const waterInst = new THREE.InstancedMesh(waterGeo, waterMat, 96);
  waterInst.frustumCulled = false;
  waterInst.count = 0;
  group.add(waterInst);

  const stainGeo = new THREE.CircleGeometry(1, 24);
  stainGeo.rotateX(-Math.PI / 2);
  const stainMat = new THREE.MeshBasicMaterial({
    map: textures.particleSprite,
    color: 0x050806,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  });
  const stainInst = new THREE.InstancedMesh(stainGeo, stainMat, 32);
  stainInst.frustumCulled = false;
  stainInst.count = 0;
  group.add(stainInst);

  // 6. Fallback Procedural River Rocks & Gnarled Driftwood (world-space live props; replaced when CC0 scans finish)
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
  const propItems = [];

  for (let i = 0; i < rockSpecs.length; i++) {
    const rs = rockSpecs[i];
    const rock = createBoulder(rs.rx, rs.ry, rs.rz, rs.seed);
    const ryPos = terrainHeight(rs.x, rs.z) + rs.ry * 0.28;
    rock.position.set(rs.x, ryPos, rs.z);
    rock.rotation.y = rs.ryRot;
    rock.rotation.z = (rng() - 0.5) * 0.18;
    proceduralRocks.add(rock);
    propItems.push({
      id: `proc_rock_${i}`,
      kind: 'rock',
      obj: rock,
      radius: Math.max(rs.rx, rs.ry, rs.rz) * 0.85,
      mass: 0.78,
      origLocalPos: rock.position.clone(),
      origLocalQuat: rock.quaternion.clone(),
    });
  }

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
      const flare = t < 0.22 ? 1.0 + Math.pow((0.22 - t) / 0.22, 1.6) * 0.55 : 1.0;
      const burl = 1.0 + 0.14 * Math.sin(t * 17.0 + gnarlSeed);
      const r = (radiusBase * (1 - t) + radiusTip * t) * flare * burl;
      for (let j = 0; j < ringSize; j++) {
        const idx = i * ringSize + j;
        const dx = pos.getX(idx) - center.x;
        const dy = pos.getY(idx) - center.y;
        const dz = pos.getZ(idx) - center.z;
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
  const woodOrigin = new THREE.Vector3(-0.18, 1.12, -0.09);
  proceduralWood.position.copy(woodOrigin);
  group.add(proceduralWood);

  const mainCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.62, terrainHeight(-0.62, -0.34) - 0.05, -0.34).sub(woodOrigin),
    new THREE.Vector3(-0.42, 1.02, -0.24).sub(woodOrigin),
    new THREE.Vector3(-0.18, 1.21, -0.09).sub(woodOrigin),
    new THREE.Vector3(0.06, 1.38, 0.04).sub(woodOrigin),
    new THREE.Vector3(0.28, 1.53, 0.11).sub(woodOrigin),
    new THREE.Vector3(0.45, 1.64, 0.19).sub(woodOrigin),
  ]);
  proceduralWood.add(makeGnarledBranch(mainCurve, 0.105, 0.022, 36, 14, 0.4));

  const forkCurveA = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.14, 1.22, -0.07).sub(woodOrigin),
    new THREE.Vector3(-0.24, 1.40, 0.09).sub(woodOrigin),
    new THREE.Vector3(-0.34, 1.56, 0.24).sub(woodOrigin),
    new THREE.Vector3(-0.39, 1.67, 0.29).sub(woodOrigin),
  ]);
  proceduralWood.add(makeGnarledBranch(forkCurveA, 0.052, 0.012, 20, 10, 2.2));

  propItems.push({
    id: 'proc_wood',
    kind: 'wood',
    obj: proceduralWood,
    radius: 0.15,
    mass: 0.65,
    spheres: [
      { ox: -0.32, oy: -0.18, oz: -0.20, r: 0.14 },
      { ox: 0.0, oy: 0.04, oz: 0.0, r: 0.12 },
      { ox: 0.34, oy: 0.28, oz: 0.16, r: 0.09 },
    ],
    origLocalPos: woodOrigin.clone(),
    origLocalQuat: proceduralWood.quaternion.clone(),
  });

  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();

  return {
    group,
    rockSpecs,
    proceduralRocks,
    proceduralWood,
    mainCurve,
    twigCurve: forkCurveA,
    woodOrigin,
    floorMat: humusMat,
    humusMat,
    stoneMat,
    woodMat,
    propItems,
    granularMeshes: [lecaInst, charInst, humusInst, pebbleInst],

    syncFromGranular(granular, simState = null) {
      const topWet = simState?.soilLayerThetaEff ? simState.soilLayerThetaEff[0] : (simState?.soilThetaEff ?? 0.6);
      const wetDark = 1.0 - Math.min(1, Math.max(0, topWet)) * 0.32;

      let cL = 0;
      let cC = 0;
      let cH = 0;
      let cP = 0;

      for (let i = 0; i < granular.maxGrains; i++) {
        if (!granular.active[i]) continue;
        const k = granular.kind[i];
        const r = granular.rad[i];
        const hue = granular.hue[i];
        const sk = granular.subKind[i];

        dummy.position.set(granular.px[i], granular.py[i], granular.pz[i]);
        dummy.rotation.set(granular.rotX[i], granular.rotY[i], granular.rotZ[i]);

        if (k === GRAIN_LECA && cL < capLeca) {
          dummy.scale.set(r * 1.18, r * 1.02, r * 1.12);
          dummy.updateMatrix();
          lecaInst.setMatrixAt(cL, dummy.matrix);
          const waterGlow = granular.py[i] < 0.19 && granular.insideJar[i] ? 0.70 : 1.0;
          cTmp.setHSL(0.032 + hue * 0.026, 0.50 + hue * 0.16, (0.042 + hue * 0.040) * waterGlow);
          lecaInst.setColorAt(cL, cTmp);
          cL++;
        } else if (k === GRAIN_CHARCOAL && cC < capChar) {
          dummy.scale.set(r * 1.28, r * 0.88, r * 1.18);
          dummy.updateMatrix();
          charInst.setMatrixAt(cC, dummy.matrix);
          cTmp.setHSL(0.60, 0.04, 0.007 + hue * 0.011);
          charInst.setColorAt(cC, cTmp);
          cC++;
        } else if (k === GRAIN_HUMUS && cH < capHumus) {
          const depthFactor = granular.insideJar[i]
            ? Math.max(0.62, Math.min(1.0, 0.72 + (granular.py[i] - 0.36) * 0.55))
            : 0.92;
          if (sk === 2) {
            // Subtle warm mineral sand/peat fleck (small, no bright egg marbles!)
            dummy.scale.set(r * 0.30, r * 0.28, r * 0.30);
            cTmp.setHSL(0.08, 0.18, 0.08 + hue * 0.05);
          } else if (sk === 1) {
            // Crumbly organic bark fragment
            dummy.scale.set(r * 1.56, r * 0.72, r * 1.30);
            cTmp.setHSL(0.065 + hue * 0.02, 0.42, (0.045 + hue * 0.030) * wetDark * depthFactor);
          } else {
            // Rich cohesive dark humus clod (generous overlap hides gaps!)
            dummy.scale.set(r * 1.55, r * 1.24, r * 1.44);
            cTmp.setHSL(0.068 + hue * 0.022, 0.38 + hue * 0.12, (0.028 + hue * 0.028) * wetDark * depthFactor);
          }
          dummy.updateMatrix();
          humusInst.setMatrixAt(cH, dummy.matrix);
          humusInst.setColorAt(cH, cTmp);
          cH++;
        } else if (k === GRAIN_PEBBLE && cP < capPebble) {
          if (sk === 1) {
            dummy.scale.set(r * 1.38, r * 0.42, r * 0.95);
            cTmp.setHSL(0.07 + hue * 0.03, 0.40, 0.06 + hue * 0.05);
          } else if (sk === 2) {
            dummy.scale.set(r * 0.85, r * 1.22, r * 0.85);
            cTmp.setHSL(0.082 + hue * 0.02, 0.48, 0.085 + hue * 0.045);
          } else {
            // Earthy river pebbles (slate grey/warm brown, not stark white eggs)
            dummy.scale.set(r * 1.05, r * 0.72, r * 0.92);
            cTmp.setHSL(0.07 + hue * 0.05, 0.10 + hue * 0.08, 0.055 + hue * 0.050);
          }
          dummy.updateMatrix();
          pebbleInst.setMatrixAt(cP, dummy.matrix);
          pebbleInst.setColorAt(cP, cTmp);
          cP++;
        }
      }

      lecaInst.count = cL;
      charInst.count = cC;
      humusInst.count = cH;
      pebbleInst.count = cP;

      if (cL > 0) {
        lecaInst.instanceMatrix.needsUpdate = true;
        if (lecaInst.instanceColor) lecaInst.instanceColor.needsUpdate = true;
      }
      if (cC > 0) {
        charInst.instanceMatrix.needsUpdate = true;
        if (charInst.instanceColor) charInst.instanceColor.needsUpdate = true;
      }
      if (cH > 0) {
        humusInst.instanceMatrix.needsUpdate = true;
        if (humusInst.instanceColor) humusInst.instanceColor.needsUpdate = true;
      }
      if (cP > 0) {
        pebbleInst.instanceMatrix.needsUpdate = true;
        if (pebbleInst.instanceColor) pebbleInst.instanceColor.needsUpdate = true;
      }

      // Falling water droplets
      const drops = granular.waterDrops;
      const wCount = Math.min(96, drops.length);
      waterInst.count = wCount;
      for (let i = 0; i < wCount; i++) {
        const wd = drops[i];
        dummy.position.set(wd.x, wd.y, wd.z);
        dummy.rotation.set(0, 0, 0);
        const flat = wd.y <= 0.025 ? 0.32 : 1.0;
        dummy.scale.set(wd.r * (wd.y <= 0.025 ? 1.8 : 1.0), wd.r * flat, wd.r * (wd.y <= 0.025 ? 1.8 : 1.0));
        dummy.updateMatrix();
        waterInst.setMatrixAt(i, dummy.matrix);
      }
      if (wCount > 0) waterInst.instanceMatrix.needsUpdate = true;

      // Subtle damp spots on wood where live water drops hit
      const spots = granular.wetSpots;
      const sCount = Math.min(32, spots.length);
      stainInst.count = sCount;
      for (let i = 0; i < sCount; i++) {
        const sp = spots[i];
        dummy.position.set(sp.x, 0.002 + i * 0.0001, sp.z);
        dummy.rotation.set(0, i * 0.7, 0);
        dummy.scale.set(sp.r, 1, sp.r * 0.88);
        dummy.updateMatrix();
        stainInst.setMatrixAt(i, dummy.matrix);
      }
      if (sCount > 0) stainInst.instanceMatrix.needsUpdate = true;
    },

    update(simState) {
      const stoneWet = Math.min(1, simState.relativeHumidityPct / 100);
      stoneMat.roughness = 0.78 - stoneWet * 0.34;
      woodMat.roughness = 0.86 - stoneWet * 0.28;
    },
  };
}
