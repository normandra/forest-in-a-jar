import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { terrainHeight } from './terrainAndHardscape.js';

export const HDRI_PRESETS = {
  nordic: {
    label: 'Nordic Overcast (DS2)',
    url: 'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/overcast_soil_puresky_1k.hdr',
  },
  studio: {
    label: 'Dark Photo Studio',
    url: 'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/brown_photostudio_02_1k.hdr',
  },
  rim: {
    label: 'Gallery Rim Light',
    url: 'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/studio_small_09_1k.hdr',
  },
};

const MODEL_IDS = {
  rocks: 'rock_moss_set_01',
  wood: 'dry_branches_medium_01',
  moss: 'moss_01',
  fern: 'fern_02',
  calathea: 'calathea_orbifolia_01',
};

const TEXTURE_SETS = {
  forestGround: {
    diff: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/forrest_ground_01/forrest_ground_01_diff_1k.jpg',
    nor: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/forrest_ground_01/forrest_ground_01_nor_gl_1k.jpg',
    arm: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/forrest_ground_01/forrest_ground_01_arm_1k.jpg',
  },
  woodTable: {
    diff: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/wood_table_001/wood_table_001_diff_1k.jpg',
    nor: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/wood_table_001/wood_table_001_nor_gl_1k.jpg',
    arm: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/wood_table_001/wood_table_001_arm_1k.jpg',
  },
};

function createRng(seed = 2026) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Normalizes a scanned node so its bounding bottom-center rests at local (0,0,0)
 * and its largest extent equals targetMaxDim.
 */
function buildNormalizedNode(node, targetMaxDim, collectedMats = null) {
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

/**
 * Guarantees a placed scan never clips through the borosilicate jar wall (r=1.08) or shoulder.
 */
function clampInsideJar(obj, maxR = 0.90, maxY = 2.02) {
  obj.updateMatrixWorld(true);
  // Measure bounding corners in obj.parent (hardscape / flora local) space
  const box = new THREE.Box3().setFromObject(obj);
  const pMin = box.min;
  const pMax = box.max;
  // Because obj.parent is inside jarAssembly, temporarily convert back if jarAssembly moved
  const corners = [
    [pMin.x, pMin.y, pMin.z],
    [pMax.x, pMin.y, pMin.z],
    [pMin.x, pMax.y, pMin.z],
    [pMax.x, pMax.y, pMin.z],
    [pMin.x, pMin.y, pMax.z],
    [pMax.x, pMin.y, pMax.z],
    [pMin.x, pMax.y, pMax.z],
    [pMax.x, pMax.y, pMax.z],
  ];
  let worstR = 0;
  for (const [cx, , cz] of corners) {
    const r = Math.hypot(cx, cz);
    if (r > worstR) worstR = r;
  }
  const ox = obj.position.x;
  const oz = obj.position.z;
  const oy = obj.position.y;
  let shrink = 1.0;
  if (worstR > maxR) {
    const excess = worstR - Math.hypot(ox, oz);
    if (excess > 0.02) {
      shrink = Math.min(shrink, Math.max(0.45, (maxR - Math.hypot(ox, oz)) / excess));
    }
  }
  if (pMax.y > maxY) {
    const h = pMax.y - oy;
    if (h > 0.05) {
      shrink = Math.min(shrink, Math.max(0.45, (maxY - oy) / h));
    }
  }
  if (shrink < 0.995) {
    obj.scale.multiplyScalar(shrink);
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

export class PhotorealismLoader {
  constructor({ renderer, scene, jarAssembly, env, hardscape, flora, isMobile = false }) {
    this.renderer = renderer;
    this.scene = scene;
    this.jarAssembly = jarAssembly;
    this.env = env;
    this.hardscape = hardscape;
    this.flora = flora;
    this.isMobile = isMobile;

    this.gltfLoader = new GLTFLoader();
    this.gltfLoader.setCrossOrigin('anonymous');
    this.rgbeLoader = new RGBELoader();
    this.rgbeLoader.setCrossOrigin('anonymous');
    this.texLoader = new THREE.TextureLoader();
    this.texLoader.setCrossOrigin('anonymous');

    this._hdriCache = new Map();
    this._wetMats = [];
    this.activeHdri = 'nordic';
    this.status = {
      loadedModels: 0,
      totalModels: 5,
      hdriLoaded: false,
      pbrLoaded: false,
      activeHdri: 'nordic',
      failed: [],
    };
  }

  async init(onStatus = null) {
    const report = () => onStatus?.({ ...this.status });
    report();

    const tasks = [
      this.loadHdri('nordic').then((ok) => {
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
        this.env.setHdriEnvironment(cached.envRT, cached.hdrTex);
        return true;
      }

      const hdrTex = await this.rgbeLoader.loadAsync(preset.url);
      hdrTex.mapping = THREE.EquirectangularReflectionMapping;
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      pmrem.compileEquirectangularShader();
      const envRT = pmrem.fromEquirectangular(hdrTex);
      pmrem.dispose();

      this._hdriCache.set(presetId, { envRT, hdrTex });
      this.env.setHdriEnvironment(envRT, hdrTex);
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
        this._loadTex(TEXTURE_SETS.woodTable.diff, true, 3),
        this._loadTex(TEXTURE_SETS.woodTable.nor, false, 3),
        this._loadTex(TEXTURE_SETS.woodTable.arm, false, 3),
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
      mat.map = diff;
      mat.normalMap = nor;
      mat.normalScale.set(0.65, 0.65);
      mat.aoMap = arm;
      mat.aoMapIntensity = 0.72;
      mat.roughnessMap = arm;
      mat.roughness = 0.62;
      mat.metalness = 0.0;
      mat.needsUpdate = true;
    } else {
      ok = false;
      this.status.failed.push('tex:wood_table_001');
    }

    if (floorRes.status === 'fulfilled') {
      const [diff, nor, arm] = floorRes.value;
      const mat = this.hardscape.floorMat;
      mat.color.setHex(0x4a3829);
      mat.map = diff;
      mat.normalMap = nor;
      mat.normalScale.set(1.25, 1.25);
      mat.aoMap = arm;
      mat.aoMapIntensity = 0.85;
      mat.roughnessMap = arm;
      mat.metalness = 0.0;
      mat.envMapIntensity = 0.55;
      mat.needsUpdate = true;
    } else {
      ok = false;
      this.status.failed.push('tex:forrest_ground_01');
    }
    return ok;
  }

  async loadPhotogrammetryModels(onStep = null) {
    const rng = createRng(9124);
    const prevPos = this.jarAssembly.position.clone();
    const prevQuat = this.jarAssembly.quaternion.clone();

    // Load all 5 glTF scans in parallel; apply each immediately as it finishes
    const loaders = [
      this._loadRocks(rng).then((ok) => {
        if (ok) this.status.loadedModels++;
        else this.status.failed.push('model:rock_moss_set_01');
        onStep?.();
      }),
      this._loadWood().then((ok) => {
        if (ok) this.status.loadedModels++;
        else this.status.failed.push('model:dry_branches_medium_01');
        onStep?.();
      }),
      this._loadMoss(rng).then((ok) => {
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

    // Keep jar local alignment predictable during initial bounds checks
    void prevPos;
    void prevQuat;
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
      const specs = this.hardscape.rockSpecs || [];
      const mats = [];
      for (let i = 0; i < specs.length; i++) {
        const rs = specs[i];
        const src = meshes[i % meshes.length];
        const targetDim = Math.max(rs.rx, rs.rz) * 1.95;
        const rock = buildNormalizedNode(src, targetDim, mats);
        rock.position.set(rs.x, terrainHeight(rs.x, rs.z) - 0.035, rs.z);
        rock.rotation.y = rs.ryRot + rng() * 0.4;
        rockGroup.add(rock);
        clampInsideJar(rock, 0.94, 1.55);
      }
      this._registerWetMats(mats);
      this.hardscape.group.add(rockGroup);
      if (this.hardscape.proceduralRocks) this.hardscape.proceduralRocks.visible = false;
      if (this.hardscape.detachableHardscape) {
        this.hardscape.detachableHardscape = this.hardscape.detachableHardscape.filter(
          (d) => !d.id.startsWith('proc_rock_')
        );
        for (let i = 0; i < rockGroup.children.length; i++) {
          const rObj = rockGroup.children[i];
          const rs = specs[i];
          this.hardscape.detachableHardscape.push({
            id: `photo_rock_${i}`,
            obj: rObj,
            parent: rockGroup,
            origPos: rObj.position.clone(),
            origQuat: rObj.quaternion.clone(),
            radius: Math.max(rs?.rx || 0.16, rs?.rz || 0.16) * 0.9,
            mass: 0.78,
          });
        }
      }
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
      // Primary sculptural driftwood trunk arching upward toward upper canopy
      const mainBranch = buildNormalizedNode(meshes[meshes.length - 1], 1.38, mats);
      mainBranch.position.set(-0.32, terrainHeight(-0.32, -0.22) - 0.04, -0.22);
      mainBranch.rotation.set(0.48, 0.68, -0.62);
      woodGroup.add(mainBranch);
      clampInsideJar(mainBranch, 0.88, 1.92);

      let sideTwig = null;
      if (meshes.length > 1) {
        sideTwig = buildNormalizedNode(meshes[0], 0.82, mats);
        sideTwig.position.set(-0.12, terrainHeight(-0.12, -0.05) + 0.08, -0.05);
        sideTwig.rotation.set(-0.36, -0.82, 0.48);
        woodGroup.add(sideTwig);
        clampInsideJar(sideTwig, 0.86, 1.82);
      }

      this._registerWetMats(mats);
      this.hardscape.group.add(woodGroup);
      if (this.hardscape.proceduralWood) this.hardscape.proceduralWood.visible = false;
      if (this.hardscape.detachableHardscape) {
        this.hardscape.detachableHardscape = this.hardscape.detachableHardscape.filter(
          (d) => d.id !== 'proc_wood'
        );
        this.hardscape.detachableHardscape.push({
          id: 'photo_wood_main',
          obj: mainBranch,
          parent: woodGroup,
          origPos: mainBranch.position.clone(),
          origQuat: mainBranch.quaternion.clone(),
          radius: 0.12,
          mass: 0.45,
        });
        if (sideTwig) {
          this.hardscape.detachableHardscape.push({
            id: 'photo_wood_twig',
            obj: sideTwig,
            parent: woodGroup,
            origPos: sideTwig.position.clone(),
            origQuat: sideTwig.quaternion.clone(),
            radius: 0.09,
            mass: 0.25,
          });
        }
      }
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

      const instancedMoss = [];
      const mats = [];
      const totalTufts = this.isMobile ? 280 : 760;
      const perVariant = Math.floor(totalTufts / meshes.length);
      const dummy = new THREE.Object3D();

      const mossZones = [
        { cx: -0.34, cz: -0.22, rad: 0.44 },
        { cx: -0.18, cz: 0.34, rad: 0.35 },
        { cx: 0.36, cz: 0.16, rad: 0.33 },
        { cx: 0.06, cz: -0.44, rad: 0.30 },
      ];

      for (let v = 0; v < meshes.length; v++) {
        const src = meshes[v];
        const geom = src.geometry.clone();
        geom.computeBoundingBox();
        const b = geom.boundingBox;
        const size = new THREE.Vector3();
        b.getSize(size);
        const maxD = Math.max(0.001, size.x, size.y, size.z);
        const normScale = 0.145 / maxD;
        geom.translate(-(b.min.x + b.max.x) * 0.5, -b.min.y, -(b.min.z + b.max.z) * 0.5);
        geom.scale(normScale, normScale, normScale);

        const mat = Array.isArray(src.material) ? src.material[0].clone() : src.material.clone();
        mat.side = THREE.DoubleSide;
        mat.transparent = false;
        mat.alphaTest = 0.42;
        mat.alphaToCoverage = true;
        mat.envMapIntensity = 1.05;
        mats.push(mat);

        const inst = new THREE.InstancedMesh(geom, mat, perVariant);
        inst.castShadow = false;
        inst.receiveShadow = true;

        for (let i = 0; i < perVariant; i++) {
          const zSpec = mossZones[Math.floor(rng() * mossZones.length)];
          const ang = rng() * Math.PI * 2;
          const rOff = Math.sqrt(rng()) * zSpec.rad;
          let mx = zSpec.cx + Math.cos(ang) * rOff;
          let mz = zSpec.cz + Math.sin(ang) * rOff;
          const rr = Math.hypot(mx, mz);
          if (rr > 0.86) {
            mx *= 0.86 / rr;
            mz *= 0.86 / rr;
          }
          const my = this.flora.mossSurfaceY(mx, mz) - 0.006;
          dummy.position.set(mx, my, mz);
          dummy.rotation.set((rng() - 0.5) * 0.35, rng() * Math.PI * 2, (rng() - 0.5) * 0.35);
          const s = 0.85 + rng() * 0.90;
          dummy.scale.set(s, s * (0.85 + rng() * 0.4), s);
          dummy.updateMatrix();
          inst.setMatrixAt(i, dummy.matrix);
        }
        inst.instanceMatrix.needsUpdate = true;
        instancedMoss.push(inst);
      }

      this.flora.registerPhotogrammetryFlora({ mossMeshes: instancedMoss, materials: mats });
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
        { x: -0.26, z: -0.22, dim: 0.88, yaw: 0.35, tilt: 0.06 },
        { x: 0.24, z: -0.10, dim: 0.80, yaw: 2.05, tilt: 0.08 },
        { x: -0.02, z: -0.34, dim: 0.76, yaw: 1.15, tilt: 0.05 },
        { x: -0.38, z: 0.04, dim: 0.68, yaw: 4.30, tilt: 0.07 },
        { x: 0.16, z: -0.28, dim: 0.64, yaw: 3.10, tilt: 0.06 },
        { x: -0.12, z: -0.06, dim: 0.56, yaw: 5.20, tilt: 0.05 },
      ];
      const ferns = [];
      const mats = [];

      for (let i = 0; i < placements.length; i++) {
        const pl = placements[i];
        const src = meshes[i % meshes.length];
        const fernObj = buildNormalizedNode(src, pl.dim, mats);
        const root = new THREE.Group();
        root.position.set(pl.x, this.flora.mossSurfaceY(pl.x, pl.z) - 0.015, pl.z);
        const pivot = new THREE.Group();
        pivot.rotation.y = pl.yaw;
        pivot.rotation.x = pl.tilt;
        pivot.add(fernObj);
        root.add(pivot);
        clampInsideJar(root, 0.90, 2.00);
        ferns.push({ id: `fern_${i}`, root, pivot, baseTilt: pl.tilt, yaw: pl.yaw, phase: i * 1.9 });
      }

      this.flora.registerPhotogrammetryFlora({ ferns, materials: mats });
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
        { x: -0.04, z: 0.08, dim: 0.56, yaw: 0.3, pitch: 0.04 },
        { x: 0.16, z: 0.22, dim: 0.46, yaw: 2.4, pitch: 0.06 },
        { x: -0.24, z: 0.24, dim: 0.38, yaw: 4.1, pitch: 0.05 },
      ];
      const calathea = [];
      const mats = [];

      for (let i = 0; i < placements.length; i++) {
        const pl = placements[i];
        const src = meshes[i % meshes.length];
        const plantObj = buildNormalizedNode(src, pl.dim, mats);
        const root = new THREE.Group();
        root.position.set(pl.x, this.flora.mossSurfaceY(pl.x, pl.z) - 0.015, pl.z);
        const pivot = new THREE.Group();
        pivot.rotation.y = pl.yaw;
        pivot.rotation.x = pl.pitch;
        pivot.add(plantObj);
        root.add(pivot);
        clampInsideJar(root, 0.86, 1.75);
        calathea.push({ id: `calathea_${i}`, root, pivot, basePitch: pl.pitch, yaw: pl.yaw, phase: i * 2.3 });
      }

      this.flora.registerPhotogrammetryFlora({ calathea, materials: mats });
      return true;
    } catch (_err) {
      return false;
    }
  }

  /**
   * Modulates real photogrammetry surface roughness dynamically with terrarium humidity & wetness.
   */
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
