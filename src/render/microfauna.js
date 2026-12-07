import * as THREE from 'three';

/**
 * Renders terrain-conforming instanced 3D microfauna:
 * - Springtails (Collembola): tiny pearlescent hexapods with wiggle + furcula hops
 * - Dwarf White Isopods (Trichorhina tomentosa): segmented pillbug oval bodies scuttling over litter
 * Keeps transparent: false so Three.js transmissive glass refracts them crisply.
 */
export function buildMicrofauna(scene, mossSurfaceY) {
  const group = new THREE.Group();
  scene.add(group);

  // 1. Springtails (up to 220 instances)
  const maxSpringtails = 220;
  const sprGeo = new THREE.CapsuleGeometry(0.0065, 0.015, 4, 6);
  sprGeo.rotateX(Math.PI / 2); // align elongated axis along +Z heading
  const sprMat = new THREE.MeshStandardMaterial({
    color: 0xf4f7ec,
    roughness: 0.32,
    metalness: 0.04,
    emissive: 0x262c1e,
    emissiveIntensity: 0.18,
  });
  const sprMesh = new THREE.InstancedMesh(sprGeo, sprMat, maxSpringtails);
  sprMesh.castShadow = true;
  group.add(sprMesh);

  // 2. Dwarf White Isopods (up to 48 instances)
  const maxIsopods = 48;
  const isoGeo = new THREE.SphereGeometry(0.016, 10, 8);
  isoGeo.scale(0.68, 0.45, 1.45); // flattened oval carapace elongated along Z
  const isoMat = new THREE.MeshStandardMaterial({
    color: 0xe6e1d3,
    roughness: 0.42,
    metalness: 0.05,
    emissive: 0x1a1812,
    emissiveIntensity: 0.12,
  });
  const isoMesh = new THREE.InstancedMesh(isoGeo, isoMat, maxIsopods);
  isoMesh.castShadow = true;
  group.add(isoMesh);

  const dummy = new THREE.Object3D();

  return {
    group,
    update(ecology, timeSec) {
      // Scene scale: 1 m = 10 Three.js units
      const S = 10.0;

      const sprList = ecology.springtails;
      const sprCount = Math.min(maxSpringtails, sprList.length);
      sprMesh.count = sprCount;
      for (let i = 0; i < sprCount; i++) {
        const a = sprList[i];
        const wx = a.x * S;
        const wz = a.z * S;
        const wy = mossSurfaceY(wx, wz) + 0.008 + a.jumpHeight * S * 0.45;
        const wiggle = Math.sin(timeSec * 14 + a.phase) * 0.12;
        dummy.position.set(wx, wy, wz);
        // heading 0 is +X in sim; capsule Z+ faces forward when yaw = PI/2 - heading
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
        const wx = iso.x * S;
        const wz = iso.z * S;
        const wy = mossSurfaceY(wx, wz) + 0.009;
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
