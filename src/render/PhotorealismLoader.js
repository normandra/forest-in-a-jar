import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { terrainHeight } from './terrainAndHardscape.js';

const MODEL_IDS = {
  rocks: 'rock_moss_set_01',
  wood: 'dry_branches_medium_01',
  moss: 'moss_01',
  fern: 'fern_02',
  calathea: 'calathea_orbifolia_01',
};

const TEXTURE_SETS = {
  woodTable: {
    diff: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/wood_table_001/wood_table_001_diff_1k.jpg',
    nor: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/wood_table_001/wood_table_001_nor_gl_1k.jpg',
    arm: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/wood_table_001/wood_table_001_arm_1k.jpg',
  },
  forestGround: {
    diff: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/forrest_ground_01/forrest_ground_01_diff_1k.jpg',
    nor: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/forrest_ground_01/forrest_ground_01_nor_gl_1k.jpg',
    arm: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/forrest_ground_01/forrest_ground_01_arm_1k.jpg',
  },
};

export const HDRI_PRESETS = {
  windowStudio: {
    label: 'Sunlit Loft Window',
    url: 'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/brown_photostudio_02_1k.hdr',
    fogDay: 0x4a443f,
    fogNight: 0x151311,
  },
  forest: {
    label: 'Misty Conifer Glade',
    url: 'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/meadow_2_1k.hdr',
    fogDay: 0x343f2d,
    fogNight: 0x101610,
  },
  nordic: {
    label: 'Nordic Overcast (DS2)',
    url: 'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/kloofendal_48d_partly_cloudy_puresky_1k.hdr',
    fogDay: 0x454f57,
    fogNight: 0x14181e,
  },
  studio: {
    label: 'Warm Studio Softbox',
    url: 'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/studio_small_08_1k.hdr',
    fogDay: 0x3f3c38,
    fogNight: 0x161514,
  },
};

function createRng(seed = 9103) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function buildNormalizedNode(node, targetMaxDim, collectedMats = null, cloneMaterial = false) {
  const clone = node.clone(true);
  clone.position.set(0, 0, 0);
  clone.rotation.set(0, 0, 0);
  clone.scale.set(1, 1, 1);
  clone.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(clone);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const maxDim = Math.max(0.001, size.x, size.y, size.z);
  const scale = targetMaxDim / maxDim;

  const wrapper = new THREE.Group();
  clone.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
  clone.scale.setScalar(scale);
  wrapper.add(clone);

  wrapper.traverse((child) => {
    if (!child.isMesh) return;
    child.castShadow = true;
    child.receiveShadow = true;
    if (child.material) {
      if (cloneMaterial) {
        child.material = Array.isArray(child.material)
          ? child.material.map((m) => m.clone())
          : child.material.clone();
      }
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of mats) {
        m.envMapIntensity = 1.15;
        if (m.transparent && m.alphaTest === 0 && m.opacity >= 0.99) {
          m.transparent = false;
        }
        if (m.alphaMap || (m.map && m.alphaTest > 0)) {
          m.side = THREE.DoubleSide;
          m.alphaTest = Math.max(0.35, m.alphaTest || 0.35);
          m.transparent = false;
        }
        if (typeof m.roughness === 'number' && collectedMats) {
          if (!collectedMats.includes(m)) collectedMats.push(m);
        }
      }
    }
  });

  return wrapper;
}

function clampInsideJar(obj, maxR = 0.90, maxY = 2.02) {
  const vTmp = new THREE.Vector3();
  for (let pass = 0; pass < 3; pass++) {
    obj.updateMatrixWorld(true);
    let worstRatioR = 0;
    let maxVertY = -Infinity;
    obj.traverse((child) => {
      if (!child.isMesh || !child.geometry?.attributes?.position) return;
      const pos = child.geometry.attributes.position;
      const step = Math.max(1, Math.floor(pos.count / 600));
      for (let i = 0; i < pos.count; i += step) {
        vTmp.fromBufferAttribute(pos, i).applyMatrix4(child.matrixWorld);
        const allowedR = vTmp.y <= 1.90
          ? maxR
          : Math.min(maxR, Math.max(0.56, 1.04 - (vTmp.y - 1.90) * 0.44));
        const ratioR = Math.hypot(vTmp.x, vTmp.z) / Math.max(0.25, allowedR);
        if (ratioR > worstRatioR) worstRatioR = ratioR;
        if (vTmp.y > maxVertY) maxVertY = vTmp.y;
      }
    });
    if (worstRatioR <= 1.0 && maxVertY <= maxY) break;
    if (worstRatioR > 1.0) {
      obj.position.x *= 0.88;
      obj.position.z *= 0.88;
      obj.scale.multiplyScalar(Math.max(0.55, 0.96 / worstRatioR));
    }
    if (maxVertY > maxY) {
      const denom = Math.max(0.05, maxVertY - obj.position.y);
      obj.scale.y *= Math.max(0.55, (maxY - obj.position.y) / denom);
    }
  }
}

function collectMeshNodes(gltfScene, nameFilter = null) {
  const found = [];
  gltfScene.traverse((child) => {
    if (child.isMesh && child.geometry) {
      if (!nameFilter || nameFilter(child.name)) found.push(child);
    }
  });
  return found;
}

function applyBotanicalSSS(mat, sharedUniforms, tintHex = 0x8ed43a, gain = 1.0) {
  if (!mat || !sharedUniforms) return;
  const tint = new THREE.Color(tintHex);
  mat.customProgramCacheKey = () => `botanical-sss-v2-${tintHex.toString(16)}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSssSunDir = sharedUniforms.uSssSunDir;
    shader.uniforms.uSssStrength = sharedUniforms.uSssStrength;
    shader.uniforms.uSssTint = { value: tint };
    shader.uniforms.uSssGain = { value: gain };

    shader.vertexShader =
      `varying vec3 vSssWorldPos;
      varying vec3 vSssWorldNormal;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec4 sssWp = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
          vec3 sssWn = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
        #else
          vec4 sssWp = modelMatrix * vec4(transformed, 1.0);
          vec3 sssWn = normalize(mat3(modelMatrix) * objectNormal);
        #endif
        vSssWorldPos = sssWp.xyz;
        vSssWorldNormal = sssWn;`
      );

    shader.fragmentShader =
      `uniform vec3 uSssSunDir;
      uniform float uSssStrength;
      uniform vec3 uSssTint;
      uniform float uSssGain;
      varying vec3 vSssWorldPos;
      varying vec3 vSssWorldNormal;\n` +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `vec3 sssL = normalize(uSssSunDir);
        vec3 sssV = normalize(cameraPosition - vSssWorldPos);
        vec3 sssN = normalize(vSssWorldNormal) * (gl_FrontFacing ? 1.0 : -1.0);
        float backScatter = pow(clamp(dot(sssV, -normalize(sssL + sssN * 0.35)), 0.0, 1.0), 2.3);
        float wrapDiff = clamp((dot(sssN, sssL) + 0.55) / 1.55, 0.0, 1.0);
        float rimGlow = pow(1.0 - clamp(abs(dot(sssN, sssV)), 0.0, 1.0), 2.1);
        outgoingLight += diffuseColor.rgb * uSssTint * (uSssStrength * uSssGain) * (backScatter * 0.95 + wrapDiff * 0.20 + rimGlow * 0.24);
        #include <opaque_fragment>`
      );
  };
  mat.needsUpdate = true;
}

function applyWetSlateShader(mat) {
  if (!mat) return;
  mat.customProgramCacheKey = () => 'slate-wet-cleavage-v3';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      `varying vec3 vSlateWorldPos;
      varying vec3 vSlateWorldNormal;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vSlateWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vSlateWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`
      );

    shader.fragmentShader =
      `varying vec3 vSlateWorldPos;
      varying vec3 vSlateWorldNormal;
      float slateHash(vec3 p) {
        p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.23));
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      float slateNoise(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(slateHash(i + vec3(0,0,0)), slateHash(i + vec3(1,0,0)), f.x),
              mix(slateHash(i + vec3(0,1,0)), slateHash(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(slateHash(i + vec3(0,0,1)), slateHash(i + vec3(1,0,1)), f.x),
              mix(slateHash(i + vec3(0,1,1)), slateHash(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }\n` +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float foliate = slateNoise(vec3(vSlateWorldPos.x * 78.0, vSlateWorldPos.y * 14.0, vSlateWorldPos.z * 78.0)) * 0.65
                        + slateNoise(vec3(vSlateWorldPos.x * 190.0, vSlateWorldPos.y * 36.0, vSlateWorldPos.z * 190.0)) * 0.35;
          float baseWick = 1.0 - smoothstep(0.76, 1.08, vSlateWorldPos.y);
          float crestDry = smoothstep(1.18, 1.62, vSlateWorldPos.y) * smoothstep(0.20, 0.85, normalize(vSlateWorldNormal).y);
          diffuseColor.rgb *= (0.84 + 0.30 * foliate) * (1.0 - baseWick * 0.28);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.16, 1.22, 1.32) + vec3(0.018, 0.022, 0.028), crestDry * 0.42);`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          float mica = smoothstep(0.76, 0.94, slateNoise(vSlateWorldPos * 310.0));
          float baseWickR = 1.0 - smoothstep(0.76, 1.08, vSlateWorldPos.y);
          roughnessFactor = clamp(roughnessFactor - 0.18 * baseWickR - 0.12 * mica, 0.26, 0.94);`
        );
  };
  mat.needsUpdate = true;
}

function applyWetBogwoodShader(mat) {
  if (!mat) return;
  mat.customProgramCacheKey = () => 'bogwood-wet-crevice-v1';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      `varying vec3 vWoodWorldPos;
      varying vec3 vWoodWorldNormal;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vWoodWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWoodWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`
      );

    shader.fragmentShader =
      `varying vec3 vWoodWorldPos;
      varying vec3 vWoodWorldNormal;
      float woodHash(vec3 p) {
        p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.23));
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      float woodNoise(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(woodHash(i + vec3(0,0,0)), woodHash(i + vec3(1,0,0)), f.x),
              mix(woodHash(i + vec3(0,1,0)), woodHash(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(woodHash(i + vec3(0,0,1)), woodHash(i + vec3(1,0,1)), f.x),
              mix(woodHash(i + vec3(0,1,1)), woodHash(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }\n` +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float barkGrain = woodNoise(vec3(vWoodWorldPos.x * 54.0, vWoodWorldPos.y * 16.0, vWoodWorldPos.z * 54.0)) * 0.62
                          + woodNoise(vWoodWorldPos * 145.0) * 0.38;
          float baseWick = 1.0 - smoothstep(0.72, 1.06, vWoodWorldPos.y);
          float upMask = smoothstep(0.38, 0.85, normalize(vWoodWorldNormal).y);
          float mossNoise = woodNoise(vWoodWorldPos * 26.0 + vec3(2.4, 0.7, 4.1)) * 0.65 + woodNoise(vWoodWorldPos * 72.0) * 0.35;
          float mossCrevice = upMask * smoothstep(0.46, 0.78, mossNoise);
          diffuseColor.rgb *= (0.86 + 0.28 * barkGrain) * (1.0 - baseWick * 0.34);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.032, 0.058, 0.016), mossCrevice * 0.42);`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          float baseWickR = 1.0 - smoothstep(0.72, 1.06, vWoodWorldPos.y);
          roughnessFactor = clamp(roughnessFactor - 0.24 * baseWickR, 0.34, 0.94);`
        );
  };
  mat.needsUpdate = true;
}

export class PhotorealismLoader {
  constructor({ renderer, scene, env, hardscape, flora, physics, onRegisterProp = null, isMobile = false }) {
    this.renderer = renderer;
    this.scene = scene;
    this.env = env;
    this.hardscape = hardscape;
    this.flora = flora;
    this.physics = physics;
    this.onRegisterProp = onRegisterProp;
    this.isMobile = isMobile;

    this.gltfLoader = new GLTFLoader();
    this.gltfLoader.setCrossOrigin('anonymous');
    this.rgbeLoader = new RGBELoader();
    this.rgbeLoader.setCrossOrigin('anonymous');
    this.texLoader = new THREE.TextureLoader();
    this.texLoader.setCrossOrigin('anonymous');

    this._hdriCache = new Map();
    this._wetMats = [];
    this.activeHdri = 'windowStudio';
    this.status = {
      loadedModels: 0,
      totalModels: 5,
      hdriLoaded: false,
      pbrLoaded: false,
      activeHdri: 'windowStudio',
      failed: [],
    };
  }

  async init(onStatus = null) {
    const report = () => onStatus?.({ ...this.status });
    report();

    const tasks = [
      this.loadHdri('windowStudio').then((ok) => {
        this.status.hdriLoaded = ok;
        report();
      }),
      this.loadPbrTextures().then((ok) => {
        this.status.pbrLoaded = ok;
        report();
      }),
      this.loadPhotogrammetryModels(() => report()),
    ];
    await Promise.allSettled(tasks);
    report();
    return { ...this.status };
  }

  async loadHdri(presetId = 'nordic') {
    const preset = HDRI_PRESETS[presetId];
    if (!preset) return false;
    this.activeHdri = presetId;
    this.status.activeHdri = presetId;

    try {
      if (this._hdriCache.has(presetId)) {
        const cached = this._hdriCache.get(presetId);
        this.env.setHdriEnvironment(cached.envRT, cached.hdrTex, preset);
        return true;
      }

      const hdrTex = await this.rgbeLoader.loadAsync(preset.url);
      hdrTex.mapping = THREE.EquirectangularReflectionMapping;
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      pmrem.compileEquirectangularShader();
      const envRT = pmrem.fromEquirectangular(hdrTex);
      pmrem.dispose();

      this._hdriCache.set(presetId, { envRT, hdrTex });
      this.env.setHdriEnvironment(envRT, hdrTex, preset);
      return true;
    } catch (_err) {
      this.status.failed.push(`hdri:${presetId}`);
      return false;
    }
  }

  _loadTex(url, srgb = false, repeat = 1) {
    return this.texLoader.loadAsync(url).then((tex) => {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repeat, repeat);
      tex.anisotropy = this.isMobile ? 2 : 8;
      tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tex.needsUpdate = true;
      return tex;
    });
  }

  async loadPbrTextures() {
    let ok = true;
    const [woodRes, floorRes] = await Promise.allSettled([
      Promise.all([
        this._loadTex(TEXTURE_SETS.woodTable.diff, true, 8.5),
        this._loadTex(TEXTURE_SETS.woodTable.nor, false, 8.5),
        this._loadTex(TEXTURE_SETS.woodTable.arm, false, 8.5),
      ]),
      Promise.all([
        this._loadTex(TEXTURE_SETS.forestGround.diff, true, 1.4),
        this._loadTex(TEXTURE_SETS.forestGround.nor, false, 1.4),
        this._loadTex(TEXTURE_SETS.forestGround.arm, false, 1.4),
      ]),
    ]);

    if (woodRes.status === 'fulfilled') {
      const [diff, nor, arm] = woodRes.value;
      const mat = this.env.tableMat;
      mat.color = new THREE.Color(0xa68e78);
      mat.map = diff;
      mat.normalMap = nor;
      mat.normalScale.set(0.76, 0.76);
      mat.aoMap = arm;
      mat.aoMapIntensity = 0.72;
      mat.roughnessMap = arm;
      mat.roughness = 0.48;
      mat.metalness = 0.0;
      mat.envMapIntensity = 0.98;
      mat.needsUpdate = true;
    } else {
      ok = false;
      this.status.failed.push('tex:wood_table_001');
    }

    if (floorRes.status === 'fulfilled') {
      const [diff, nor, arm] = floorRes.value;
      const mat = this.hardscape.humusMat || this.hardscape.floorMat;
      if (mat) {
        mat.map = diff;
        mat.normalMap = nor;
        mat.normalScale.set(1.35, 1.35);
        mat.aoMap = arm;
        mat.aoMapIntensity = 0.85;
        mat.roughnessMap = arm;
        mat.metalness = 0.0;
        mat.envMapIntensity = 0.14;
        mat.needsUpdate = true;
      }
    } else {
      ok = false;
      this.status.failed.push('tex:forrest_ground_01');
    }
    return ok;
  }

  async loadPhotogrammetryModels(onStep = null) {
    const rockRng = createRng(9124);
    const mossRng = createRng(9421);
    const loaders = [
      this._loadRocks(rockRng).then((ok) => {
        if (ok) this.status.loadedModels++;
        else this.status.failed.push('model:rock_moss_set_01');
        onStep?.();
      }),
      this._loadWood().then((ok) => {
        if (ok) this.status.loadedModels++;
        else this.status.failed.push('model:dry_branches_medium_01');
        onStep?.();
      }),
      this._loadMoss(mossRng).then((ok) => {
        if (ok) this.status.loadedModels++;
        else this.status.failed.push('model:moss_01');
        onStep?.();
      }),
      this._loadFerns().then((ok) => {
        if (ok) this.status.loadedModels++;
        else this.status.failed.push('model:fern_02');
        onStep?.();
      }),
      this._loadCalathea().then((ok) => {
        if (ok) this.status.loadedModels++;
        else this.status.failed.push('model:calathea_orbifolia_01');
        onStep?.();
      }),
    ];
    await Promise.allSettled(loaders);
  }

  async _loadPolyHavenGltf(assetId) {
    const mainUrl = `https://dl.polyhaven.org/file/ph-assets/Models/gltf/1k/${assetId}/${assetId}_1k.gltf`;
    const manager = new THREE.LoadingManager();
    manager.setURLModifier((url) => {
      const texIdx = url.indexOf('/textures/');
      if (texIdx !== -1) {
        const file = url.slice(texIdx + '/textures/'.length);
        if (assetId === 'moss_01' && file === 'moss_01_diff_1k.jpg') {
          return 'https://dl.polyhaven.org/file/ph-assets/Models/png/1k/moss_01/moss_01_diff_1k.png';
        }
        return `https://dl.polyhaven.org/file/ph-assets/Models/jpg/1k/${assetId}/${file}`;
      }
      return url;
    });
    const loader = new GLTFLoader(manager);
    loader.setCrossOrigin('anonymous');
    return loader.loadAsync(mainUrl);
  }

  _registerWetMats(mats) {
    for (const m of mats) {
      if (m && typeof m.roughness === 'number' && !this._wetMats.some((e) => e.mat === m)) {
        this._wetMats.push({ mat: m, baseRoughness: m.roughness });
      }
    }
  }

  async _loadRocks(rng) {
    try {
      const gltf = await this._loadPolyHavenGltf(MODEL_IDS.rocks);
      const meshes = collectMeshNodes(gltf.scene);
      if (meshes.length === 0) return false;

      const rockGroup = new THREE.Group();
      const groundedSpecs = [
        { x: 0.05, z: 0.08, dim: 0.82, sx: 0.72, sy: 2.35, sz: 0.68, rotX: 0.02, rotY: 0.92, rad: 0.16 },
        { x: -0.44, z: 0.24, dim: 0.32, sx: 1.0, sy: 1.0, sz: 1.0, rotX: 0.04, rotY: 2.1, rad: 0.12 },
        { x: 0.42, z: -0.22, dim: 0.26, sx: 1.0, sy: 1.0, sz: 1.0, rotX: 0.05, rotY: 1.1, rad: 0.10 },
      ];
      const meshOrder = [2, 1, 2];
      const mats = [];
      const gw = this.physics?.granular;
      const sampleY = (sx, sz) =>
        gw ? gw.sampleSoilY(sx, sz, terrainHeight(sx, sz)) : terrainHeight(sx, sz);
      for (let i = 0; i < groundedSpecs.length; i++) {
        const gs = groundedSpecs[i];
        const src = meshes[meshOrder[i] % meshes.length];
        const rockMats = [];
        const rock = buildNormalizedNode(src, gs.dim, rockMats, true);
        const tint = i === 0 ? 0x9cb4c8 : 0xc2cac4;
        for (const m of rockMats) {
          if (m.color) m.color.multiply(new THREE.Color(tint));
          applyWetSlateShader(m);
          if (!mats.includes(m)) mats.push(m);
        }
        rock.scale.set(
          rock.scale.x * (gs.sx || 1),
          rock.scale.y * (gs.sy || 1),
          rock.scale.z * (gs.sz || 1)
        );
        const soilY = Math.min(
          sampleY(gs.x, gs.z),
          sampleY(gs.x, gs.z + 0.14),
          sampleY(gs.x - 0.12, gs.z + 0.08),
          sampleY(gs.x + 0.12, gs.z + 0.08)
        );
        rock.position.set(gs.x, soilY, gs.z);
        rock.rotation.set(gs.rotX, gs.rotY + rng() * 0.25, 0);
        rockGroup.add(rock);
        clampInsideJar(rock, 0.72, 1.85);
        rock.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(rock);
        const embed = i === 0 ? 0.22 : 0.14;
        rock.position.y += (soilY - embed) - box.min.y;

        this.onRegisterProp?.({
          id: `photo_rock_${i}`,
          kind: 'rock',
          obj: rock,
          radius: gs.rad,
          mass: 0.78,
          origLocalPos: rock.position.clone(),
          origLocalQuat: rock.quaternion.clone(),
        });
      }
      this._registerWetMats(mats);
      this.hardscape.group.add(rockGroup);
      this.hardscape.photoRockGroup = rockGroup;
      if (this.hardscape.proceduralRocks) this.hardscape.proceduralRocks.visible = false;
      this.physics?.unregisterPropsByPrefix('proc_rock_');
      return true;
    } catch (_err) {
      return false;
    }
  }

  async _loadWood() {
    try {
      const gltf = await this._loadPolyHavenGltf(MODEL_IDS.wood);
      const meshes = collectMeshNodes(gltf.scene);
      if (meshes.length === 0) return false;

      const woodGroup = new THREE.Group();
      const mats = [];
      const gw = this.physics?.granular;
      const mainBranch = buildNormalizedNode(meshes[meshes.length - 1], 1.38, mats);
      const mainSoilY = gw ? gw.sampleSoilY(-0.28, -0.20, terrainHeight(-0.28, -0.20)) : terrainHeight(-0.28, -0.20);
      mainBranch.position.set(-0.28, mainSoilY - 0.08, -0.20);
      mainBranch.rotation.set(0.20, 0.68, -0.38);
      woodGroup.add(mainBranch);
      clampInsideJar(mainBranch, 0.80, 2.15);

      this.onRegisterProp?.({
        id: 'photo_wood_main',
        kind: 'wood',
        obj: mainBranch,
        radius: 0.14,
        mass: 0.45,
        spheres: [
          { ox: 0.0, oy: 0.12, oz: 0.0, r: 0.13 },
          { ox: 0.0, oy: 0.42, oz: 0.0, r: 0.11 },
          { ox: 0.0, oy: 0.72, oz: 0.0, r: 0.08 },
        ],
        origLocalPos: mainBranch.position.clone(),
        origLocalQuat: mainBranch.quaternion.clone(),
      });
      this.flora.attachVinesToWood(mainBranch);

      if (meshes.length > 1) {
        const sideTwig = buildNormalizedNode(meshes[0], 0.82, mats);
        const twigSoilY = gw ? gw.sampleSoilY(-0.12, -0.05, terrainHeight(-0.12, -0.05)) : terrainHeight(-0.12, -0.05);
        sideTwig.position.set(-0.12, twigSoilY - 0.03, -0.05);
        sideTwig.rotation.set(-0.36, -0.82, 0.48);
        woodGroup.add(sideTwig);
        clampInsideJar(sideTwig, 0.86, 1.82);

        this.onRegisterProp?.({
          id: 'photo_wood_twig',
          kind: 'wood',
          obj: sideTwig,
          radius: 0.10,
          mass: 0.25,
          spheres: [
            { ox: 0.0, oy: 0.10, oz: 0.0, r: 0.09 },
            { ox: 0.0, oy: 0.35, oz: 0.0, r: 0.07 },
          ],
          origLocalPos: sideTwig.position.clone(),
          origLocalQuat: sideTwig.quaternion.clone(),
        });
      }

      for (const m of mats) {
        if (m.color) m.color.multiply(new THREE.Color(0xb8a898));
        applyWetBogwoodShader(m);
      }
      this._registerWetMats(mats);
      this.hardscape.group.add(woodGroup);
      this.hardscape.photoWoodGroup = woodGroup;
      if (this.hardscape.proceduralWood) this.hardscape.proceduralWood.visible = false;
      this.physics?.unregisterPropsByPrefix('proc_wood');
      return true;
    } catch (_err) {
      return false;
    }
  }

  async _loadMoss(rng) {
    try {
      const gltf = await this._loadPolyHavenGltf(MODEL_IDS.moss);
      const meshes = collectMeshNodes(gltf.scene).slice(0, 4);
      if (meshes.length === 0) return false;

      const chunks = this.flora.mossChunks;
      const mats = [];
      const mossBindings = [];
      const totalTufts = this.isMobile ? 640 : 2600;
      const perVariant = Math.floor(totalTufts / meshes.length);
      const dummy = new THREE.Object3D();
      const cTmp = new THREE.Color();

      for (let v = 0; v < meshes.length; v++) {
        const src = meshes[v];
        const geom = src.geometry.clone();
        geom.computeBoundingBox();
        const b = geom.boundingBox;
        const size = new THREE.Vector3();
        b.getSize(size);
        const maxD = Math.max(0.001, size.x, size.y, size.z);
        const normScale = 0.175 / maxD;
        geom.translate(-(b.min.x + b.max.x) * 0.5, -b.min.y, -(b.min.z + b.max.z) * 0.5);
        geom.scale(normScale, normScale, normScale);

        const mat = Array.isArray(src.material) ? src.material[0].clone() : src.material.clone();
        mat.color = new THREE.Color(0xffffff);
        mat.side = THREE.DoubleSide;
        mat.transparent = false;
        mat.alphaTest = 0.42;
        mat.alphaToCoverage = true;
        mat.envMapIntensity = 1.05;
        if (this.flora?.sssUniforms) applyBotanicalSSS(mat, this.flora.sssUniforms, 0xb4eb48, 0.62);
        mats.push(mat);

        const inst = new THREE.InstancedMesh(geom, mat, perVariant);
        inst.castShadow = false;
        inst.receiveShadow = true;
        const items = [];

        for (let i = 0; i < perVariant; i++) {
          const chunkIdx = (i + v * 7) % chunks.length;
          const ch = chunks[chunkIdx];
          const ang = rng() * Math.PI * 2;
          const rOff = Math.sqrt(rng()) * (ch.r * 0.90);
          let lx = Math.cos(ang) * rOff;
          let lz = Math.sin(ang) * rOff;
          const wr = Math.hypot(ch.obj.position.x + lx, ch.obj.position.z + lz);
          if (wr > 0.985) {
            const pull = 0.985 / wr;
            lx = (ch.obj.position.x + lx) * pull - ch.obj.position.x;
            lz = (ch.obj.position.z + lz) * pull - ch.obj.position.z;
          }
          const wx = ch.obj.position.x + lx;
          const wz = ch.obj.position.z + lz;
          const distLeft2 = (wx + 0.44) * (wx + 0.44) + (wz - 0.34) * (wz - 0.34);
          const distRight2 = (wx - 0.46) * (wx - 0.46) + (wz - 0.28) * (wz - 0.28);
          const distCollar2 = (wx - 0.04) * (wx - 0.04) + (wz - 0.24) * (wz - 0.24);
          const moundLift =
            0.068 * Math.exp(-distLeft2 / 0.17) +
            0.056 * Math.exp(-distRight2 / 0.16) -
            0.024 * Math.exp(-distCollar2 / 0.085);
          const domeFrac = Math.max(0, 1 - rOff / (ch.r * 1.25));
          const ly = Math.max(-0.022, domeFrac * ch.r * 0.34 + moundLift - 0.014);

          dummy.position.set(lx, ly, lz);
          dummy.rotation.set((rng() - 0.5) * 0.35, rng() * Math.PI * 2, (rng() - 0.5) * 0.35);
          const s = (0.88 + rng() * 0.92) * Math.max(0.75, 1.0 + moundLift * 3.0);
          dummy.scale.set(s, s * (0.85 + rng() * 0.4), s);
          dummy.updateMatrix();

          const localMat = dummy.matrix.clone();
          items.push({ chunkIdx, localMat });
          inst.setMatrixAt(i, localMat);
          const sunBias = Math.min(1, Math.max(0, (-wx + 0.55) / 1.15));
          const sunlit = Math.min(1, domeFrac * 0.52 + sunBias * 0.64 + moundLift * 5.0 + rng() * 0.12);
          cTmp.setHSL(0.385 - sunlit * 0.175, 0.62 + sunlit * 0.16, 0.032 + Math.pow(sunlit, 1.48) * 0.42);
          inst.setColorAt(i, cTmp);
        }
        inst.instanceMatrix.needsUpdate = true;
        if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
        mossBindings.push({ inst, items });
      }

      this.flora.registerPhotogrammetryFlora({ mossBindings, materials: mats });
      return true;
    } catch (_err) {
      return false;
    }
  }

  async _loadFerns() {
    try {
      const gltf = await this._loadPolyHavenGltf(MODEL_IDS.fern);
      const meshes = collectMeshNodes(gltf.scene);
      if (meshes.length === 0) return false;

      const placements = [
        { x: -0.32, z: -0.30, dim: 1.64, sx: 0.96, sy: 2.04, yaw: 0.48, tilt: 0.25 },
        { x: 0.24, z: -0.30, dim: 1.80, sx: 0.96, sy: 2.22, yaw: 1.86, tilt: 0.29 },
        { x: 0.05, z: -0.38, dim: 1.50, sx: 0.92, sy: 1.88, yaw: 1.32, tilt: 0.16 },
        { x: -0.46, z: 0.02, dim: 1.02, sx: 0.88, sy: 1.42, yaw: 4.45, tilt: 0.16 },
        { x: 0.46, z: -0.02, dim: 1.00, sx: 0.88, sy: 1.38, yaw: 3.18, tilt: 0.15 },
        { x: 0.34, z: -0.22, dim: 0.94, sx: 0.86, sy: 1.32, yaw: 5.15, tilt: 0.14 },
      ];
      const ferns = [];
      const mats = [];
      const gw = this.physics?.granular;

      const fernTints = [0xa8de6c, 0x8ec958, 0x8cc85c, 0x98d464, 0x5f983d, 0x6ca446];
      const fernRough = [0.46, 0.50, 0.54, 0.52, 0.44, 0.48];

      for (let i = 0; i < placements.length; i++) {
        const pl = placements[i];
        const src = meshes[i % meshes.length];
        const perMats = [];
        const fernObj = buildNormalizedNode(src, pl.dim, perMats, true);
        for (const m of perMats) {
          m.color = new THREE.Color(fernTints[i % fernTints.length]);
          m.emissive = new THREE.Color(0x0f2a08);
          m.emissiveIntensity = 0.06;
          m.roughness = fernRough[i % fernRough.length];
          m.envMapIntensity = 0.52;
          if (this.flora?.sssUniforms) applyBotanicalSSS(m, this.flora.sssUniforms, 0xaef04c, 1.35);
          if (!mats.includes(m)) mats.push(m);
        }
        fernObj.scale.set(pl.sx, pl.sy, pl.sx);
        const root = new THREE.Group();
        const soilY = gw ? gw.sampleSoilY(pl.x, pl.z, terrainHeight(pl.x, pl.z)) : terrainHeight(pl.x, pl.z);
        root.position.set(pl.x, soilY - 0.075, pl.z);
        const pivot = new THREE.Group();
        pivot.rotation.y = pl.yaw;
        pivot.rotation.x = pl.tilt;
        pivot.add(fernObj);
        root.add(pivot);
        clampInsideJar(root, 0.84, 2.54);
        ferns.push({ id: `photo_fern_${i}`, root, pivot, baseTilt: pl.tilt, yaw: pl.yaw, phase: i * 1.9 });

        this.onRegisterProp?.({
          id: `photo_fern_${i}`,
          kind: 'fern',
          obj: root,
          radius: 0.085,
          mass: 0.25,
          origLocalPos: root.position.clone(),
          origLocalQuat: root.quaternion.clone(),
        });
      }

      this.flora.registerPhotogrammetryFlora({ ferns, materials: mats });
      this.physics?.unregisterPropsByPrefix('proc_fern_');
      return true;
    } catch (_err) {
      return false;
    }
  }

  async _loadCalathea() {
    try {
      const gltf = await this._loadPolyHavenGltf(MODEL_IDS.calathea);
      const meshes = collectMeshNodes(gltf.scene);
      if (meshes.length === 0) return false;

      const placements = [
        { x: -0.48, z: -0.02, dim: 0.48, yaw: 0.55, pitch: 0.05 },
        { x: 0.48, z: -0.04, dim: 0.46, yaw: 2.35, pitch: 0.06 },
        { x: -0.36, z: -0.20, dim: 0.45, yaw: 4.2, pitch: 0.05 },
      ];
      const calathea = [];
      const mats = [];
      const gw = this.physics?.granular;

      const calTints = [0xb8e490, 0x98cc76, 0xa8da82];
      const calRough = [0.42, 0.48, 0.44];

      for (let i = 0; i < placements.length; i++) {
        const pl = placements[i];
        const src = meshes[i % meshes.length];
        const perMats = [];
        const plantObj = buildNormalizedNode(src, pl.dim, perMats, true);
        for (const m of perMats) {
          m.color = new THREE.Color(calTints[i % calTints.length]);
          m.emissive = new THREE.Color(0x0d2608);
          m.emissiveIntensity = 0.04;
          m.roughness = calRough[i % calRough.length];
          m.envMapIntensity = 0.58;
          if (this.flora?.sssUniforms) applyBotanicalSSS(m, this.flora.sssUniforms, 0x84cc3e, 0.85);
          if (!mats.includes(m)) mats.push(m);
        }
        const root = new THREE.Group();
        const soilY = gw ? gw.sampleSoilY(pl.x, pl.z, terrainHeight(pl.x, pl.z)) : terrainHeight(pl.x, pl.z);
        root.position.set(pl.x, soilY - 0.025, pl.z);
        const pivot = new THREE.Group();
        pivot.rotation.y = pl.yaw;
        pivot.rotation.x = pl.pitch;
        pivot.add(plantObj);
        root.add(pivot);
        clampInsideJar(root, 0.82, 1.84);
        calathea.push({ id: `photo_calathea_${i}`, root, pivot, basePitch: pl.pitch, yaw: pl.yaw, phase: i * 2.3 });

        this.onRegisterProp?.({
          id: `photo_calathea_${i}`,
          kind: 'calathea',
          obj: root,
          radius: 0.08,
          mass: 0.22,
          origLocalPos: root.position.clone(),
          origLocalQuat: root.quaternion.clone(),
        });
      }

      this.flora.registerPhotogrammetryFlora({ calathea, materials: mats });
      this.physics?.unregisterProp('proc_fit_0');
      this.physics?.unregisterProp('proc_fit_2');
      return true;
    } catch (_err) {
      return false;
    }
  }

  updateWetness(simState) {
    if (this._wetMats.length === 0) return;
    const hum = Math.min(1, Math.max(0, (simState.relativeHumidityPct - 45) / 55));
    const soil = simState.soilLayerThetaEff ? simState.soilLayerThetaEff[0] : simState.soilThetaEff;
    const wet = Math.min(1, hum * 0.65 + soil * 0.35);
    for (let i = 0; i < this._wetMats.length; i++) {
      const entry = this._wetMats[i];
      entry.mat.roughness = Math.max(0.16, entry.baseRoughness * (1 - wet * 0.36));
    }
  }
}
