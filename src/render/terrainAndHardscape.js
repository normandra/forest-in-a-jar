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

function makeClusterSpecs(count, rMin, rMax, spread, seed = 1.0) {
  const rng = createRng(Math.round(seed * 9973) + 131);
  const specs = [];
  const golden = 2.399963229728653;
  for (let k = 0; k < count; k++) {
    const yN = count > 1 ? 1 - (2 * (k + 0.5)) / count : 0;
    const radRing = Math.sqrt(Math.max(0, 1 - yN * yN));
    const ang = k * golden + rng() * 0.65;
    const dist = spread * (0.55 + rng() * 0.45);
    const rBase = rMin + rng() * (rMax - rMin);
    specs.push({
      ox: Math.cos(ang) * radRing * dist,
      oy: yN * dist * 0.85,
      oz: Math.sin(ang) * radRing * dist,
      rx: rBase * (0.85 + rng() * 0.32),
      ry: rBase * (0.78 + rng() * 0.30),
      rz: rBase * (0.85 + rng() * 0.32),
    });
  }
  return specs;
}

function createClusteredGranuleGeo(subSpecs, wSegs = 5, hSegs = 4, deformAmp = 0.22, seed = 1.3, minAo = 0.32) {
  const parts = [];
  let totalVerts = 0;
  let totalIdx = 0;

  for (let s = 0; s < subSpecs.length; s++) {
    const sp = subSpecs[s];
    const g = new THREE.SphereGeometry(1, wSegs, hSegs);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const vx = p.getX(i);
      const vy = p.getY(i);
      const vz = p.getZ(i);
      const n =
        1.0 +
        deformAmp * Math.sin(vx * 3.9 + seed + s * 1.7) * Math.cos(vy * 3.7 - seed * 0.6) +
        deformAmp * 0.45 * Math.cos((vy + vz) * 5.6 + s * 2.1);
      p.setXYZ(
        i,
        sp.ox + vx * sp.rx * n,
        sp.oy + vy * sp.ry * n,
        sp.oz + vz * sp.rz * n
      );
    }
    g.computeVertexNormals();
    totalVerts += p.count;
    totalIdx += g.index.count;
    parts.push(g);
  }

  const posArr = new Float32Array(totalVerts * 3);
  const normArr = new Float32Array(totalVerts * 3);
  const uvArr = new Float32Array(totalVerts * 2);
  const colArr = new Float32Array(totalVerts * 3);
  const idxArr = new Uint16Array(totalIdx);

  let maxR = 0.01;
  for (const g of parts) {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const d = Math.hypot(p.getX(i), p.getY(i), p.getZ(i));
      if (d > maxR) maxR = d;
    }
  }

  let vOff = 0;
  let iOff = 0;
  for (const g of parts) {
    const p = g.attributes.position;
    const n = g.attributes.normal;
    const u = g.attributes.uv;
    const ix = g.index;
    posArr.set(p.array, vOff * 3);
    normArr.set(n.array, vOff * 3);
    uvArr.set(u.array, vOff * 2);
    for (let i = 0; i < p.count; i++) {
      const d = Math.hypot(p.getX(i), p.getY(i), p.getZ(i));
      const ao = Math.min(1.0, Math.max(minAo, minAo + (1.0 - minAo) * (d / maxR)));
      const vi = (vOff + i) * 3;
      colArr[vi] = ao;
      colArr[vi + 1] = ao;
      colArr[vi + 2] = ao;
    }
    for (let k = 0; k < ix.count; k++) {
      idxArr[iOff + k] = ix.getX(k) + vOff;
    }
    vOff += p.count;
    iOff += ix.count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
  merged.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
  merged.setIndex(new THREE.BufferAttribute(idxArr, 1));
  return merged;
}

function createRootHairGeo() {
  const pts = [
    new THREE.Vector3(-0.36, -0.60, 0.05),
    new THREE.Vector3(0.28, -0.22, -0.07),
    new THREE.Vector3(-0.22, 0.22, 0.08),
    new THREE.Vector3(0.34, 0.56, -0.05),
  ];
  const geo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, 0.015, 4, false);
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

  const maxTotal = isMobile ? 1700 : 3900;
  const capLeca = Math.ceil(maxTotal * 0.34);
  const capChar = Math.ceil(maxTotal * 0.20);
  const capHumus = Math.ceil(maxTotal * 0.56);
  const capPebble = 260;
  const capFleck = isMobile ? 700 : 2800;
  const capRoot = isMobile ? 24 : 72;

  // 1. Live Individual LECA Expanded Clay Drainage Pebbles (porous ceramic micro-pitting)
  const lecaGeo = createSmoothClodGeo(1, 10, 7, 0.10, 2.1);
  const lecaMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    normalMap: textures.floorNormal,
    normalScale: new THREE.Vector2(1.45, 1.45),
    roughness: 0.86,
    metalness: 0.02,
    envMapIntensity: 0.24,
  });
  lecaMat.customProgramCacheKey = () => 'leca-porous-v3';
  lecaMat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'varying vec3 vLecaWorldPos;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec4 lWp = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
        #else
          vec4 lWp = modelMatrix * vec4(transformed, 1.0);
        #endif
        vLecaWorldPos = lWp.xyz;`
      );
    shader.fragmentShader =
      `varying vec3 vLecaWorldPos;
      float lecaHash(vec3 p) {
        p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.23));
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      float lecaNoise(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(lecaHash(i + vec3(0.0,0.0,0.0)), lecaHash(i + vec3(1.0,0.0,0.0)), f.x),
              mix(lecaHash(i + vec3(0.0,1.0,0.0)), lecaHash(i + vec3(1.0,1.0,0.0)), f.x), f.y),
          mix(mix(lecaHash(i + vec3(0.0,0.0,1.0)), lecaHash(i + vec3(1.0,0.0,1.0)), f.x),
              mix(lecaHash(i + vec3(0.0,1.0,1.0)), lecaHash(i + vec3(1.0,1.0,1.0)), f.x), f.y),
          f.z
        );
      }\n` +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float pit = lecaNoise(vLecaWorldPos * 160.0);
        float wetBandC = 1.0 - smoothstep(0.14, 0.24, vLecaWorldPos.y);
        diffuseColor.rgb *= (0.78 + 0.36 * pit) * (1.0 - 0.30 * wetBandC);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float wetBandR = 1.0 - smoothstep(0.14, 0.24, vLecaWorldPos.y);
        roughnessFactor = clamp(roughnessFactor - 0.50 * wetBandR, 0.16, 0.95);`
      );
  };
  const lecaInst = new THREE.InstancedMesh(lecaGeo, lecaMat, capLeca);
  lecaInst.castShadow = true;
  lecaInst.receiveShadow = true;
  lecaInst.frustumCulled = false;
  group.add(lecaInst);

  // 2. Live Individual Fractured Activated Charcoal Chips (irregular 3-lobe striated carbon granules)
  const charGeo = createClusteredGranuleGeo(makeClusterSpecs(3, 0.34, 0.48, 0.34, 5.4), 5, 4, 0.26, 5.4);
  const charMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    normalMap: textures.floorNormal,
    normalScale: new THREE.Vector2(1.35, 1.35),
    roughness: 0.50,
    metalness: 0.14,
    envMapIntensity: 0.28,
  });
  charMat.customProgramCacheKey = () => 'char-woodgrain-v4';
  charMat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'varying vec3 vCharWorldPos;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec4 cWp = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
        #else
          vec4 cWp = modelMatrix * vec4(transformed, 1.0);
        #endif
        vCharWorldPos = cWp.xyz;`
      );
    shader.fragmentShader =
      `varying vec3 vCharWorldPos;
      float charHash(vec3 p) {
        p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.23));
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      float charNoise(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(charHash(i + vec3(0.0,0.0,0.0)), charHash(i + vec3(1.0,0.0,0.0)), f.x),
              mix(charHash(i + vec3(0.0,1.0,0.0)), charHash(i + vec3(1.0,1.0,0.0)), f.x), f.y),
          mix(mix(charHash(i + vec3(0.0,0.0,1.0)), charHash(i + vec3(1.0,0.0,1.0)), f.x),
              mix(charHash(i + vec3(0.0,1.0,1.0)), charHash(i + vec3(1.0,1.0,1.0)), f.x), f.y),
          f.z
        );
      }\n` +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float cGrain = charNoise(vec3(vCharWorldPos.x * 135.0, vCharWorldPos.y * 36.0, vCharWorldPos.z * 135.0)) * 0.65
                       + charNoise(vCharWorldPos * 290.0) * 0.35;
          diffuseColor.rgb *= (0.58 + 0.62 * cGrain);`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          float cFacet = smoothstep(0.62, 0.88, charNoise(vCharWorldPos * 240.0 + vec3(4.2, 1.7, 2.9)));
          roughnessFactor = clamp(roughnessFactor - 0.20 * cFacet, 0.24, 0.88);`
        );
  };
  const charInst = new THREE.InstancedMesh(charGeo, charMat, capChar);
  charInst.castShadow = true;
  charInst.receiveShadow = true;
  charInst.frustumCulled = false;
  group.add(charInst);

  // 3. Dense Micro-Crumb Organic Humus Clusters + 3-Octave Sandy Loam Shader (strictly inside glass shell)
  const humusGeo = createClusteredGranuleGeo(
    makeClusterSpecs(isMobile ? 10 : 28, 0.11, 0.20, 0.68, 3.7),
    4,
    3,
    0.28,
    3.7,
    0.68
  );
  const humusWetArr = new Float32Array(capHumus).fill(0.65);
  const humusWetAttr = new THREE.InstancedBufferAttribute(humusWetArr, 1);
  humusGeo.setAttribute('aGrainWet', humusWetAttr);
  const humusMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    map: textures.floorMap,
    normalMap: textures.floorNormal,
    normalScale: new THREE.Vector2(1.75, 1.75),
    roughness: 0.96,
    metalness: 0.0,
    envMapIntensity: 0.14,
  });
  const humusUniforms = {
    uJarCenter: { value: new THREE.Vector3(0, 0, 0) },
    uJarIntact: { value: 1.0 },
  };
  humusMat.customProgramCacheKey = () => 'humus-world-micronormal-v11';
  humusMat.onBeforeCompile = (shader) => {
    shader.uniforms.uJarCenter = humusUniforms.uJarCenter;
    shader.uniforms.uJarIntact = humusUniforms.uJarIntact;
    shader.vertexShader =
      'uniform vec3 uJarCenter;\nuniform float uJarIntact;\nattribute float aGrainWet;\nvarying float vGrainWet;\nvarying vec3 vSoilWorldPos;\n' +
      shader.vertexShader
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vGrainWet = aGrainWet;`
        )
        .replace(
          '#include <project_vertex>',
          `vec4 mvPosition = vec4( transformed, 1.0 );
          #ifdef USE_INSTANCING
            mvPosition = instanceMatrix * mvPosition;
          #endif
          vec4 soilWorld = modelMatrix * mvPosition;
          vec3 soilRel = soilWorld.xyz - uJarCenter;
          float soilR = length(soilRel.xz);
          float wallBand = uJarIntact * smoothstep(0.24, 0.30, soilRel.y) * (1.0 - smoothstep(0.65, 0.74, soilRel.y));
          if (soilR > 1.045 && wallBand > 0.001) {
            float clampedR = mix(soilR, 1.045, wallBand);
            soilWorld.xz = uJarCenter.xz + soilRel.xz * (clampedR / soilR);
          }
          vSoilWorldPos = soilWorld.xyz;
          mvPosition = viewMatrix * soilWorld;
          gl_Position = projectionMatrix * mvPosition;`
        );

    shader.fragmentShader =
      `uniform vec3 uJarCenter;
      uniform float uJarIntact;
      varying float vGrainWet;
      varying vec3 vSoilWorldPos;
      float soilHash(vec3 p) {
        p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.23));
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      float soilNoise(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(soilHash(i + vec3(0.0,0.0,0.0)), soilHash(i + vec3(1.0,0.0,0.0)), f.x),
              mix(soilHash(i + vec3(0.0,1.0,0.0)), soilHash(i + vec3(1.0,1.0,0.0)), f.x), f.y),
          mix(mix(soilHash(i + vec3(0.0,0.0,1.0)), soilHash(i + vec3(1.0,0.0,1.0)), f.x),
              mix(soilHash(i + vec3(0.0,1.0,1.0)), soilHash(i + vec3(1.0,1.0,1.0)), f.x), f.y),
          f.z
        );
      }
      float soilFbm(vec3 wp) {
        return soilNoise(wp * 85.0) * 0.45 + soilNoise(wp * 220.0) * 0.35 + soilNoise(wp * 520.0) * 0.20;
      }\n` +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float soilGrain = soilFbm(vSoilWorldPos);
          float strataMottle = soilNoise(vec3(vSoilWorldPos.x * 16.0, vSoilWorldPos.y * 44.0, vSoilWorldPos.z * 16.0));
          vec3 peatTone = mix(vec3(0.86, 0.80, 0.74), vec3(1.14, 1.02, 0.86), soilGrain * 0.72 + strataMottle * 0.28);
          diffuseColor.rgb *= (0.66 + 0.62 * soilGrain) * peatTone;
          float barkFiber = smoothstep(0.74, 0.90, soilNoise(vec3(vSoilWorldPos.x * 110.0, vSoilWorldPos.y * 260.0, vSoilWorldPos.z * 110.0) + vec3(5.3, 1.2, 8.7)));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.13, 0.082, 0.044), barkFiber * 0.30);
          float sandSpeck = smoothstep(0.79, 0.94, soilNoise(vSoilWorldPos * 460.0 + vec3(3.1, 7.4, 1.9)));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.125, 0.085), sandSpeck * 0.42);
          vec3 relP = vSoilWorldPos - uJarCenter;
          float rimWet = uJarIntact * smoothstep(0.88, 1.04, length(relP.xz)) * (1.0 - smoothstep(0.70, 0.78, relP.y));
          float capWick = uJarIntact * (1.0 - smoothstep(0.28, 0.44, relP.y));
          diffuseColor.rgb *= (1.0 - rimWet * 0.22) * (1.0 - capWick * 0.22);
          float rimFace = uJarIntact * smoothstep(0.90, 1.01, length(relP.xz));
          float protoBand = smoothstep(0.50, 0.69, relP.y) * (1.0 - smoothstep(0.71, 0.79, relP.y));
          float protoNoise = soilNoise(vSoilWorldPos * 14.0 + vec3(2.3, 0.0, 5.1)) * 0.65 + soilNoise(vSoilWorldPos * 36.0) * 0.35;
          float protoMask = rimFace * protoBand * smoothstep(0.54, 0.76, protoNoise);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.040, 0.064, 0.020), protoMask * 0.70);`
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          vec3 relPN = vSoilWorldPos - uJarCenter;
          float glassPress = uJarIntact * smoothstep(0.960, 1.038, length(relPN.xz)) * smoothstep(0.24, 0.31, relPN.y) * (1.0 - smoothstep(0.66, 0.74, relPN.y));
          vec3 cylN = normalize((viewMatrix * vec4(normalize(vec3(relPN.x, 0.0, relPN.z) + vec3(1e-5, 0.0, 0.0)), 0.0)).xyz);
          float frontAlign = smoothstep(0.0, 0.35, dot(normal, cylN));
          normal = normalize(mix(normal, cylN, glassPress * 0.72 * frontAlign));
          float epsS = 0.0025;
          float scC = soilFbm(vSoilWorldPos);
          vec3 gradN = vec3(
            soilFbm(vSoilWorldPos + vec3(epsS, 0.0, 0.0)) - scC,
            soilFbm(vSoilWorldPos + vec3(0.0, epsS, 0.0)) - scC,
            soilFbm(vSoilWorldPos + vec3(0.0, 0.0, epsS)) - scC
          ) / epsS;
          normal = normalize(normal - (viewMatrix * vec4(gradN, 0.0)).xyz * (0.014 + 0.008 * glassPress));`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          vec3 relPR = vSoilWorldPos - uJarCenter;
          float glintMask = smoothstep(0.68, 0.92, soilNoise(vSoilWorldPos * 195.0));
          float rimWetR = uJarIntact * smoothstep(0.88, 1.04, length(relPR.xz)) * (1.0 - smoothstep(0.70, 0.78, relPR.y));
          float wetGloss = clamp(vGrainWet, 0.0, 1.0);
          float dryRough = mix(0.95, 0.56, smoothstep(0.20, 0.92, wetGloss));
          roughnessFactor = clamp(min(roughnessFactor, dryRough) - 0.05 * glintMask - 0.10 * rimWetR, 0.48, 0.98);`
        );
  };
  const humusInst = new THREE.InstancedMesh(humusGeo, humusMat, capHumus);
  humusInst.castShadow = true;
  humusInst.receiveShadow = true;
  humusInst.frustumCulled = false;
  group.add(humusInst);

  // 3B. Live Millimeter Quartz Sand / Peat / Perlite Micro-Specks bound 1:1 to live humus grains
  const fleckGeo = new THREE.IcosahedronGeometry(1, 0);
  const fleckMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.95,
    metalness: 0.0,
    envMapIntensity: 0.14,
  });
  const microFleckInst = new THREE.InstancedMesh(fleckGeo, fleckMat, capFleck);
  microFleckInst.castShadow = false;
  microFleckInst.receiveShadow = true;
  microFleckInst.frustumCulled = false;
  microFleckInst.count = 0;
  group.add(microFleckInst);

  // 4. Live Surface Stones, Bark Chips & Acorns/Litter (rough angular gravel & bark, zero smooth eggs)
  const pebbleGeo = createClusteredGranuleGeo(makeClusterSpecs(2, 0.36, 0.48, 0.32, 7.1), 5, 3, 0.28, 7.1);
  const pebbleMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    normalMap: textures.floorNormal,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughness: 0.62,
    metalness: 0.06,
    envMapIntensity: 0.34,
  });
  const pebbleInst = new THREE.InstancedMesh(pebbleGeo, pebbleMat, capPebble);
  pebbleInst.castShadow = true;
  pebbleInst.receiveShadow = true;
  pebbleInst.frustumCulled = false;
  group.add(pebbleInst);

  // 4B. Fine Hairline Soil-Wall Roots bound 1:1 to perimeter live humus grains
  const rootHairGeo = createRootHairGeo();
  const rootHairMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.85,
    metalness: 0.0,
    envMapIntensity: 0.25,
  });
  const rootHairInst = new THREE.InstancedMesh(rootHairGeo, rootHairMat, capRoot);
  rootHairInst.castShadow = false;
  rootHairInst.receiveShadow = true;
  rootHairInst.frustumCulled = false;
  rootHairInst.count = 0;
  group.add(rootHairInst);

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
  const fleckOff = new THREE.Vector3();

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

    syncFromGranular(granular, simState = null, physState = null) {
      if (physState) {
        if (physState.jarPos) {
          humusUniforms.uJarCenter.value.set(physState.jarPos.x, physState.jarPos.y, physState.jarPos.z);
        }
        const jq = physState.jarQuat || { x: 0, y: 0, z: 0, w: 1 };
        const upY = 1 - 2 * (jq.x * jq.x + jq.z * jq.z);
        humusUniforms.uJarIntact.value = physState.glassState === 'shattered'
          ? 0.0
          : Math.max(0, Math.min(1, (upY - 0.85) / 0.12));
      }
      const topWet = simState?.soilLayerThetaEff ? simState.soilLayerThetaEff[0] : (simState?.soilThetaEff ?? 0.6);
      const wetDark = 1.0 - Math.min(1, Math.max(0, topWet)) * 0.32;

      let cL = 0;
      let cC = 0;
      let cH = 0;
      let cP = 0;
      let cF = 0;
      let cR = 0;

      for (let i = 0; i < granular.maxGrains; i++) {
        if (!granular.active[i]) continue;
        const k = granular.kind[i];
        const r = granular.rad[i];
        const hue = granular.hue[i];
        const sk = granular.subKind[i];

        dummy.position.set(granular.px[i], granular.py[i], granular.pz[i]);
        dummy.rotation.set(granular.rotX[i], granular.rotY[i], granular.rotZ[i]);

        if (k === GRAIN_LECA && cL < capLeca) {
          dummy.scale.set(r * 1.12, r * 0.96, r * 1.06);
          dummy.updateMatrix();
          lecaInst.setMatrixAt(cL, dummy.matrix);
          const gWetL = granular.moisture ? granular.moisture[i] : (granular.py[i] < 0.21 && granular.insideJar[i] ? 0.92 : 0.35);
          const waterGlow = 0.62 + (1.0 - Math.min(1, Math.max(0, gWetL))) * 0.40;
          cTmp.setHSL(0.020 + hue * 0.044, 0.34 + hue * 0.28, (0.022 + hue * 0.036) * waterGlow);
          lecaInst.setColorAt(cL, cTmp);
          cL++;
        } else if (k === GRAIN_CHARCOAL && cC < capChar) {
          dummy.scale.set(r * 1.32, r * 0.68, r * 1.08);
          dummy.updateMatrix();
          charInst.setMatrixAt(cC, dummy.matrix);
          cTmp.setHSL(0.58, 0.05, 0.0040 + hue * 0.0068);
          charInst.setColorAt(cC, cTmp);
          cC++;
        } else if (k === GRAIN_HUMUS && cH < capHumus) {
          const rXZ = Math.hypot(granular.px[i], granular.pz[i]);
          let pack = 1.0;
          if (granular.insideJar[i] && rXZ > 0.88) {
            const wallPress = Math.min(1, (rXZ - 0.88) / 0.14);
            pack = 1.0 + wallPress * 0.18;
            if (rXZ > 1.010) {
              const pull = 1.010 / rXZ;
              dummy.position.set(granular.px[i] * pull, granular.py[i], granular.pz[i] * pull);
            }
          }
          const depthFactor = granular.insideJar[i]
            ? Math.max(0.54, Math.min(1.0, 0.64 + (granular.py[i] - 0.30) * 0.68))
            : 0.92;
          const peatTop = granular.insideJar[i] && granular.py[i] > 0.62
            ? Math.min(1, (granular.py[i] - 0.62) / 0.14)
            : 0;
          const peatWarmH = peatTop * 0.008;
          const peatWarmL = 1.0 + peatTop * 0.24;
          const gWet = granular.moisture ? granular.moisture[i] : topWet;
          const gWetDark = 1.0 - Math.min(1, Math.max(0, gWet)) * 0.54;
          humusWetArr[cH] = gWet;
          if (sk === 2) {
            dummy.scale.set(r * 1.38 * pack, r * 1.12 * pack, r * 1.32 * pack);
            cTmp.setHSL(0.060 + hue * 0.02 + peatWarmH, 0.44, (0.044 + hue * 0.028) * gWetDark * depthFactor * peatWarmL);
          } else if (sk === 1) {
            dummy.scale.set(r * 1.48 * pack, r * 0.98 * pack, r * 1.36 * pack);
            cTmp.setHSL(0.052 + hue * 0.02 + peatWarmH, 0.54, (0.036 + hue * 0.024) * gWetDark * depthFactor * peatWarmL);
          } else {
            dummy.scale.set(r * 1.44 * pack, r * 1.24 * pack, r * 1.40 * pack);
            cTmp.setHSL(0.048 + hue * 0.020 + peatWarmH, 0.54 + hue * 0.10, (0.029 + hue * 0.022) * gWetDark * depthFactor * peatWarmL);
          }
          dummy.updateMatrix();
          humusInst.setMatrixAt(cH, dummy.matrix);
          humusInst.setColorAt(cH, cTmp);
          cH++;

          if (cR < capRoot && (i % 9 === 0)) {
            const rXZ = Math.hypot(granular.px[i], granular.pz[i]);
            if ((granular.insideJar[i] && rXZ > 0.88 && granular.py[i] > 0.36 && granular.py[i] < 0.68) || !granular.insideJar[i]) {
              const clampPull = granular.insideJar[i] && rXZ > 0.995 ? 0.995 / rXZ : 1.0;
              dummy.position.set(granular.px[i] * clampPull, granular.py[i], granular.pz[i] * clampPull);
              const ang = Math.atan2(granular.pz[i], granular.px[i]);
              dummy.rotation.set(
                Math.sin(i * 1.9) * 0.22,
                ang + Math.PI * 0.5,
                Math.sin(i * 2.7) * 1.15
              );
              const hr = 0.040 + (i % 4) * 0.008;
              dummy.scale.set(hr, hr * (0.9 + hue * 0.4), hr);
              dummy.updateMatrix();
              rootHairInst.setMatrixAt(cR, dummy.matrix);
              cTmp.setHSL(0.088 + hue * 0.018, 0.28, 0.085 + hue * 0.052);
              rootHairInst.setColorAt(cR, cTmp);
              cR++;
            }
          }

          if (cF < capFleck) {
            const specsPer = hue > 0.35 && cF + 1 < capFleck ? 2 : 1;
            for (let m = 0; m < specsPer; m++) {
              const sHash = ((i * 73 + m * 197) % 100) / 100;
              fleckOff.set(
                Math.sin(i * 1.7 + m * 2.4) * r * 0.48,
                Math.cos(i * 2.3 - m * 1.9) * r * 0.44,
                Math.sin(i * 3.1 + m * 1.1) * r * 0.48
              );
              fleckOff.applyQuaternion(dummy.quaternion);
              let fx = granular.px[i] + fleckOff.x;
              let fy = granular.py[i] + fleckOff.y;
              let fz = granular.pz[i] + fleckOff.z;
              if (granular.insideJar[i]) {
                if (granular.py[i] > 0.66 && fy > granular.py[i]) {
                  fy = granular.py[i] - Math.abs(fleckOff.y) * 0.5;
                }
                const fr = Math.hypot(fx, fz);
                if (fr > 1.005) {
                  const fPull = 1.005 / fr;
                  fx *= fPull;
                  fz *= fPull;
                }
              }
              dummy.position.set(fx, fy, fz);
              const fScale = 0.0028 + sHash * 0.0032;
              dummy.scale.set(fScale, fScale * 0.85, fScale * 1.12);
              dummy.updateMatrix();
              microFleckInst.setMatrixAt(cF, dummy.matrix);
              if (sHash < 0.065) {
                // Sparse warm-tan horticultural perlite / pale sand speck
                cTmp.setHSL(0.085, 0.14, 0.095 + sHash * 1.15);
              } else {
                // Fine warm dark peat / bark crumb
                cTmp.setHSL(0.064 + sHash * 0.024, 0.38, 0.022 + sHash * 0.034);
              }
              microFleckInst.setColorAt(cF, cTmp);
              cF++;
            }
          }
        } else if (k === GRAIN_PEBBLE && cP < capPebble) {
          if (sk === 1) {
            // Damp cedar & orchid bark chips
            dummy.scale.set(r * 0.92, r * 0.36, r * 0.68);
            cTmp.setHSL(0.052 + hue * 0.022, 0.50, 0.018 + hue * 0.018);
          } else if (sk === 2) {
            // Russet woodland litter / chestnut acorn bits
            dummy.scale.set(r * 0.68, r * 0.72, r * 0.62);
            cTmp.setHSL(0.062 + hue * 0.020, 0.54, 0.032 + hue * 0.022);
          } else {
            // Subtle crushed dark slate & river gravel
            dummy.scale.set(r * 0.58, r * 0.42, r * 0.52);
            cTmp.setHSL(0.08 + hue * 0.05, 0.08 + hue * 0.05, 0.020 + hue * 0.024);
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
      microFleckInst.count = cF;
      pebbleInst.count = cP;
      rootHairInst.count = cR;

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
        humusWetAttr.needsUpdate = true;
      }
      if (cF > 0) {
        microFleckInst.instanceMatrix.needsUpdate = true;
        if (microFleckInst.instanceColor) microFleckInst.instanceColor.needsUpdate = true;
      }
      if (cP > 0) {
        pebbleInst.instanceMatrix.needsUpdate = true;
        if (pebbleInst.instanceColor) pebbleInst.instanceColor.needsUpdate = true;
      }
      if (cR > 0) {
        rootHairInst.instanceMatrix.needsUpdate = true;
        if (rootHairInst.instanceColor) rootHairInst.instanceColor.needsUpdate = true;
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
