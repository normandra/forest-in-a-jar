import * as THREE from 'three';

function createShardGeometry(seed) {
  // Irregular curved glass polygon patch with crisp facet thickness
  const a = 0.11 + ((seed * 17) % 10) * 0.011;
  const b = 0.13 + ((seed * 31) % 10) * 0.012;
  const pts = [
    new THREE.Vector2(-a, -b * 0.65),
    new THREE.Vector2(a * 0.85, -b),
    new THREE.Vector2(a * 1.1, b * 0.45),
    new THREE.Vector2(-a * 0.35, b),
    new THREE.Vector2(-a * 0.95, b * 0.2),
  ];
  const shape = new THREE.Shape(pts);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.018,
    bevelEnabled: false,
    curveSegments: 2,
  });
  geo.center();
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    pos.setZ(i, pos.getZ(i) + (px * px) * 0.45); // subtle bell-jar wall curvature
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Renders 3D exploded borosilicate glass shards and an expanding spilled water puddle
 * on the walnut tabletop after catastrophic jar fracture.
 */
export function createGlassShardsSystem(scene, isMobile = false, textures = null) {
  const shardCount = isMobile ? 24 : 40;
  const group = new THREE.Group();
  scene.add(group);

  const shardMat = new THREE.MeshPhysicalMaterial({
    color: 0x9bd8c6,
    transparent: true,
    opacity: 0.44,
    roughness: 0.04,
    metalness: 0.05,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    envMapIntensity: 1.45,
    side: THREE.DoubleSide,
  });

  const shardMeshes = [];
  for (let i = 0; i < shardCount; i++) {
    const geo = createShardGeometry(i + 1);
    const mesh = new THREE.Mesh(geo, shardMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.visible = false;
    group.add(mesh);
    shardMeshes.push(mesh);
  }

  // Organic non-circular spilled water puddle
  const puddleGeo = new THREE.CircleGeometry(1.0, 48);
  const pPos = puddleGeo.attributes.position;
  for (let i = 0; i < pPos.count; i++) {
    const vx = pPos.getX(i);
    const vy = pPos.getY(i);
    const r = Math.hypot(vx, vy);
    if (r > 0.2) {
      const ang = Math.atan2(vy, vx);
      const lobe = 1.0 + 0.16 * Math.sin(ang * 3.0 + 0.5) + 0.09 * Math.cos(ang * 5.0 - 0.8);
      pPos.setXY(i, vx * lobe, vy * lobe);
    }
  }
  puddleGeo.rotateX(-Math.PI / 2);
  puddleGeo.computeVertexNormals();

  const puddleMat = new THREE.MeshPhysicalMaterial({
    color: 0x050908,
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
    roughness: 0.05,
    metalness: 0.04,
    clearcoat: 0.55,
    clearcoatRoughness: 0.04,
    envMapIntensity: 0.38,
  });
  const puddleMesh = new THREE.Mesh(puddleGeo, puddleMat);
  puddleMesh.position.set(0, 0.004, 0);
  puddleMesh.scale.set(0.01, 1, 0.01);
  puddleMesh.visible = false;
  puddleMesh.renderOrder = 2;
  group.add(puddleMesh);

  // Sculpted 3D Spilled Humus & Peat Soil Mound (irregular radial lobes + bumpy clod crown)
  const pileGeo = new THREE.SphereGeometry(1, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.5);
  const pilePos = pileGeo.attributes.position;
  for (let i = 0; i < pilePos.count; i++) {
    const px = pilePos.getX(i);
    const py = pilePos.getY(i);
    const pz = pilePos.getZ(i);
    const ang = Math.atan2(pz, px);
    const r = Math.hypot(px, pz);
    const lobe = 1.0 + 0.22 * Math.sin(ang * 3 + 0.7) + 0.14 * Math.cos(ang * 5 - 1.2);
    const bump =
      0.06 * Math.sin(px * 9.0 + 0.4) * Math.cos(pz * 9.0 - 0.5) +
      0.03 * Math.sin((px + pz) * 16.0);
    pilePos.setXYZ(i, px * lobe, Math.max(0, py + bump * r * 0.8), pz * lobe);
  }
  pileGeo.computeVertexNormals();
  const soilPileMat = new THREE.MeshStandardMaterial({
    color: 0x3a281a,
    map: textures?.floorMap || null,
    normalMap: textures?.floorNormal || null,
    normalScale: new THREE.Vector2(1.4, 1.4),
    roughness: 0.95,
    metalness: 0.01,
    envMapIntensity: 0.40,
  });
  const soilPileMesh = new THREE.Mesh(pileGeo, soilPileMat);
  soilPileMesh.castShadow = true;
  soilPileMesh.receiveShadow = true;
  soilPileMesh.visible = false;
  group.add(soilPileMesh);

  return {
    group,
    shardCount,
    sync(shards, puddleFrac, puddleCenter, soilPileFrac = 0, soilCenter = null) {
      const count = shards ? Math.min(shardMeshes.length, shards.length) : 0;
      for (let i = 0; i < shardMeshes.length; i++) {
        const mesh = shardMeshes[i];
        if (i >= count || !shards[i].active) {
          mesh.visible = false;
          continue;
        }
        const s = shards[i];
        mesh.visible = true;
        mesh.position.set(s.pos.x, s.pos.y, s.pos.z);
        mesh.quaternion.set(s.quat.x, s.quat.y, s.quat.z, s.quat.w);
      }

      if (puddleFrac > 0.01) {
        puddleMesh.visible = true;
        const rScale = 0.22 + Math.min(1, puddleFrac) * 1.68;
        puddleMesh.position.set(puddleCenter?.x || 0, 0.004, puddleCenter?.z || 0);
        puddleMesh.scale.set(rScale, 1, rScale * 0.92);
      } else {
        puddleMesh.visible = false;
      }

      if (soilPileFrac > 0.04) {
        soilPileMesh.visible = true;
        const f = Math.min(1, soilPileFrac);
        const rad = 0.35 + f * 0.72;
        const h = 0.06 + f * 0.20;
        soilPileMesh.position.set(soilCenter?.x || 0, -0.015, soilCenter?.z || 0);
        soilPileMesh.scale.set(rad, h, rad * 0.90);
      } else {
        soilPileMesh.visible = false;
      }
    },
    reset() {
      for (const m of shardMeshes) m.visible = false;
      puddleMesh.visible = false;
      soilPileMesh.visible = false;
    },
  };
}
