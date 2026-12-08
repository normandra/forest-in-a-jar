import * as THREE from 'three';

/**
 * Renders live world-space Springtails (Collembola) and Dwarf White Isopods (Trichorhina tomentosa)
 * tracking live simulated soil & spilled moss height in GranularWorld.
 */
export function buildMicrofauna(worldRoot, surfaceHeightFn) {
  const group = new THREE.Group();
  worldRoot.add(group);

  const sprGeo = new THREE.CapsuleGeometry(0.0028, 0.0075, 4, 6);
  sprGeo.rotateX(Math.PI / 2);
  const sprMat = new THREE.MeshStandardMaterial({
    color: 0xdcd8c8,
    roughness: 0.42,
    metalness: 0.04,
    emissive: 0x000000,
    emissiveIntensity: 0.0,
  });
  const maxSpringtails = 220;
  const sprMesh = new THREE.InstancedMesh(sprGeo, sprMat, maxSpringtails);
  sprMesh.frustumCulled = false;
  sprMesh.castShadow = false;
  group.add(sprMesh);

  const isoGeo = new THREE.SphereGeometry(0.0102, 10, 12);
  const isoPos = isoGeo.attributes.position;
  for (let i = 0; i < isoPos.count; i++) {
    const px = isoPos.getX(i);
    const py = isoPos.getY(i);
    const pz = isoPos.getZ(i);
    if (py > 0) {
      const rib = 1.0 + 0.09 * Math.sin(pz * 520.0);
      isoPos.setXYZ(i, px * rib, py * (0.96 + 0.06 * Math.sin(pz * 520.0)), pz);
    }
  }
  isoGeo.computeVertexNormals();
  isoGeo.scale(0.60, 0.34, 1.32);
  const isoMat = new THREE.MeshStandardMaterial({
    color: 0xd6d0c2,
    roughness: 0.50,
    metalness: 0.04,
    emissive: 0x000000,
    emissiveIntensity: 0.0,
  });
  const maxIsopods = 40;
  const isoMesh = new THREE.InstancedMesh(isoGeo, isoMat, maxIsopods);
  isoMesh.frustumCulled = false;
  isoMesh.castShadow = false;
  group.add(isoMesh);

  const dummy = new THREE.Object3D();
  const Y_UP = new THREE.Vector3(0, 1, 0);
  const upVec = new THREE.Vector3();
  const alignQuat = new THREE.Quaternion();
  const yawQuat = new THREE.Quaternion();

  const makeStateArr = (n) =>
    Array.from({ length: n }, () => ({ wx: 0, wy: 0, wz: 0, vy: 0, initialized: false }));
  const sprWorld = makeStateArr(maxSpringtails);
  const isoWorld = makeStateArr(maxIsopods);

  return {
    group,
    reset() {
      for (const s of sprWorld) s.initialized = false;
      for (const s of isoWorld) s.initialized = false;
    },
    update(ecology, timeSec, physState = null, granular = null, dtReal = 0.016) {
      const S = 10.0;
      const dt = Math.min(0.05, Math.max(0.001, dtReal || 0.016));
      const basePos = physState?.jarPos || { x: 0, y: 0, z: 0 };
      const q = physState?.jarQuat || { x: 0, y: 0, z: 0, w: 1 };
      const upY = 1 - 2 * (q.x * q.x + q.z * q.z);
      const isBroken = physState?.glassState === 'shattered';
      const hasSoilInside = granular ? granular.stats.soilFillFrac > 0.45 : true;
      const trackJar = !isBroken && upY > 0.85 && hasSoilInside;

      const sampleSurf = (wx, wz) => {
        if (granular) {
          const res = granular.sampleSurfaceAndNormal(wx, wz);
          if (!res.hit && !isBroken && Math.hypot(wx - basePos.x, wz - basePos.z) < 1.07) {
            return { y: 0.072, nx: 0, ny: 1, nz: 0, hit: false };
          }
          return res;
        }
        return { y: surfaceHeightFn(wx, wz), nx: 0, ny: 1, nz: 0, hit: true };
      };

      const sprList = ecology.springtails;
      const sprCount = Math.min(maxSpringtails, sprList.length);
      sprMesh.count = sprCount;
      for (let i = 0; i < sprCount; i++) {
        const a = sprList[i];
        const st = sprWorld[i];
        if (!st.initialized) {
          st.wx = basePos.x + a.x * S;
          st.wz = basePos.z + a.z * S;
          const s0 = sampleSurf(st.wx, st.wz);
          st.wy = s0.y + 0.003;
          st.vy = 0;
          st.initialized = true;
        } else if (trackJar) {
          const tx = basePos.x + a.x * S;
          const tz = basePos.z + a.z * S;
          const alpha = Math.min(1, dt * 6.5);
          st.wx += (tx - st.wx) * alpha;
          st.wz += (tz - st.wz) * alpha;
        } else {
          // Fallen / spilling: scuttle locally on whatever spilled mound or tabletop lies beneath
          const drift = 0.055 * dt;
          st.wx += Math.cos(a.heading + timeSec * 0.4) * drift;
          st.wz += Math.sin(a.heading + timeSec * 0.4) * drift;
        }

        const surf = sampleSurf(st.wx, st.wz);
        const hopY = a.jumpHeight * S * 0.35;
        if (st.wy > surf.y + 0.005) {
          st.vy -= 9.81 * dt;
          st.wy += st.vy * dt;
        }
        if (st.wy <= surf.y + 0.004) {
          st.wy = surf.y + 0.003;
          st.vy = 0;
        }

        const wiggle = Math.sin(timeSec * 14 + a.phase) * 0.12;
        dummy.position.set(st.wx, st.wy + hopY, st.wz);
        upVec.set(surf.nx, surf.ny, surf.nz).normalize();
        alignQuat.setFromUnitVectors(Y_UP, upVec);
        yawQuat.setFromAxisAngle(Y_UP, Math.PI * 0.5 - a.heading + wiggle);
        dummy.quaternion.copy(alignQuat).multiply(yawQuat);
        const sc = 0.85 + Math.min(0.42, a.energy * 0.25);
        dummy.scale.setScalar(sc);
        dummy.updateMatrix();
        sprMesh.setMatrixAt(i, dummy.matrix);
      }
      sprMesh.instanceMatrix.needsUpdate = true;

      const isoList = ecology.isopods;
      const isoCount = Math.min(maxIsopods, isoList.length);
      isoMesh.count = isoCount;
      for (let i = 0; i < isoCount; i++) {
        const iso = isoList[i];
        const st = isoWorld[i];
        if (!st.initialized) {
          st.wx = basePos.x + iso.x * S;
          st.wz = basePos.z + iso.z * S;
          const s0 = sampleSurf(st.wx, st.wz);
          st.wy = s0.y + 0.003;
          st.vy = 0;
          st.initialized = true;
        } else if (trackJar) {
          const tx = basePos.x + iso.x * S;
          const tz = basePos.z + iso.z * S;
          const alpha = Math.min(1, dt * 5.0);
          st.wx += (tx - st.wx) * alpha;
          st.wz += (tz - st.wz) * alpha;
        } else {
          const drift = 0.04 * dt;
          st.wx += Math.cos(iso.heading) * drift;
          st.wz += Math.sin(iso.heading) * drift;
        }

        const surf = sampleSurf(st.wx, st.wz);
        if (st.wy > surf.y + 0.005) {
          st.vy -= 9.81 * dt;
          st.wy += st.vy * dt;
        }
        if (st.wy <= surf.y + 0.004) {
          st.wy = surf.y + 0.003;
          st.vy = 0;
        }

        const scuttle = Math.sin(timeSec * 10 + iso.phase) * 0.05;
        dummy.position.set(st.wx, st.wy, st.wz);
        upVec.set(surf.nx, surf.ny, surf.nz).normalize();
        alignQuat.setFromUnitVectors(Y_UP, upVec);
        yawQuat.setFromAxisAngle(Y_UP, Math.PI * 0.5 - iso.heading + scuttle);
        dummy.quaternion.copy(alignQuat).multiply(yawQuat);
        const sc = 0.85 + Math.min(0.45, (iso.massC / 0.0022) * 0.2);
        dummy.scale.setScalar(sc);
        dummy.updateMatrix();
        isoMesh.setMatrixAt(i, dummy.matrix);
      }
      isoMesh.instanceMatrix.needsUpdate = true;
    },
  };
}
