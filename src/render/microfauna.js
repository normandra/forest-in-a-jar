import * as THREE from 'three';

/**
 * Renders live world-space Springtails (Collembola) and Dwarf White Isopods (Trichorhina tomentosa)
 * tracking live simulated soil & spilled moss height in GranularWorld.
 */
export function buildMicrofauna(worldRoot, surfaceHeightFn) {
  const group = new THREE.Group();
  worldRoot.add(group);

  const sprGeo = new THREE.CapsuleGeometry(0.0042, 0.011, 4, 6);
  sprGeo.rotateX(Math.PI / 2);
  const sprMat = new THREE.MeshStandardMaterial({
    color: 0xf4f7ea,
    roughness: 0.38,
    metalness: 0.05,
    emissive: 0x3b4228,
    emissiveIntensity: 0.25,
  });
  const maxSpringtails = 220;
  const sprMesh = new THREE.InstancedMesh(sprGeo, sprMat, maxSpringtails);
  sprMesh.frustumCulled = false;
  sprMesh.castShadow = false;
  group.add(sprMesh);

  const isoGeo = new THREE.SphereGeometry(0.012, 8, 6);
  isoGeo.scale(0.62, 0.38, 1.35);
  const isoMat = new THREE.MeshStandardMaterial({
    color: 0xe6e0d2,
    roughness: 0.45,
    metalness: 0.05,
    emissive: 0x1a1812,
    emissiveIntensity: 0.12,
  });
  const maxIsopods = 40;
  const isoMesh = new THREE.InstancedMesh(isoGeo, isoMat, maxIsopods);
  isoMesh.frustumCulled = false;
  isoMesh.castShadow = false;
  group.add(isoMesh);

  const dummy = new THREE.Object3D();

  return {
    group,
    update(ecology, timeSec, physState = null, granular = null) {
      const S = 10.0;
      const basePos = physState?.jarPos || { x: 0, y: 0, z: 0 };
      const isBroken = physState?.glassState === 'shattered';
      const anchorX = isBroken ? (physState?.puddleCenter?.x || 0) : basePos.x;
      const anchorZ = isBroken ? (physState?.puddleCenter?.z || 0) : basePos.z;
      const spread = isBroken ? 1.55 : 1.0;

      const sampleY = (wx, wz) => {
        if (granular) {
          return granular.sampleSurfaceY(wx, wz, isBroken ? 0.015 : surfaceHeightFn(wx - anchorX, wz - anchorZ));
        }
        return surfaceHeightFn(wx, wz);
      };

      const sprList = ecology.springtails;
      const sprCount = Math.min(maxSpringtails, sprList.length);
      sprMesh.count = sprCount;
      for (let i = 0; i < sprCount; i++) {
        const a = sprList[i];
        const wx = anchorX + a.x * S * spread;
        const wz = anchorZ + a.z * S * spread;
        const wy = sampleY(wx, wz) + 0.008 + a.jumpHeight * S * 0.45;
        const wiggle = Math.sin(timeSec * 14 + a.phase) * 0.12;
        dummy.position.set(wx, wy, wz);
        dummy.rotation.set(a.jumpHeight > 0 ? -0.35 : 0, Math.PI * 0.5 - a.heading + wiggle, 0);
        const sc = 0.85 + Math.min(0.45, a.energy * 0.25);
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
        const wx = anchorX + iso.x * S * spread;
        const wz = anchorZ + iso.z * S * spread;
        const wy = sampleY(wx, wz) + 0.008;
        const scuttle = Math.sin(timeSec * 10 + iso.phase) * 0.06;
        dummy.position.set(wx, wy, wz);
        dummy.rotation.set(0, Math.PI * 0.5 - iso.heading, scuttle);
        const sc = 0.85 + Math.min(0.5, (iso.massC / 0.0022) * 0.2);
        dummy.scale.setScalar(sc);
        dummy.updateMatrix();
        isoMesh.setMatrixAt(i, dummy.matrix);
      }
      isoMesh.instanceMatrix.needsUpdate = true;
    },
  };
}
