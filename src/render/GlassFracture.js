import * as THREE from 'three';

function createShardGeometry(seed) {
  // 6 distinct jagged borosilicate glass shapes (curved wedges, splinters, shoulder arcs, shards)
  const variant = seed % 6;
  const a = 0.10 + ((seed * 17) % 9) * 0.014;
  const b = 0.12 + ((seed * 31) % 9) * 0.015;
  let pts;
  if (variant === 0) {
    // Tall sharp triangular wall splinter
    pts = [
      new THREE.Vector2(-a * 0.55, -b * 1.15),
      new THREE.Vector2(a * 0.65, -b * 0.95),
      new THREE.Vector2(a * 0.22, b * 0.35),
      new THREE.Vector2(-a * 0.12, b * 1.35),
    ];
  } else if (variant === 1) {
    // Broad jagged cylinder wall chunk
    pts = [
      new THREE.Vector2(-a * 1.1, -b * 0.6),
      new THREE.Vector2(a * 0.95, -b * 0.9),
      new THREE.Vector2(a * 1.15, b * 0.3),
      new THREE.Vector2(a * 0.1, b * 1.05),
      new THREE.Vector2(-a * 0.85, b * 0.55),
    ];
  } else if (variant === 2) {
    // Narrow dagger glass wedge
    pts = [
      new THREE.Vector2(-a * 0.35, -b * 1.35),
      new THREE.Vector2(a * 0.42, -b * 1.0),
      new THREE.Vector2(a * 0.08, b * 1.45),
      new THREE.Vector2(-a * 0.28, b * 0.2),
    ];
  } else if (variant === 3) {
    // Curved neck shoulder arc fragment
    pts = [
      new THREE.Vector2(-a * 1.25, -b * 0.35),
      new THREE.Vector2(0, -b * 0.72),
      new THREE.Vector2(a * 1.2, -b * 0.25),
      new THREE.Vector2(a * 0.72, b * 0.52),
      new THREE.Vector2(-a * 0.68, b * 0.48),
    ];
  } else if (variant === 4) {
    // Skewed diamond shard
    pts = [
      new THREE.Vector2(-a * 0.8, 0),
      new THREE.Vector2(a * 0.15, -b * 1.1),
      new THREE.Vector2(a * 0.95, b * 0.18),
      new THREE.Vector2(-a * 0.25, b * 0.95),
    ];
  } else {
    // Irregular polygonal glass shard
    pts = [
      new THREE.Vector2(-a, -b * 0.65),
      new THREE.Vector2(a * 0.85, -b),
      new THREE.Vector2(a * 1.1, b * 0.45),
      new THREE.Vector2(-a * 0.35, b),
      new THREE.Vector2(-a * 0.95, b * 0.2),
    ];
  }
  const shape = new THREE.Shape(pts);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.016,
    bevelEnabled: false,
    curveSegments: 2,
  });
  geo.center();
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    pos.setZ(i, pos.getZ(i) + (px * px) * 0.48); // curved jar wall profile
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
    color: 0xbaf0de,
    transparent: true,
    opacity: 0.50,
    roughness: 0.02,
    metalness: 0.06,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    envMapIntensity: 2.3,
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

  // 60 Sparkling Glass Micro-Splinters scattered around shatter zone
  const microCount = isMobile ? 32 : 60;
  const microGeo = new THREE.TetrahedronGeometry(0.028, 0);
  const microSplinters = new THREE.InstancedMesh(microGeo, shardMat, microCount);
  microSplinters.frustumCulled = false;
  microSplinters.visible = false;
  const mDummy = new THREE.Object3D();
  for (let i = 0; i < microCount; i++) {
    const a = ((i * 2.39996) % (Math.PI * 2));
    const r = 0.35 + ((i * 37) % 100) / 100 * 2.25;
    mDummy.position.set(Math.cos(a) * r, 0.014, Math.sin(a) * r);
    mDummy.rotation.set(((i * 19) % 10) * 0.4, a, ((i * 29) % 10) * 0.4);
    const s = 0.65 + ((i * 13) % 10) * 0.14;
    mDummy.scale.set(s * 1.4, s * 0.35, s * 0.9);
    mDummy.updateMatrix();
    microSplinters.setMatrixAt(i, mDummy.matrix);
  }
  microSplinters.instanceMatrix.needsUpdate = true;
  group.add(microSplinters);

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

  // Craggy Fractured 3D Spilled Humus & Peat Soil Mound Group (ridged heap + 48 irregular perimeter chunks)
  const soilPileGroup = new THREE.Group();
  soilPileGroup.visible = false;
  group.add(soilPileGroup);

  const pileGeo = new THREE.SphereGeometry(1, 48, 24, 0, Math.PI * 2, 0, Math.PI * 0.5);
  const pilePos = pileGeo.attributes.position;
  for (let i = 0; i < pilePos.count; i++) {
    const px = pilePos.getX(i);
    const py = pilePos.getY(i);
    const pz = pilePos.getZ(i);
    const ang = Math.atan2(pz, px);
    const r = Math.hypot(px, pz);
    const lobe =
      1.0 +
      0.26 * Math.sin(ang * 3 + 0.7) +
      0.18 * Math.cos(ang * 5 - 1.2) +
      0.10 * Math.sin(ang * 8 + 0.4);
    const ridge =
      0.085 * Math.sin(px * 9.5 + 0.4) * Math.cos(pz * 9.5 - 0.5) +
      0.045 * Math.sin((px + pz) * 18.0) +
      0.025 * Math.cos(ang * 11.0) * r;
    pilePos.setXYZ(i, px * lobe, Math.max(0, py + ridge * Math.min(1, r * 1.15)), pz * lobe);
  }
  pileGeo.computeVertexNormals();
  const soilPileMat = new THREE.MeshStandardMaterial({
    color: 0x2b1d12,
    map: textures?.floorMap || null,
    normalMap: textures?.floorNormal || null,
    normalScale: new THREE.Vector2(1.6, 1.6),
    roughness: 0.96,
    metalness: 0.01,
    envMapIntensity: 0.35,
  });
  const soilPileMesh = new THREE.Mesh(pileGeo, soilPileMat);
  soilPileMesh.castShadow = true;
  soilPileMesh.receiveShadow = true;
  soilPileGroup.add(soilPileMesh);

  const perimCount = 48;
  const perimGeo = new THREE.IcosahedronGeometry(1, 1);
  const perimMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.96,
    metalness: 0.01,
    envMapIntensity: 0.35,
  });
  const soilPerimeterMesh = new THREE.InstancedMesh(perimGeo, perimMat, perimCount);
  soilPerimeterMesh.frustumCulled = false;
  soilPerimeterMesh.castShadow = true;
  soilPerimeterMesh.receiveShadow = true;
  const cColor = new THREE.Color();
  for (let i = 0; i < perimCount; i++) {
    const a = (i / perimCount) * Math.PI * 2 + Math.sin(i * 3.1) * 0.14;
    const lobe = 1.0 + 0.24 * Math.sin(a * 3 + 0.7) + 0.16 * Math.cos(a * 5 - 1.2);
    const rad = lobe * (0.76 + ((i * 23) % 10) / 10 * 0.44);
    mDummy.position.set(Math.cos(a) * rad, 0.10 + ((i * 11) % 5) * 0.03, Math.sin(a) * rad);
    mDummy.rotation.set(i * 0.7, a, i * 1.1);
    const sc = 0.08 + ((i * 17) % 10) / 10 * 0.11;
    mDummy.scale.set(sc * 1.35, sc * 2.2, sc * 1.15);
    mDummy.updateMatrix();
    soilPerimeterMesh.setMatrixAt(i, mDummy.matrix);
    if (i % 6 === 0) cColor.setHSL(0.58, 0.05, 0.05);
    else cColor.setHSL(0.065 + (i % 5) * 0.008, 0.42, 0.075 + (i % 4) * 0.025);
    soilPerimeterMesh.setColorAt(i, cColor);
  }
  soilPerimeterMesh.instanceMatrix.needsUpdate = true;
  soilPerimeterMesh.instanceColor.needsUpdate = true;
  soilPileGroup.add(soilPerimeterMesh);

  return {
    group,
    shardCount,
    sync(shards, puddleFrac, puddleCenter, soilPileFrac = 0, soilCenter = null) {
      const count = shards ? Math.min(shardMeshes.length, shards.length) : 0;
      let hasActiveShard = false;
      for (let i = 0; i < shardMeshes.length; i++) {
        const mesh = shardMeshes[i];
        if (i >= count || !shards[i].active) {
          mesh.visible = false;
          continue;
        }
        hasActiveShard = true;
        const s = shards[i];
        mesh.visible = true;
        mesh.position.set(s.pos.x, s.pos.y, s.pos.z);
        mesh.quaternion.set(s.quat.x, s.quat.y, s.quat.z, s.quat.w);
      }
      microSplinters.visible = hasActiveShard;
      if (hasActiveShard) {
        microSplinters.position.set(puddleCenter?.x || 0, 0, puddleCenter?.z || 0);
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
        soilPileGroup.visible = true;
        const f = Math.min(1, soilPileFrac);
        const rad = 0.35 + f * 0.72;
        const h = 0.06 + f * 0.20;
        soilPileGroup.position.set(soilCenter?.x || 0, -0.015, soilCenter?.z || 0);
        soilPileGroup.scale.set(rad, h, rad * 0.90);
      } else {
        soilPileGroup.visible = false;
      }
    },
    reset() {
      for (const m of shardMeshes) m.visible = false;
      microSplinters.visible = false;
      puddleMesh.visible = false;
      soilPileGroup.visible = false;
    },
  };
}
