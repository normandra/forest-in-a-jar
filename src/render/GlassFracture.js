import * as THREE from 'three';
import { buildExactShardSpecs, jarOuterRadiusAtY } from '../sim/GranularWorld.js';

/**
 * Generates an interlocking curved bell-jar fracture patch in the local tangent frame of `spec`,
 * tracing the true cylindrical/shoulder curvature of `jarOuterRadiusAtY(y)`.
 */
function createCurvedShardGeometry(spec) {
  const segA = 3;
  const segY = 3;
  const da = spec.a1 - spec.a0;
  const dy = spec.y1 - spec.y0;
  const thickness = 0.022;

  const positions = [];
  const indices = [];

  // Transform world-ish jar-local vertex (wx, wy, wz) into patch local frame (inv localQuat * (v - localPos))
  const q = spec.localQuat;
  const cx = spec.localPos.x;
  const cy = spec.localPos.y;
  const cz = spec.localPos.z;
  const invTransform = (vx, vy, vz) => {
    const dx = vx - cx;
    const dy0 = vy - cy;
    const dz = vz - cz;
    const qx = -q.x;
    const qy = -q.y;
    const qz = -q.z;
    const qw = q.w;
    const tx = 2 * (qy * dz - qz * dy0);
    const ty = 2 * (qz * dx - qx * dz);
    const tz = 2 * (qx * dy0 - qy * dx);
    return [
      dx + qw * tx + (qy * tz - qz * ty),
      dy0 + qw * ty + (qz * tx - qx * tz),
      dz + qw * tz + (qx * ty - qy * tx),
    ];
  };

  // Sample outer & inner curved surface grid with jagged edge perturbation
  const stride = segA + 1;
  const seed = spec.id + 1;
  for (let side = 0; side < 2; side++) {
    const radOff = side === 0 ? 0 : -thickness;
    for (let iy = 0; iy <= segY; iy++) {
      const fy = iy / segY;
      for (let ia = 0; ia <= segA; ia++) {
        const fa = ia / segA;
        const onEdgeA = ia === 0 || ia === segA;
        const onEdgeY = iy === 0 || iy === segY;
        const jagA = onEdgeA ? Math.sin(seed * 2.1 + iy * 3.7) * da * 0.12 : 0;
        const jagY = onEdgeY ? Math.cos(seed * 3.3 + ia * 2.9) * dy * 0.11 : 0;
        const ang = spec.a0 + fa * da + jagA;
        const yy = Math.max(0.03, Math.min(2.86, spec.y0 + fy * dy + jagY));
        const r = Math.max(0.62, jarOuterRadiusAtY(yy) + radOff);
        const [lx, ly, lz] = invTransform(Math.cos(ang) * r, yy, Math.sin(ang) * r);
        positions.push(lx, ly, lz);
      }
    }
  }

  const perSide = stride * (segY + 1);
  // Outer face & inner face triangles
  for (let iy = 0; iy < segY; iy++) {
    for (let ia = 0; ia < segA; ia++) {
      const a = iy * stride + ia;
      const b = a + 1;
      const c = (iy + 1) * stride + ia;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
      const a2 = perSide + a;
      const b2 = perSide + b;
      const c2 = perSide + c;
      const d2 = perSide + d;
      indices.push(a2, b2, c2, b2, d2, c2);
    }
  }
  // Stitch perimeter edges so every shard has real refractive thickness
  for (let ia = 0; ia < segA; ia++) {
    const b0 = ia;
    const b1 = ia + 1;
    indices.push(b0, b1, perSide + b0, b1, perSide + b1, perSide + b0);
    const t0 = segY * stride + ia;
    const t1 = t0 + 1;
    indices.push(t0, perSide + t0, t1, t1, perSide + t0, perSide + t1);
  }
  for (let iy = 0; iy < segY; iy++) {
    const l0 = iy * stride;
    const l1 = (iy + 1) * stride;
    indices.push(l0, perSide + l0, l1, l1, perSide + l0, perSide + l1);
    const r0 = iy * stride + segA;
    const r1 = (iy + 1) * stride + segA;
    indices.push(r0, r1, perSide + r0, r1, perSide + r1, perSide + r0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Renders exact curved borosilicate bell-jar fracture shards & micro-splinters.
 * Soil and water on the tabletop are now simulated 100% live by GranularWorld
 * (zero static soil mound or oversized puddle substitution).
 */
export function createGlassShardsSystem(scene, isMobile = false) {
  const shardSpecs = buildExactShardSpecs(isMobile);
  const shardCount = shardSpecs.length;
  const group = new THREE.Group();
  scene.add(group);

  const shardMat = new THREE.MeshPhysicalMaterial({
    color: 0xd8f5ec,
    transparent: true,
    opacity: 0.18,
    depthWrite: false,
    roughness: 0.012,
    metalness: 0.04,
    ior: 1.52,
    reflectivity: 0.95,
    clearcoat: 1.0,
    clearcoatRoughness: 0.015,
    envMapIntensity: 2.4,
    sheen: 0.75,
    sheenColor: new THREE.Color(0x9ef0d8),
    sheenRoughness: 0.16,
    side: THREE.DoubleSide,
  });

  const shardMeshes = [];
  for (let i = 0; i < shardCount; i++) {
    const geo = createCurvedShardGeometry(shardSpecs[i]);
    const mesh = new THREE.Mesh(geo, shardMat);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.visible = false;
    group.add(mesh);
    shardMeshes.push(mesh);
  }

  // 60 sparkling borosilicate glass micro-splinters scattered at impact zone
  const microCount = isMobile ? 32 : 60;
  const microGeo = new THREE.TetrahedronGeometry(0.028, 0);
  const microSplinters = new THREE.InstancedMesh(microGeo, shardMat, microCount);
  microSplinters.frustumCulled = false;
  microSplinters.visible = false;
  const mDummy = new THREE.Object3D();
  for (let i = 0; i < microCount; i++) {
    const a = (i * 2.39996) % (Math.PI * 2);
    const r = 0.35 + (((i * 37) % 100) / 100) * 2.25;
    mDummy.position.set(Math.cos(a) * r, 0.014, Math.sin(a) * r);
    mDummy.rotation.set(((i * 19) % 10) * 0.4, a, ((i * 29) % 10) * 0.4);
    const s = 0.65 + ((i * 13) % 10) * 0.14;
    mDummy.scale.set(s * 1.4, s * 0.35, s * 0.9);
    mDummy.updateMatrix();
    microSplinters.setMatrixAt(i, mDummy.matrix);
  }
  microSplinters.instanceMatrix.needsUpdate = true;
  group.add(microSplinters);

  const puddleUniforms = {
    uPuddleFrac: { value: 0 },
  };
  const puddleMat = new THREE.ShaderMaterial({
    uniforms: puddleUniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uPuddleFrac;
      varying vec2 vUv;
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        float a = atan(p.y, p.x);
        float edge = 0.72 + 0.13 * sin(a * 3.0 + 0.6) + 0.08 * cos(a * 5.0 - 1.1) + 0.05 * sin(a * 7.0 + 2.3);
        float mask = 1.0 - smoothstep(edge - 0.14, edge, r);
        vec3 wetCol = mix(vec3(0.025, 0.018, 0.014), vec3(0.42, 0.52, 0.54), smoothstep(edge - 0.22, edge - 0.04, r) * 0.26);
        gl_FragColor = vec4(wetCol, mask * clamp(uPuddleFrac, 0.0, 1.0) * 0.44);
      }
    `,
  });
  const puddleMesh = new THREE.Mesh(new THREE.CircleGeometry(1.75, 48), puddleMat);
  puddleMesh.rotation.x = -Math.PI / 2;
  puddleMesh.position.set(0, 0.0024, 0);
  puddleMesh.renderOrder = 1;
  puddleMesh.visible = false;
  group.add(puddleMesh);

  return {
    group,
    shardCount,
    shardMeshes,
    sync(shards, puddleFrac = 0, center = null) {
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
        microSplinters.position.set(center?.x || 0, 0, center?.z || 0);
      }
      const clampedPuddle = Math.min(1, Math.max(0, puddleFrac || 0));
      puddleMesh.visible = clampedPuddle > 0.01;
      puddleUniforms.uPuddleFrac.value = clampedPuddle;
      if (puddleMesh.visible) {
        puddleMesh.position.set(center?.x || 0, 0.0024, center?.z || 0);
        puddleMesh.scale.setScalar(0.18 + 0.82 * Math.sqrt(clampedPuddle));
      }
    },
    reset() {
      for (const m of shardMeshes) m.visible = false;
      microSplinters.visible = false;
      puddleMesh.visible = false;
      puddleUniforms.uPuddleFrac.value = 0;
    },
  };
}
