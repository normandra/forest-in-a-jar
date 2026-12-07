import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

function buildSpringtailGeometry() {
  const parts = [];
  // Segmented abdomen + thorax
  const body = new THREE.CapsuleGeometry(0.0052, 0.014, 4, 6);
  body.rotateX(Math.PI / 2);
  parts.push(body);
  // Head capsule
  const head = new THREE.SphereGeometry(0.0044, 6, 5);
  head.translate(0, 0.001, 0.011);
  parts.push(head);
  // Delicate V-antennae
  for (const side of [-1, 1]) {
    const ant = new THREE.CylinderGeometry(0.0007, 0.001, 0.009, 4);
    ant.rotateX(Math.PI * 0.36);
    ant.rotateY(side * 0.42);
    ant.translate(side * 0.003, 0.003, 0.015);
    parts.push(ant);
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}

function buildIsopodGeometry() {
  const parts = [];
  // 5-ribbed segmented armored pillbug carapace
  for (let s = 0; s < 5; s++) {
    const t = (s - 2) / 2; // -1..1
    const seg = new THREE.SphereGeometry(0.011, 8, 6);
    const widthScale = 1.0 - Math.abs(t) * 0.28;
    seg.scale(widthScale, 0.56, 0.48);
    seg.translate(0, 0, t * 0.014);
    parts.push(seg);
  }
  // Paired antennae at front (+Z)
  for (const side of [-1, 1]) {
    const ant = new THREE.CylinderGeometry(0.0009, 0.0014, 0.012, 4);
    ant.rotateX(Math.PI * 0.42);
    ant.rotateY(side * 0.48);
    ant.translate(side * 0.005, 0.002, 0.022);
    parts.push(ant);
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}

/**
 * Renders terrain-conforming articulated instanced 3D microfauna:
 * - Springtails (Collembola): multi-part hexapods with antennae, wiggle & furcula hops
 * - Dwarf White Isopods (Trichorhina tomentosa): 5-segment armored carapace scuttling over litter
 */
export function buildMicrofauna(scene, mossSurfaceY) {
  const group = new THREE.Group();
  scene.add(group);

  // 1. Springtails (up to 220 instances)
  const maxSpringtails = 220;
  const sprGeo = buildSpringtailGeometry();
  const sprMat = new THREE.MeshStandardMaterial({
    color: 0xf4f7ec,
    roughness: 0.34,
    metalness: 0.04,
    emissive: 0x262c1e,
    emissiveIntensity: 0.16,
  });
  const sprMesh = new THREE.InstancedMesh(sprGeo, sprMat, maxSpringtails);
  sprMesh.castShadow = false;
  group.add(sprMesh);

  // 2. Dwarf White Isopods (up to 48 instances)
  const maxIsopods = 48;
  const isoGeo = buildIsopodGeometry();
  const isoMat = new THREE.MeshStandardMaterial({
    color: 0xe8e2d2,
    roughness: 0.42,
    metalness: 0.05,
    emissive: 0x1a1812,
    emissiveIntensity: 0.12,
  });
  const isoMesh = new THREE.InstancedMesh(isoGeo, isoMat, maxIsopods);
  isoMesh.castShadow = false;
  group.add(isoMesh);

  const dummy = new THREE.Object3D();

  return {
    group,
    update(ecology, timeSec) {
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
        const wy = mossSurfaceY(wx, wz) + 0.008;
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
