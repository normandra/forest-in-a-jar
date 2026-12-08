import {
  GranularWorld,
  GRAIN_LECA,
  GRAIN_PEBBLE,
  buildExactShardSpecs,
  defaultTerrainHeight,
} from './GranularWorld.js';

/**
 * Unified destructive 3D physics engine for Sylva in Vitro.
 * - Rapier3D WASM (or analytical fallback): bottom-weighted borosilicate jar, beveled cork stopper,
 *   walnut tabletop, and exact-profile curved glass shards.
 * - GranularWorld (typed-array XPBD): 100% live LECA, charcoal, cohesive humus clods, pebbles,
 *   water beads, moss sod-chunks, boulders, driftwood, ferns, and calathea in shared world space
 *   with zero static mesh substitution on pour or shatter.
 */

const GRAVITY_Y = -9.81;
const PEBBLE_KINDS = ['pebble', 'acorn', 'bark'];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function quatConjugateRotateVec(q, v) {
  const qx = -q.x;
  const qy = -q.y;
  const qz = -q.z;
  const qw = q.w;
  const tx = 2 * (qy * v.z - qz * v.y);
  const ty = 2 * (qz * v.x - qx * v.z);
  const tz = 2 * (qx * v.y - qy * v.x);
  return {
    x: v.x + qw * tx + (qy * tz - qz * ty),
    y: v.y + qw * ty + (qz * tx - qx * tz),
    z: v.z + qw * tz + (qx * ty - qy * tx),
  };
}

function quatRotateVec(q, v) {
  const qx = q.x;
  const qy = q.y;
  const qz = q.z;
  const qw = q.w;
  const tx = 2 * (qy * v.z - qz * v.y);
  const ty = 2 * (qz * v.x - qx * v.z);
  const tz = 2 * (qx * v.y - qy * v.x);
  return {
    x: v.x + qw * tx + (qy * tz - qz * ty),
    y: v.y + qw * ty + (qz * tx - qx * tz),
    z: v.z + qw * tz + (qx * ty - qy * tx),
  };
}

function mulQuat(a, b) {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

export class JarPhysics {
  constructor(opts = {}) {
    this.terrainHeightFn = opts.terrainHeightFn || defaultTerrainHeight;
    this.isMobile = Boolean(opts.isMobile);

    this.granular = new GranularWorld({ isMobile: this.isMobile });
    this.shardSpecs = buildExactShardSpecs(this.isMobile);
    this.maxShards = this.shardSpecs.length;

    this.RAPIER = null;
    this.backend = 'analytical-fallback';
    this.version = null;

    this.worldExternal = null;
    this.jarBody = null;
    this.jarColliders = [];
    this.corkBody = null;
    this.corkCollider = null;

    this._accum = 0;
    this._lastSealed = true;
    this._corkReturnT = 0;
    this._corkReturning = false;
    this._corkReturnStart = { x: 0, y: 2.86, z: 0 };

    this._grabActive = false;
    this._grabTarget = { x: 0, y: 0.45, z: 0 };
    this._grabPrevTarget = { x: 0, y: 0.45, z: 0 };
    this._grabVel = { x: 0, y: 0, z: 0 };
    this._grabTiltRad = 0;
    this._grabAnchorLocal = { x: 0, y: 1.2, z: 0 };

    this._shakeTimer = 0;
    this._shakePhase = 0;
    this._flipTimer = 0;
    this._flipDuration = 3.2;
    this._flipGraceTimer = 0;
    this._impactCooldown = 0;
    this._tapStress = 0;
    this._calmGraceTimer = 0.45;
    this._pendingStartle = 0;
    this._rngState = 48271;

    this._prevJarVel = { x: 0, y: 0, z: 0 };
    this._fbJarVel = { x: 0, y: 0, z: 0 };
    this._fbJarAng = { x: 0, y: 0, z: 0 };
    this._fbCorkVel = { x: 0, y: 0, z: 0 };

    // Live compatibility mirrors backed by GranularWorld grains + water + Rapier shards
    this.pebbles = [];
    this.spilledDirt = [];
    this.spilledLeca = [];
    this.glassShards = [];

    this.glassState = 'intact';
    this.glassIntegrity = 1.0;
    this.soilFillFrac = 1.0;
    this.puddleFrac = 0.0;
    this._puddleTarget = 0.0;
    this.puddleCenter = { x: 0, z: 0 };
    this.crackAngle = 0;
    this.wetness = 0.72;

    this.state = {
      jarPos: { x: 0, y: 0, z: 0 },
      jarQuat: { x: 0, y: 0, z: 0, w: 1 },
      corkPose: {
        pos: { x: 0, y: 2.86, z: 0 },
        quat: { x: 0, y: 0, z: 0, w: 1 },
      },
      localAccel: { x: 0, y: 0, z: 0 },
      sloshX: 0,
      sloshZ: 0,
      sloshVelX: 0,
      sloshVelZ: 0,
      shakeMag: 0,
      jarTiltDeg: 0,
      pendingStartle: 0,
      glassState: 'intact',
      glassIntegrity: 1.0,
      crackAngle: 0,
      soilFillFrac: 1.0,
      puddleFrac: 0.0,
      puddleCenter: { x: 0, z: 0 },
      events: {
        cracked: false,
        shattered: false,
        spilling: false,
      },
    };

    this._syncGranularMirrors();
  }

  _rand() {
    this._rngState = (this._rngState * 1664525 + 1013904223) >>> 0;
    return this._rngState / 4294967296;
  }

  // Pass-through unified prop registration
  registerProp(spec) {
    return this.granular.registerProp(spec);
  }

  unregisterProp(id) {
    this.granular.unregisterProp(id);
  }

  unregisterPropsByPrefix(prefix) {
    this.granular.unregisterPropsByPrefix(prefix);
  }

  getProp(id) {
    return this.granular.getProp(id);
  }

  async init() {
    if (this.backend === 'rapier-wasm') return true;
    try {
      const mod = await import('@dimforge/rapier3d-compat');
      const RAPIER = mod.default || mod;
      if (typeof RAPIER.init === 'function') {
        await RAPIER.init();
      }
      this.RAPIER = RAPIER;
      this._buildRapierWorld(RAPIER);
      this.backend = 'rapier-wasm';
      this.version = typeof RAPIER.version === 'function' ? RAPIER.version() : '0.21.0';
      return true;
    } catch (_err) {
      this.backend = 'analytical-fallback';
      return false;
    }
  }

  _buildRapierWorld(RAPIER) {
    const wExt = new RAPIER.World({ x: 0, y: GRAVITY_Y, z: 0 });
    this.worldExternal = wExt;

    const tableBody = wExt.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.15, 0));
    wExt.createCollider(
      RAPIER.ColliderDesc.cylinder(0.15, 8.5).setFriction(0.75).setRestitution(0.20).setCollisionGroups(0x0001ffff),
      tableBody
    );

    const jarDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(this.state.jarPos.x, this.state.jarPos.y, this.state.jarPos.z)
      .setLinearDamping(1.1)
      .setAngularDamping(2.4)
      .setCanSleep(false);
    const jarBody = wExt.createRigidBody(jarDesc);
    this.jarBody = jarBody;
    this.jarColliders = [
      wExt.createCollider(
        RAPIER.ColliderDesc.cylinder(0.42, 1.10).setTranslation(0, 0.42, 0).setDensity(2.6).setFriction(0.72).setRestitution(0.18).setCollisionGroups(0x00020003),
        jarBody
      ),
      wExt.createCollider(
        RAPIER.ColliderDesc.cylinder(0.87, 1.09).setTranslation(0, 1.71, 0).setDensity(0.28).setFriction(0.32).setRestitution(0.22).setCollisionGroups(0x00020003),
        jarBody
      ),
      wExt.createCollider(
        RAPIER.ColliderDesc.cylinder(0.14, 0.70).setTranslation(0, 2.72, 0).setDensity(0.24).setFriction(0.40).setRestitution(0.24).setCollisionGroups(0x00020003),
        jarBody
      ),
    ];

    const corkDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(0, 2.86, 0)
      .setLinearDamping(0.32)
      .setAngularDamping(0.55)
      .setCanSleep(false);
    const corkBody = wExt.createRigidBody(corkDesc);
    this.corkBody = corkBody;
    this.corkCollider = wExt.createCollider(
      RAPIER.ColliderDesc.cylinder(0.17, 0.66)
        .setDensity(0.30)
        .setFriction(0.68)
        .setRestitution(0.36)
        .setCollisionGroups(0x00020000),
      corkBody
    );
    if (this._lastSealed) {
      corkBody.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, false);
    }
    this._calmGraceTimer = 0.45;
  }

  getDebugInfo() {
    const gStats = this.granular.getStats();
    return {
      backend: this.backend,
      version: this.version,
      grainCount: gStats.activeCount,
      pebbleCount: this.pebbles.length,
      spilledDirtCount: gStats.spilledDirtCount,
      spilledLecaCount: gStats.spilledLecaCount,
      shardCount: this.glassShards.length,
      propCount: this.granular.props.length,
      glassState: this.glassState,
      glassIntegrity: Number(this.glassIntegrity.toFixed(2)),
      soilFillFrac: Number(this.soilFillFrac.toFixed(2)),
      puddleFrac: Number(this.puddleFrac.toFixed(2)),
      bodyCount: this.worldExternal
        ? this.worldExternal.bodies.len() + gStats.activeCount + this.granular.props.length
        : gStats.activeCount + this.granular.props.length + this.glassShards.length + 2,
      jarTiltDeg: Number(this.state.jarTiltDeg.toFixed(1)),
      jarPos: { ...this.state.jarPos },
    };
  }

  setSealed(sealed) {
    const next = Boolean(sealed);
    if (next === this._lastSealed) return;
    if (next && this.glassState === 'shattered') return;
    this._lastSealed = next;

    if (this.worldExternal && this.corkBody && this.RAPIER) {
      const RAPIER = this.RAPIER;
      if (!next) {
        const mouthOff = quatRotateVec(this.state.jarQuat, { x: -0.18, y: 3.06, z: 0.08 });
        this.corkBody.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
        if (this.corkCollider) this.corkCollider.setCollisionGroups(0x0002ffff);
        this.corkBody.setTranslation(
          {
            x: this.state.jarPos.x + mouthOff.x,
            y: this.state.jarPos.y + mouthOff.y,
            z: this.state.jarPos.z + mouthOff.z,
          },
          true
        );
        this.corkBody.setLinvel({ x: -1.42, y: 3.25, z: 0.72 }, true);
        this.corkBody.setAngvel({ x: 1.8, y: -0.6, z: 2.3 }, true);
        this.corkBody.wakeUp();
        this._corkReturning = false;
      } else {
        const t = this.corkBody.translation();
        this._corkReturnStart = { x: t.x, y: t.y, z: t.z };
        this._corkReturnT = 0;
        this._corkReturning = true;
        this.corkBody.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
        if (this.corkCollider) this.corkCollider.setCollisionGroups(0x00020000);
      }
    } else {
      if (!next) {
        this._fbCorkVel = { x: -1.42, y: 3.25, z: 0.72 };
        this._corkReturning = false;
      } else {
        this._corkReturnStart = { ...this.state.corkPose.pos };
        this._corkReturnT = 0;
        this._corkReturning = true;
      }
    }
  }

  beginGrab(worldPoint) {
    if (this.glassState === 'shattered') return;
    this._calmGraceTimer = 0;
    this._grabActive = true;
    this._flipTimer = 0;
    this._grabTiltRad = 0;
    const jp = this.state.jarPos;
    const lx = clamp((worldPoint?.x || 0) - jp.x, -1.0, 1.0);
    const ly = clamp((worldPoint?.y ?? 1.2) - jp.y, 0.25, 2.75);
    const lz = clamp((worldPoint?.z || 0) - jp.z, -1.0, 1.0);
    this._grabAnchorLocal = { x: lx, y: ly, z: lz };
    const wOff = quatRotateVec(this.state.jarQuat, this._grabAnchorLocal);
    this._grabTarget = { x: jp.x + wOff.x, y: jp.y + wOff.y, z: jp.z + wOff.z };
    this._grabPrevTarget = { ...this._grabTarget };
    this._grabVel = { x: 0, y: 0, z: 0 };
    if (this.jarBody) this.jarBody.wakeUp();
  }

  moveGrab(worldPoint) {
    if (!this._grabActive || !worldPoint || this.glassState === 'shattered') return;
    const nx = clamp(worldPoint.x, -3.2, 3.2);
    const ny = clamp(worldPoint.y, 0.28, 3.8);
    const nz = clamp(worldPoint.z, -3.2, 3.2);
    this._grabVel.x = clamp((nx - this._grabPrevTarget.x) * 38, -8.5, 8.5);
    this._grabVel.y = clamp((ny - this._grabPrevTarget.y) * 38, -8.5, 8.5);
    this._grabVel.z = clamp((nz - this._grabPrevTarget.z) * 38, -8.5, 8.5);
    this._grabPrevTarget = { x: this._grabTarget.x, y: this._grabTarget.y, z: this._grabTarget.z };
    this._grabTarget.x = nx;
    this._grabTarget.y = ny;
    this._grabTarget.z = nz;
  }

  adjustGrabTilt(deltaRad) {
    if (!this._grabActive) return;
    this._grabTiltRad = clamp(this._grabTiltRad + deltaRad, -Math.PI * 0.94, Math.PI * 0.94);
  }

  endGrab() {
    if (!this._grabActive) return;
    this._grabActive = false;
    if (this.jarBody && this.glassState !== 'shattered') {
      const vx = clamp(this._grabVel.x, -8.0, 8.0);
      const vy = clamp(this._grabVel.y, -8.0, 6.0);
      const vz = clamp(this._grabVel.z, -8.0, 8.0);
      this.jarBody.setLinvel({ x: vx, y: vy, z: vz }, true);
    } else if (this.glassState !== 'shattered') {
      this._fbJarVel.x = clamp(this._grabVel.x, -8.0, 8.0);
      this._fbJarVel.y = clamp(this._grabVel.y, -8.0, 6.0);
      this._fbJarVel.z = clamp(this._grabVel.z, -8.0, 8.0);
    }
  }

  tapJar(worldPoint, worldNormal) {
    if (this.glassState === 'shattered') return 0;
    this._calmGraceTimer = 0;
    const dir = worldNormal
      ? { x: -worldNormal.x, y: Math.max(0.08, -worldNormal.y * 0.4), z: -worldNormal.z }
      : { x: -0.82, y: 0.18, z: -0.45 };
    const len = Math.hypot(dir.x, dir.y, dir.z) || 1;
    const nx = dir.x / len;
    const ny = dir.y / len;
    const nz = dir.z / len;

    if (this.jarBody) {
      const m = Math.max(4, this.jarBody.mass());
      const impScale = m * 0.48;
      const pt = worldPoint || {
        x: this.state.jarPos.x + 1.0,
        y: this.state.jarPos.y + 1.65,
        z: this.state.jarPos.z,
      };
      this.jarBody.applyImpulseAtPoint(
        { x: nx * impScale, y: ny * impScale, z: nz * impScale },
        pt,
        true
      );
    } else {
      this._fbJarVel.x += nx * 0.72;
      this._fbJarVel.y += 0.35;
      this._fbJarVel.z += nz * 0.72;
      this._fbJarAng.z -= nx * 2.1;
      this._fbJarAng.x += nz * 2.1;
    }

    this.state.shakeMag = Math.min(1.5, this.state.shakeMag + 0.78);
    this._pendingStartle = Math.max(this._pendingStartle, 0.85);
    this._tapStress += 1.05;
    if (this.glassState === 'intact' && this._tapStress >= 2.6) {
      this.glassState = 'cracked';
      this.glassIntegrity = 0.45;
      this.crackAngle = Math.atan2(nx, nz || 0.5);
      this.state.glassState = 'cracked';
      this.state.glassIntegrity = 0.45;
      this.state.crackAngle = this.crackAngle;
      this.state.events.cracked = true;
    }
    return 0.85;
  }

  /**
   * Direct interactive pointer poke / push impulse in world space.
   * Moves real soil grains, rocks, driftwood, moss chunks, uproots plants, and nudges shards/cork.
   */
  pokeAt(point, pushVel = { x: 0, y: -1.5, z: 0 }, radius = 0.28, strength = 1.0) {
    if (!point) return 0;
    this._calmGraceTimer = 0;
    const hits = this.granular.applyPoke(point, pushVel, radius, strength);
    const effR = radius + 0.16;

    // Also push Rapier shards & popped cork if near point
    for (const s of this.glassShards) {
      if (!s.active) continue;
      const d = Math.hypot(s.pos.x - point.x, s.pos.y - point.y, s.pos.z - point.z);
      if (d < effR) {
        const w = 1 - d / effR;
        const iv = {
          x: ((pushVel.x || 0) * 0.85 + ((s.pos.x - point.x) / (d || 0.05)) * 1.4) * w,
          y: Math.max(0.25, (pushVel.y || 0) * 0.5 + 0.8) * w,
          z: ((pushVel.z || 0) * 0.85 + ((s.pos.z - point.z) / (d || 0.05)) * 1.4) * w,
        };
        if (s.body) {
          s.body.applyImpulse({ x: iv.x * 0.08, y: iv.y * 0.08, z: iv.z * 0.08 }, true);
        } else {
          s.vel.x += iv.x;
          s.vel.y += iv.y;
          s.vel.z += iv.z;
        }
      }
    }

    if (!this._lastSealed && this.corkBody && this.RAPIER) {
      const cp = this.corkBody.translation();
      const d = Math.hypot(cp.x - point.x, cp.y - point.y, cp.z - point.z);
      if (d < effR + 0.35) {
        const w = 1 - d / (effR + 0.35);
        this.corkBody.applyImpulse(
          {
            x: ((pushVel.x || 0) + (cp.x - point.x) * 2.0) * 0.18 * w,
            y: 0.25 * w,
            z: ((pushVel.z || 0) + (cp.z - point.z) * 2.0) * 0.18 * w,
          },
          true
        );
      }
    }

    if (hits > 0) {
      this._pendingStartle = Math.max(this._pendingStartle, 0.75);
      this.state.shakeMag = Math.max(this.state.shakeMag, 0.35);
    }
    return hits;
  }

  shakeJar() {
    if (this.glassState === 'shattered') return;
    this._calmGraceTimer = 0;
    this._shakeTimer = 0.95;
    this._shakePhase = 0;
    this.state.shakeMag = 1.45;
    this._pendingStartle = 1.0;
    if (this.jarBody) this.jarBody.wakeUp();
  }

  flipAndPourJar() {
    if (this.glassState === 'shattered') return;
    this._calmGraceTimer = 0;
    this._flipTimer = this._flipDuration;
    this._flipGraceTimer = 0.55;
    this._shakeTimer = 0;
    this._grabActive = false;
    this._pendingStartle = 1.0;
    if (this.jarBody) this.jarBody.wakeUp();
  }

  dropObject(kind = 'random') {
    this._calmGraceTimer = 0;
    const chosenKind =
      kind === 'random' ? PEBBLE_KINDS[Math.floor(this._rand() * PEBBLE_KINDS.length)] : kind;
    const dropped = this.granular.dropGrain(chosenKind, this.state.jarPos, this.state.jarQuat);
    this._syncGranularMirrors();
    // Return live handle with up-to-date pos backed by the slot
    return {
      id: dropped.id,
      kind: chosenKind,
      radius: dropped.radius,
      slot: dropped.id,
      get pos() {
        return {
          x: this._g.px[this.slot],
          y: this._g.py[this.slot],
          z: this._g.pz[this.slot],
        };
      },
      _g: this.granular,
    };
  }

  /**
   * Catastrophic glass fracture: pops cork if sealed, bursts exact curved jar wall/shoulder
   * shards into Rapier3D, releases glass wall containment in GranularWorld, and sprays
   * perched water droplets from the LECA drainage bed.
   */
  smashJar() {
    if (this.glassState === 'shattered') return false;
    this._calmGraceTimer = 0;
    this.glassState = 'shattered';
    this.glassIntegrity = 0;
    this.state.glassState = 'shattered';
    this.state.glassIntegrity = 0;
    this.state.events.shattered = true;
    this._flipTimer = 0;
    this._flipGraceTimer = 0;
    this._shakeTimer = 0;
    this._grabActive = false;
    this._tapStress = 0;

    if (this._lastSealed) {
      this.setSealed(false);
    }

    for (const s of this.glassShards) {
      if (s.body && this.worldExternal) this.worldExternal.removeRigidBody(s.body);
    }
    this.glassShards.length = 0;

    const jp = this.state.jarPos;
    const jq = this.state.jarQuat;
    const jarLin = this.jarBody ? this.jarBody.linvel() : this._fbJarVel;

    for (const spec of this.shardSpecs) {
      const wOff = quatRotateVec(jq, spec.localPos);
      const wx = jp.x + wOff.x;
      const wy = Math.max(0.05, jp.y + wOff.y);
      const wz = jp.z + wOff.z;
      const wQuat = mulQuat(jq, spec.localQuat);

      const dirXZ = {
        x: wOff.x || Math.cos(spec.aMid),
        z: wOff.z || Math.sin(spec.aMid),
      };
      const lenXZ = Math.hypot(dirXZ.x, dirXZ.z) || 1;
      const spd = 1.45 + this._rand() * 2.6;
      const outVel = {
        x: (dirXZ.x / lenXZ) * spd + jarLin.x * 0.55 + (this._rand() - 0.5) * 0.55,
        y: 0.75 + this._rand() * 2.1 + Math.max(0, jarLin.y * 0.3),
        z: (dirXZ.z / lenXZ) * spd + jarLin.z * 0.55 + (this._rand() - 0.5) * 0.55,
      };
      const spin = {
        x: (this._rand() - 0.5) * 14,
        y: (this._rand() - 0.5) * 14,
        z: (this._rand() - 0.5) * 14,
      };

      let body = null;
      if (this.worldExternal && this.RAPIER) {
        const RAPIER = this.RAPIER;
        const desc = RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(wx, wy, wz)
          .setRotation(wQuat)
          .setLinvel(outVel.x, outVel.y, outVel.z)
          .setAngvel(spin)
          .setLinearDamping(0.18)
          .setAngularDamping(0.32);
        body = this.worldExternal.createRigidBody(desc);
        this.worldExternal.createCollider(
          RAPIER.ColliderDesc.cuboid(spec.halfW * 0.68, spec.halfH * 0.68, 0.015)
            .setDensity(1.6)
            .setFriction(0.45)
            .setRestitution(0.34)
            .setCollisionGroups(0x00040005),
          body
        );
      }

      this.glassShards.push({
        id: spec.id,
        spec,
        active: true,
        pos: { x: wx, y: wy, z: wz },
        vel: { ...outVel },
        quat: wQuat,
        body,
      });
    }

    this.granular.burstWaterOnShatter(jp, jq);
    this._puddleTarget = 1.0;
    this.puddleCenter = { x: jp.x, z: jp.z };
    this.state.puddleCenter = { ...this.puddleCenter };

    if (this.jarBody) {
      this.jarBody.setBodyType(this.RAPIER.RigidBodyType.KinematicPositionBased, false);
      this.jarBody.setTranslation({ x: 0, y: -20, z: 0 }, false);
    }
    return true;
  }

  rebuildJar() {
    for (const s of this.glassShards) {
      if (s.body && this.worldExternal) this.worldExternal.removeRigidBody(s.body);
    }
    this.glassShards.length = 0;

    this.glassState = 'intact';
    this.glassIntegrity = 1.0;
    this.soilFillFrac = 1.0;
    this.puddleFrac = 0.0;
    this._puddleTarget = 0.0;
    this.crackAngle = 0;

    this.state.glassState = 'intact';
    this.state.glassIntegrity = 1.0;
    this.state.soilFillFrac = 1.0;
    this.state.puddleFrac = 0.0;

    if (this.jarBody && this.RAPIER) {
      this.jarBody.setBodyType(this.RAPIER.RigidBodyType.Dynamic, true);
    }
    this._lastSealed = true;
    if (this.corkBody && this.RAPIER) {
      this.corkBody.setBodyType(this.RAPIER.RigidBodyType.KinematicPositionBased, false);
      if (this.corkCollider) this.corkCollider.setCollisionGroups(0x00020000);
    }
    this.resetJarPose();
    this.state.corkPose = {
      pos: { x: 0, y: 2.86, z: 0 },
      quat: { x: 0, y: 0, z: 0, w: 1 },
    };
    this.granular.reset();
    this._calmGraceTimer = 0.45;
    this._syncGranularMirrors();
  }

  resetJarPose() {
    this._grabActive = false;
    this._grabTiltRad = 0;
    this._shakeTimer = 0;
    this._flipTimer = 0;
    this._flipGraceTimer = 0;
    this._tapStress = 0;
    this.state.jarPos = { x: 0, y: 0, z: 0 };
    this.state.jarQuat = { x: 0, y: 0, z: 0, w: 1 };
    this.state.localAccel = { x: 0, y: 0, z: 0 };
    this.state.shakeMag = 0;
    this.state.jarTiltDeg = 0;
    this.state.sloshX = 0;
    this.state.sloshZ = 0;
    this.state.sloshVelX = 0;
    this.state.sloshVelZ = 0;
    this._prevJarVel = { x: 0, y: 0, z: 0 };
    this._fbJarVel = { x: 0, y: 0, z: 0 };
    this._fbJarAng = { x: 0, y: 0, z: 0 };

    if (this.jarBody && this.glassState !== 'shattered') {
      this.jarBody.setTranslation({ x: 0, y: 0.002, z: 0 }, true);
      this.jarBody.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      this.jarBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
      this.jarBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
    }
    if (this._lastSealed && this.corkBody) {
      this.corkBody.setTranslation({ x: 0, y: 2.86, z: 0 }, true);
      this.corkBody.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
    }
  }

  _applyExternalForces(dt) {
    if (this._flipTimer > 0 && this.glassState !== 'shattered') {
      this._flipTimer = Math.max(0, this._flipTimer - dt);
      this._flipGraceTimer = 0.55;
      const elapsed = this._flipDuration - this._flipTimer;
      // Lift first, invert smoothly ~142 deg + crisp shake to un-bridge cohesive damp soil
      let targetTiltZ;
      let targetY;
      let targetX;
      if (elapsed < 0.42) {
        const liftT = elapsed / 0.42;
        targetTiltZ = 0.10 * liftT;
        targetY = 0.15 + (2.52 - 0.15) * liftT;
        targetX = -0.30 * liftT;
      } else if (elapsed < 2.60) {
        targetTiltZ = Math.PI * 0.79 + Math.sin(elapsed * 16.0) * 0.12;
        targetY = 2.52 + Math.sin(elapsed * 19.0) * 0.14;
        targetX = -0.35 + Math.sin(elapsed * 14.0) * 0.28;
      } else {
        const retT = clamp(this._flipTimer / 0.60, 0, 1);
        targetTiltZ = Math.PI * 0.79 * retT;
        targetY = Math.max(0.05, 0.05 + (2.52 - 0.05) * Math.pow(retT, 1.3));
        targetX = -0.35 * retT;
      }

      if (this.jarBody) {
        const cur = this.jarBody.translation();
        const vel = this.jarBody.linvel();
        const m = this.jarBody.mass();
        this.jarBody.applyImpulse(
          {
            x: ((targetX - cur.x) * 140 - vel.x * 22) * m * dt,
            y: ((targetY - cur.y) * 180 - vel.y * 24) * m * dt,
            z: ((0 - cur.z) * 140 - vel.z * 22) * m * dt,
          },
          true
        );
        if (elapsed >= 2.60 && cur.y < 0.35 && vel.y < -0.6) {
          this.jarBody.setLinvel({ x: vel.x * 0.5, y: -0.4, z: vel.z * 0.5 }, true);
        }
        const hq = targetTiltZ * 0.5;
        this.jarBody.setRotation({ x: 0, y: 0, z: Math.sin(hq), w: Math.cos(hq) }, true);
        this.jarBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
      } else {
        this._fbJarVel.x += ((targetX - this.state.jarPos.x) * 16 - this._fbJarVel.x * 6) * dt;
        this._fbJarVel.y += ((targetY - this.state.jarPos.y) * 18 - this._fbJarVel.y * 6) * dt;
        const hq = targetTiltZ * 0.5;
        this.state.jarQuat = { x: 0, y: 0, z: Math.sin(hq), w: Math.cos(hq) };
      }
      this.state.shakeMag = Math.max(this.state.shakeMag, 1.0);
    }

    if (this._shakeTimer > 0 && this.glassState !== 'shattered') {
      this._shakeTimer = Math.max(0, this._shakeTimer - dt);
      this._shakePhase += dt * 30.0;
      const env = Math.min(1, this._shakeTimer / 0.25);
      const sx = Math.sin(this._shakePhase) * 0.42 * env;
      const sz = Math.cos(this._shakePhase * 1.18) * 0.34 * env;
      const sy = 0.26 * Math.sin(Math.min(Math.PI, (1 - this._shakeTimer / 0.95) * Math.PI));
      if (this.jarBody) {
        const cur = this.jarBody.translation();
        const vel = this.jarBody.linvel();
        const m = this.jarBody.mass();
        this.jarBody.applyImpulse(
          {
            x: ((sx - cur.x) * 140 - vel.x * 16) * m * dt,
            y: ((sy - cur.y) * 160 - vel.y * 14) * m * dt,
            z: ((sz - cur.z) * 140 - vel.z * 16) * m * dt,
          },
          true
        );
        this.jarBody.applyTorqueImpulse({ x: sz * 18 * m * dt, y: 0, z: -sx * 18 * m * dt }, true);
      } else {
        this._fbJarVel.x += (sx * 16 - this._fbJarVel.x * 6) * dt;
        this._fbJarVel.z += (sz * 16 - this._fbJarVel.z * 6) * dt;
        this._fbJarVel.y += (sy * 12 - this._fbJarVel.y * 5) * dt;
        this._fbJarAng.z -= sx * 14 * dt;
        this._fbJarAng.x += sz * 14 * dt;
      }
      this.state.shakeMag = Math.max(this.state.shakeMag, 1.15 * env);
    }

    if (this._grabActive && this.glassState !== 'shattered') {
      const tgt = this._grabTarget;
      if (this.jarBody) {
        const curPos = this.jarBody.translation();
        const curQuat = this.jarBody.rotation();
        const anchorWorld = quatRotateVec(curQuat, this._grabAnchorLocal);
        const curAnchor = {
          x: curPos.x + anchorWorld.x,
          y: curPos.y + anchorWorld.y,
          z: curPos.z + anchorWorld.z,
        };
        const vel = this.jarBody.linvel();
        const m = this.jarBody.mass();
        const fx = clamp((tgt.x - curAnchor.x) * 180 - vel.x * 22, -260, 260) * m * dt;
        const fy = clamp((tgt.y - curAnchor.y) * 210 - vel.y * 24, -220, 320) * m * dt;
        const fz = clamp((tgt.z - curAnchor.z) * 180 - vel.z * 22, -260, 260) * m * dt;
        this.jarBody.applyImpulseAtPoint({ x: fx, y: fy, z: fz }, curAnchor, true);
        if (Math.abs(this._grabTiltRad) > 0.04) {
          const hq = this._grabTiltRad * 0.5;
          this.jarBody.setRotation({ x: 0, y: 0, z: Math.sin(hq), w: Math.cos(hq) }, true);
        }
      } else {
        this._fbJarVel.x += clamp((tgt.x - this.state.jarPos.x) * 16 - this._fbJarVel.x * 5, -14, 14) * dt;
        this._fbJarVel.y += clamp((Math.max(0, tgt.y - 1.2) - this.state.jarPos.y) * 16 - this._fbJarVel.y * 5, -12, 16) * dt;
        this._fbJarVel.z += clamp((tgt.z - this.state.jarPos.z) * 16 - this._fbJarVel.z * 5, -14, 14) * dt;
        if (Math.abs(this._grabTiltRad) > 0.04) {
          const hq = this._grabTiltRad * 0.5;
          this.state.jarQuat = { x: 0, y: 0, z: Math.sin(hq), w: Math.cos(hq) };
        }
      }
    }
  }

  _checkImpactDamage(dt, jarVel, prevVel) {
    if (this._impactCooldown > 0) this._impactCooldown = Math.max(0, this._impactCooldown - dt);
    if (this._flipGraceTimer > 0) this._flipGraceTimer = Math.max(0, this._flipGraceTimer - dt);
    if (this._tapStress > 0) this._tapStress = Math.max(0, this._tapStress - dt * 0.55);

    if (
      this.glassState !== 'shattered' &&
      this._flipTimer <= 0 &&
      this._flipGraceTimer <= 0 &&
      this._impactCooldown <= 0 &&
      this.state.jarPos.y < 0.40
    ) {
      const dv = Math.hypot(jarVel.x - prevVel.x, jarVel.y - prevVel.y, jarVel.z - prevVel.z);
      if (dv > 4.2 || (this.glassState === 'cracked' && dv > 2.4)) {
        this._impactCooldown = 0.35;
        this.smashJar();
      } else if (dv > 2.5 && this.glassState === 'intact') {
        this._impactCooldown = 0.30;
        this.glassState = 'cracked';
        this.glassIntegrity = 0.45;
        this.crackAngle = Math.atan2(jarVel.x || 0.4, jarVel.z || 0.8);
        this.state.glassState = 'cracked';
        this.state.glassIntegrity = 0.45;
        this.state.crackAngle = this.crackAngle;
        this.state.events.cracked = true;
      }
    }
  }

  _syncShardsFallback(dt) {
    for (const s of this.glassShards) {
      if (!s.active) continue;
      s.vel.y += GRAVITY_Y * dt;
      s.pos.x += s.vel.x * dt;
      s.pos.y += s.vel.y * dt;
      s.pos.z += s.vel.z * dt;
      if (s.pos.y < 0.04) {
        s.pos.y = 0.04;
        s.vel.y = s.vel.y < -0.6 ? -s.vel.y * 0.30 : 0;
        s.vel.x *= 0.78;
        s.vel.z *= 0.78;
      }
    }
  }

  _syncGranularMirrors() {
    const g = this.granular;
    const stats = g.getStats();
    const prevOutside = this.spilledDirt.length + this.spilledLeca.length;

    this.soilFillFrac = stats.soilFillFrac;
    this.state.soilFillFrac = stats.soilFillFrac;

    this.pebbles.length = 0;
    this.spilledDirt.length = 0;
    this.spilledLeca.length = 0;

    for (let i = 0; i < g.maxGrains; i++) {
      if (!g.active[i]) continue;
      if (g.kind[i] === GRAIN_PEBBLE) {
        this.pebbles.push({
          id: i,
          pos: { x: g.px[i], y: g.py[i], z: g.pz[i] },
          radius: g.rad[i],
        });
      }
      if (!g.insideJar[i]) {
        if (g.kind[i] === GRAIN_LECA) {
          this.spilledLeca.push(i);
        } else {
          this.spilledDirt.push(i);
        }
      }
    }

    if (stats.outsideCount > prevOutside && this.glassState !== 'shattered') {
      this.state.events.spilling = true;
    }
  }

  step(dtReal, sealed = true, wetness = 0.72) {
    const dt = clamp(dtReal || 0.016, 0.001, 0.045);
    if (this._calmGraceTimer > 0) this._calmGraceTimer = Math.max(0, this._calmGraceTimer - dt);
    this.wetness = wetness;
    this.state.events = { cracked: false, shattered: false, spilling: false };

    if (this.glassState !== 'shattered' && Boolean(sealed) !== this._lastSealed) {
      this.setSealed(sealed);
    }

    const fixedStep = 1 / 60;
    this._accum = Math.min(0.05, this._accum + dt);
    let jarVel = { ...this._prevJarVel };

    if (this.worldExternal && this.jarBody) {
      while (this._accum >= fixedStep) {
        this._accum -= fixedStep;
        this._applyExternalForces(fixedStep);
        this.worldExternal.step();

        if (this.glassState !== 'shattered') {
          const jp = this.jarBody.translation();
          const dist = Math.hypot(jp.x, jp.z);
          if (dist > 3.6) {
            const s = 3.6 / dist;
            this.jarBody.setTranslation({ x: jp.x * s, y: jp.y, z: jp.z * s }, true);
            const v = this.jarBody.linvel();
            this.jarBody.setLinvel({ x: v.x * 0.3, y: v.y, z: v.z * 0.3 }, true);
          }

          if (this._lastSealed && this.corkBody) {
            const q = this.jarBody.rotation();
            const mouthOff = quatRotateVec(q, { x: 0, y: 2.86, z: 0 });
            const targetCork = { x: jp.x + mouthOff.x, y: jp.y + mouthOff.y, z: jp.z + mouthOff.z };
            if (this._corkReturning) {
              this._corkReturnT = Math.min(1, this._corkReturnT + fixedStep * 3.2);
              const t = 1 - Math.pow(1 - this._corkReturnT, 3);
              const arc = Math.sin(t * Math.PI) * 0.55;
              this.corkBody.setNextKinematicTranslation({
                x: this._corkReturnStart.x + (targetCork.x - this._corkReturnStart.x) * t,
                y: this._corkReturnStart.y + (targetCork.y - this._corkReturnStart.y) * t + arc,
                z: this._corkReturnStart.z + (targetCork.z - this._corkReturnStart.z) * t,
              });
              this.corkBody.setNextKinematicRotation(q);
              if (this._corkReturnT >= 1) this._corkReturning = false;
            } else {
              this.corkBody.setNextKinematicTranslation(targetCork);
              this.corkBody.setNextKinematicRotation(q);
            }
          }

          const curV = this.jarBody.linvel();
          const prevV = { ...this._prevJarVel };
          const rawAx = (curV.x - prevV.x) / fixedStep;
          const rawAy = (curV.y - prevV.y) / fixedStep;
          const rawAz = (curV.z - prevV.z) / fixedStep;
          this._prevJarVel = { x: curV.x, y: curV.y, z: curV.z };
          jarVel = curV;

          this._checkImpactDamage(fixedStep, curV, prevV);

          const q = this.jarBody.rotation();
          const gLocal = quatConjugateRotateVec(q, {
            x: clamp(-rawAx, -22, 22),
            y: GRAVITY_Y + clamp(-rawAy, -18, 18),
            z: clamp(-rawAz, -22, 22),
          });
          this.state.localAccel = { x: gLocal.x, y: gLocal.y - GRAVITY_Y, z: gLocal.z };
        }
      }

      if (this.glassState !== 'shattered') {
        const jp = this.jarBody.translation();
        const jq = this.jarBody.rotation();
        if (Number.isFinite(jp.x) && Number.isFinite(jp.y) && Number.isFinite(jp.z)) {
          this.state.jarPos = { x: jp.x, y: Math.max(-0.02, jp.y), z: jp.z };
        }
        if (Number.isFinite(jq.x) && Number.isFinite(jq.w)) {
          this.state.jarQuat = { x: jq.x, y: jq.y, z: jq.z, w: jq.w };
        }
      }
      if (this.corkBody) {
        const cp = this.corkBody.translation();
        const cq = this.corkBody.rotation();
        if (Number.isFinite(cp.x) && Number.isFinite(cp.y) && Number.isFinite(cp.z)) {
          this.state.corkPose.pos = { x: cp.x, y: Math.max(0.16, cp.y), z: cp.z };
          this.state.corkPose.quat = { x: cq.x, y: cq.y, z: cq.z, w: cq.w };
        }
      }
      for (const s of this.glassShards) {
        if (!s.body) continue;
        const sp = s.body.translation();
        const sq = s.body.rotation();
        if (Number.isFinite(sp.x) && Number.isFinite(sp.y) && Number.isFinite(sp.z)) {
          s.pos = { x: sp.x, y: Math.max(0.03, sp.y), z: sp.z };
          s.quat = { x: sq.x, y: sq.y, z: sq.z, w: sq.w };
        }
      }
    } else {
      const prevV = { ...this._fbJarVel };
      this._stepFallback(dt);
      jarVel = this._fbJarVel;
      this._checkImpactDamage(dt, jarVel, prevV);
      this._syncShardsFallback(dt);
    }

    // Step unified cohesive granular & live prop solver in shared world space
    const calmRest =
      this._calmGraceTimer > 0 &&
      this.glassState === 'intact' &&
      !this._grabActive &&
      this._flipTimer <= 0 &&
      this._shakeTimer <= 0;
    this.granular.step(dt, {
      jarPos: calmRest ? { x: 0, y: 0, z: 0 } : this.state.jarPos,
      jarQuat: calmRest ? { x: 0, y: 0, z: 0, w: 1 } : this.state.jarQuat,
      jarVel: calmRest ? { x: 0, y: 0, z: 0 } : jarVel,
      sealed: this._lastSealed,
      glassState: this.glassState,
      wetness: this.wetness,
    });
    this._syncGranularMirrors();

    const upVec = quatRotateVec(this.state.jarQuat, { x: 0, y: 1, z: 0 });
    this.state.jarTiltDeg = (Math.acos(clamp(upVec.y, -1, 1)) * 180) / Math.PI;

    if (this.puddleFrac < this._puddleTarget) {
      this.puddleFrac = Math.min(this._puddleTarget, this.puddleFrac + dt * 0.95);
      this.state.puddleFrac = this.puddleFrac;
    }

    const targetSloshX = clamp(this.state.localAccel.x * 0.045, -0.22, 0.22);
    const targetSloshZ = clamp(this.state.localAccel.z * 0.045, -0.22, 0.22);
    this.state.sloshVelX += ((targetSloshX - this.state.sloshX) * 32 - this.state.sloshVelX * 2.8) * dt;
    this.state.sloshVelZ += ((targetSloshZ - this.state.sloshZ) * 32 - this.state.sloshVelZ * 2.8) * dt;
    this.state.sloshX = clamp(this.state.sloshX + this.state.sloshVelX * dt, -0.24, 0.24);
    this.state.sloshZ = clamp(this.state.sloshZ + this.state.sloshVelZ * dt, -0.24, 0.24);

    const speedMag = Math.hypot(jarVel.x, jarVel.y, jarVel.z);
    this.state.shakeMag = Math.max(0, Math.min(1.5, this.state.shakeMag * Math.exp(-dt * 2.4) + speedMag * 0.02));
    this.state.pendingStartle = this._pendingStartle;
    this._pendingStartle = 0;

    return this.state;
  }

  _stepFallback(dt) {
    this._applyExternalForces(dt);

    const jp = this.state.jarPos;
    const jv = this._fbJarVel;
    if (this.glassState !== 'shattered') {
      if (!this._grabActive && this._flipTimer <= 0) {
        if (jp.y > 0.0005 || jv.y > 0.02) {
          jv.y += GRAVITY_Y * dt;
        } else {
          jv.y = 0;
        }
        jv.x *= Math.exp(-dt * 2.8);
        jv.z *= Math.exp(-dt * 2.8);
      }
      jp.x = clamp(jp.x + jv.x * dt, -3.5, 3.5);
      jp.y += jv.y * dt;
      jp.z = clamp(jp.z + jv.z * dt, -3.5, 3.5);
      if (jp.y <= 0) {
        jp.y = 0;
        jv.y = jv.y < -0.45 ? -jv.y * 0.18 : 0;
      }

      if (this._flipTimer <= 0 && Math.abs(this._grabTiltRad) <= 0.04) {
        const q = this.state.jarQuat;
        const rx = q.x * 2;
        const rz = q.z * 2;
        this._fbJarAng.x += (-rx * 24 - this._fbJarAng.x * 4.5) * dt;
        this._fbJarAng.z += (-rz * 24 - this._fbJarAng.z * 4.5) * dt;
        const hx = this._fbJarAng.x * dt * 0.5;
        const hz = this._fbJarAng.z * dt * 0.5;
        const nx = q.x + q.w * hx + q.y * hz;
        const ny = q.y + q.z * hx - q.x * hz;
        const nz = q.z + q.w * hz - q.y * hx;
        const nw = q.w - q.x * hx - q.z * hz;
        const qLen = Math.hypot(nx, ny, nz, nw) || 1;
        this.state.jarQuat = { x: nx / qLen, y: ny / qLen, z: nz / qLen, w: nw / qLen };
      }
    }

    const rawAx = (jv.x - this._prevJarVel.x) / dt;
    const rawAz = (jv.z - this._prevJarVel.z) / dt;
    this._prevJarVel = { ...jv };
    const gLocal = quatConjugateRotateVec(this.state.jarQuat, {
      x: clamp(-rawAx, -22, 22),
      y: GRAVITY_Y,
      z: clamp(-rawAz, -22, 22),
    });
    this.state.localAccel = { x: gLocal.x, y: gLocal.y - GRAVITY_Y, z: gLocal.z };

    const mouthOff = quatRotateVec(this.state.jarQuat, { x: 0, y: 2.86, z: 0 });
    const targetCork = { x: jp.x + mouthOff.x, y: jp.y + mouthOff.y, z: jp.z + mouthOff.z };
    if (this._lastSealed) {
      if (this._corkReturning) {
        this._corkReturnT = Math.min(1, this._corkReturnT + dt * 3.2);
        const t = 1 - Math.pow(1 - this._corkReturnT, 3);
        this.state.corkPose.pos = {
          x: this._corkReturnStart.x + (targetCork.x - this._corkReturnStart.x) * t,
          y: this._corkReturnStart.y + (targetCork.y - this._corkReturnStart.y) * t + Math.sin(t * Math.PI) * 0.55,
          z: this._corkReturnStart.z + (targetCork.z - this._corkReturnStart.z) * t,
        };
        if (this._corkReturnT >= 1) this._corkReturning = false;
      } else {
        this.state.corkPose.pos = targetCork;
      }
      this.state.corkPose.quat = { ...this.state.jarQuat };
    } else {
      const cp = this.state.corkPose.pos;
      const cv = this._fbCorkVel;
      cv.y += GRAVITY_Y * dt;
      cp.x += cv.x * dt;
      cp.y += cv.y * dt;
      cp.z += cv.z * dt;
      if (cp.y <= 0.17) {
        cp.y = 0.17;
        cv.y = Math.abs(cv.y) > 0.4 ? -cv.y * 0.35 : 0;
        cv.x *= 0.84;
        cv.z *= 0.84;
      }
    }
  }
}
