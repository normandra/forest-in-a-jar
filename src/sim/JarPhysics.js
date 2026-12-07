/**
 * Dual-world destructive 3D rigid-body physics engine for Sylva in Vitro powered by
 * Rapier3D WebAssembly (@dimforge/rapier3d-compat), with a matching analytical
 * fallback for headless verification or offline environments.
 *
 * Capabilities:
 * - worldExternal: Heavy bottom-weighted glass jar on walnut tabletop, dynamic
 *   beveled cork stopper, spilled granular soil & LECA heaps, exploded 3D glass
 *   shards, and uprooted boulders/driftwood/ferns/calathea rigid bodies.
 * - worldInternal: Non-inertial jar-local collision space for interior pebbles,
 *   acorns, and bark chips using exact sculpted terrain trimesh + glass walls.
 * - Destructive Mechanics: Throw velocity & impact deceleration detection -> 2-stage
 *   glass fracture (intact -> cracked -> shattered), manual/automated flip-and-pour
 *   soil spilling, water puddle expansion, and full Rebuild Jar recovery.
 */

const GRAVITY_Y = -9.81;
const PEBBLE_KINDS = ['pebble', 'acorn', 'bark'];
const INITIAL_PEBBLE_COUNT = 18;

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

function defaultTerrainHeight(x, z) {
  const r = Math.hypot(x, z);
  const edgeFade = Math.max(0, 1 - Math.pow(Math.min(1, r / 1.06), 2.8));
  const rimWave =
    0.022 * Math.sin(Math.atan2(z, x) * 5.0 + 0.6) +
    0.012 * Math.cos(Math.atan2(z, x) * 9.0 - 0.4);
  const terrace =
    0.165 * Math.exp(-((x + 0.30) * (x + 0.30) + (z + 0.36) * (z + 0.36)) / 0.34) +
    0.105 * Math.exp(-((x - 0.36) * (x - 0.36) + (z + 0.20) * (z + 0.20)) / 0.26) -
    0.055 * Math.exp(-((x - 0.14) * (x - 0.14) + (z - 0.42) * (z - 0.42)) / 0.22);
  const micro =
    0.024 * Math.sin(x * 5.4 + 0.4) * Math.cos(z * 5.0 - 0.3) +
    0.015 * Math.sin((x + z) * 9.4) +
    0.009 * Math.cos(x * 16.0 - z * 14.0);
  return 0.85 + rimWave * (0.4 + 0.6 * (r / 1.065)) + (terrace + micro) * edgeFade;
}

export class JarPhysics {
  constructor(opts = {}) {
    this.terrainGeo = opts.terrainGeo || null;
    this.terrainHeightFn = opts.terrainHeightFn || defaultTerrainHeight;
    this.boulderColliders = opts.boulderColliders || [];
    this.woodColliders = opts.woodColliders || [];
    this.isMobile = Boolean(opts.isMobile);

    this.maxPebbles = this.isMobile ? 40 : 64;
    this.maxSpilledDirt = this.isMobile ? 130 : 260;
    this.maxSpilledLeca = this.isMobile ? 55 : 110;
    this.maxShards = this.isMobile ? 24 : 40;

    this.RAPIER = null;
    this.backend = 'analytical-fallback';
    this.version = null;

    this.worldExternal = null;
    this.worldInternal = null;
    this.jarBody = null;
    this.jarColliders = [];
    this.corkBody = null;
    this.corkCollider = null;
    this.neckCapCollider = null;
    this.internalDynamic = [];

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
    this._flipDuration = 2.6;
    this._flipGraceTimer = 0;
    this._pourCooldown = 0;
    this._impactCooldown = 0;
    this._tapStress = 0;
    this._pendingStartle = 0;
    this._rngState = 48271;

    this._prevJarVel = { x: 0, y: 0, z: 0 };
    this._fbJarVel = { x: 0, y: 0, z: 0 };
    this._fbJarAng = { x: 0, y: 0, z: 0 };
    this._fbCorkVel = { x: 0, y: 0, z: 0 };

    this.pebbles = [];
    this.spilledDirt = [];
    this.spilledLeca = [];
    this.glassShards = [];
    this.detachedItems = [];

    this.glassState = 'intact'; // 'intact' | 'cracked' | 'shattered'
    this.glassIntegrity = 1.0;
    this.soilFillFrac = 1.0;
    this.puddleFrac = 0.0;
    this._puddleTarget = 0.0;
    this.puddleCenter = { x: 0, z: 0 };
    this.crackAngle = 0;
    this.contentsDetached = false;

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
      contentsDetached: false,
      events: {
        cracked: false,
        shattered: false,
        spilling: false,
        shouldDetach: false,
      },
    };

    this._seedInitialPebbles();
  }

  _rand() {
    this._rngState = (this._rngState * 1664525 + 1013904223) >>> 0;
    return this._rngState / 4294967296;
  }

  _seedInitialPebbles() {
    this.pebbles.length = 0;
    for (let i = 0; i < INITIAL_PEBBLE_COUNT; i++) {
      const ang = (i / INITIAL_PEBBLE_COUNT) * Math.PI * 2 + this._rand() * 0.4;
      const rad = 0.24 + this._rand() * 0.64;
      const x = Math.cos(ang) * rad;
      const z = Math.sin(ang) * rad;
      const radius = 0.022 + this._rand() * 0.015;
      const y = this.terrainHeightFn(x, z) + radius + 0.012;
      const kind = PEBBLE_KINDS[i % PEBBLE_KINDS.length];
      this.pebbles.push({
        id: i + 1,
        kind,
        radius,
        pos: { x, y, z },
        vel: { x: 0, y: 0, z: 0 },
        quat: { x: 0, y: Math.sin(ang * 0.5), z: 0, w: Math.cos(ang * 0.5) },
        hueShift: this._rand(),
        body: null,
      });
    }
    this._nextPebbleId = INITIAL_PEBBLE_COUNT + 1;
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
      this._buildRapierWorlds(RAPIER);
      this.backend = 'rapier-wasm';
      this.version = typeof RAPIER.version === 'function' ? RAPIER.version() : '0.21.0';
      return true;
    } catch (_err) {
      this.backend = 'analytical-fallback';
      return false;
    }
  }

  _buildRapierWorlds(RAPIER) {
    // 1. External World: jar + table + cork + spilled dirt/LECA/shards/detached items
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
    const corkCol = wExt.createCollider(
      RAPIER.ColliderDesc.cylinder(0.17, 0.66)
        .setDensity(0.30)
        .setFriction(0.68)
        .setRestitution(0.36)
        .setCollisionGroups(0x00020000),
      corkBody
    );
    this.corkCollider = corkCol;
    if (this._lastSealed) {
      corkBody.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, false);
    }

    // 2. Internal World: non-inertial jar-local collision space
    const wInt = new RAPIER.World({ x: 0, y: GRAVITY_Y, z: 0 });
    this.worldInternal = wInt;
    const intFloorBody = wInt.createRigidBody(RAPIER.RigidBodyDesc.fixed());

    if (this.terrainGeo && this.terrainGeo.attributes?.position && this.terrainGeo.index) {
      const verts = new Float32Array(this.terrainGeo.attributes.position.array);
      const idxs = new Uint32Array(this.terrainGeo.index.array);
      wInt.createCollider(
        RAPIER.ColliderDesc.trimesh(verts, idxs).setFriction(0.78).setRestitution(0.20),
        intFloorBody
      );
    }
    wInt.createCollider(
      RAPIER.ColliderDesc.cylinder(0.39, 1.07).setTranslation(0, 0.39, 0).setFriction(0.8).setRestitution(0.15),
      intFloorBody
    );

    const wallSegs = 24;
    const wallR = 1.08;
    const halfSegW = Math.tan(Math.PI / wallSegs) * wallR * 1.15;
    for (let i = 0; i < wallSegs; i++) {
      const a = (i / wallSegs) * Math.PI * 2;
      const qy = Math.sin(-a * 0.5);
      const qw = Math.cos(-a * 0.5);
      wInt.createCollider(
        RAPIER.ColliderDesc.cuboid(halfSegW, 0.85, 0.03)
          .setTranslation(Math.sin(a) * wallR, 1.48, Math.cos(a) * wallR)
          .setRotation({ x: 0, y: qy, z: 0, w: qw })
          .setFriction(0.25)
          .setRestitution(0.45),
        intFloorBody
      );
    }
    const neckSegs = 16;
    for (let i = 0; i < neckSegs; i++) {
      const a = (i / neckSegs) * Math.PI * 2;
      const nx = Math.sin(a);
      const nz = Math.cos(a);
      const c = Math.cos(0.42);
      const s = Math.sin(0.42);
      wInt.createCollider(
        RAPIER.ColliderDesc.cuboid(0.22, 0.34, 0.035)
          .setTranslation(nx * 0.89, 2.48, nz * 0.89)
          .setRotation({ x: s * nz, y: 0, z: -s * nx, w: c })
          .setFriction(0.25)
          .setRestitution(0.40),
        intFloorBody
      );
    }
    this.neckCapCollider = wInt.createCollider(
      RAPIER.ColliderDesc.cylinder(0.05, 0.72).setTranslation(0, 2.86, 0).setRestitution(0.35),
      intFloorBody
    );
    this.neckCapCollider.setEnabled(this._lastSealed);

    for (const b of this.boulderColliders) {
      wInt.createCollider(
        RAPIER.ColliderDesc.ball(b.r).setTranslation(b.x, b.y, b.z).setFriction(0.72).setRestitution(0.28),
        intFloorBody
      );
    }
    for (const w of this.woodColliders) {
      wInt.createCollider(
        RAPIER.ColliderDesc.ball(w.r).setTranslation(w.x, w.y, w.z).setFriction(0.75).setRestitution(0.22),
        intFloorBody
      );
    }

    this.internalDynamic.length = 0;
    for (const p of this.pebbles) {
      this._attachRapierPebble(p);
    }
  }

  _attachRapierPebble(p) {
    if (!this.RAPIER || !this.worldInternal) return;
    const RAPIER = this.RAPIER;
    const desc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(p.pos.x, p.pos.y, p.pos.z)
      .setLinvel(p.vel.x, p.vel.y, p.vel.z)
      .setLinearDamping(0.45)
      .setAngularDamping(0.85)
      .setCcdEnabled(true);
    const body = this.worldInternal.createRigidBody(desc);
    const colDesc =
      p.kind === 'bark'
        ? RAPIER.ColliderDesc.cuboid(p.radius * 1.15, p.radius * 0.48, p.radius * 0.85)
        : p.kind === 'acorn'
        ? RAPIER.ColliderDesc.capsule(p.radius * 0.55, p.radius * 0.72)
        : RAPIER.ColliderDesc.ball(p.radius);
    colDesc.setDensity(p.kind === 'bark' ? 0.65 : 2.1).setFriction(0.76).setRestitution(0.28);
    this.worldInternal.createCollider(colDesc, body);
    p.body = body;
    this.internalDynamic.push(p);
  }

  getDebugInfo() {
    return {
      backend: this.backend,
      version: this.version,
      pebbleCount: this.pebbles.length,
      spilledDirtCount: this.spilledDirt.length,
      spilledLecaCount: this.spilledLeca.length,
      shardCount: this.glassShards.length,
      detachedCount: this.detachedItems.length,
      glassState: this.glassState,
      glassIntegrity: Number(this.glassIntegrity.toFixed(2)),
      soilFillFrac: Number(this.soilFillFrac.toFixed(2)),
      puddleFrac: Number(this.puddleFrac.toFixed(2)),
      bodyCount:
        this.worldExternal && this.worldInternal
          ? this.worldExternal.bodies.len() + this.worldInternal.bodies.len()
          : this.pebbles.length + this.spilledDirt.length + this.spilledLeca.length + this.glassShards.length + 2,
      jarTiltDeg: Number(this.state.jarTiltDeg.toFixed(1)),
      jarPos: { ...this.state.jarPos },
    };
  }

  setSealed(sealed) {
    const next = Boolean(sealed);
    if (next === this._lastSealed) return;
    if (next && this.glassState === 'shattered') return; // cannot seal a shattered jar
    this._lastSealed = next;

    if (this.neckCapCollider) {
      this.neckCapCollider.setEnabled(next);
    }

    if (this.worldExternal && this.corkBody && this.RAPIER) {
      const RAPIER = this.RAPIER;
      if (!next) {
        const mouthLocal = { x: -0.18, y: 3.06, z: 0.08 };
        const mouthOff = quatRotateVec(this.state.jarQuat, mouthLocal);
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
    this._grabActive = true;
    this._grabTiltRad = 0;
    const p = worldPoint || this.state.jarPos;
    this._grabTarget = {
      x: clamp(p.x, -3.2, 3.2),
      y: clamp(Math.max(0.18, p.y), 0.18, 2.9),
      z: clamp(p.z, -3.2, 3.2),
    };
    this._grabPrevTarget = { ...this._grabTarget };
    this._grabVel = { x: 0, y: 0, z: 0 };
    const invOff = quatConjugateRotateVec(this.state.jarQuat, {
      x: p.x - this.state.jarPos.x,
      y: p.y - this.state.jarPos.y,
      z: p.z - this.state.jarPos.z,
    });
    this._grabAnchorLocal = {
      x: clamp(invOff.x, -0.85, 0.85),
      y: clamp(invOff.y, 0.25, 2.2),
      z: clamp(invOff.z, -0.85, 0.85),
    };
    if (this.jarBody) this.jarBody.wakeUp();
  }

  moveGrab(worldPoint) {
    if (!this._grabActive || !worldPoint) return;
    const nx = clamp(worldPoint.x, -3.5, 3.5);
    const ny = clamp(worldPoint.y, 0.08, 3.2);
    const nz = clamp(worldPoint.z, -3.5, 3.5);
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
    this._wakeInternal();
    return 0.85;
  }

  shakeJar() {
    if (this.glassState === 'shattered') return;
    this._shakeTimer = 0.95;
    this._shakePhase = 0;
    this.state.shakeMag = 1.45;
    this._pendingStartle = 1.0;
    if (this.jarBody) this.jarBody.wakeUp();
    this._wakeInternal();
  }

  /**
   * Lifts, opens cork if needed, flips the jar upside-down to pour soil & rocks onto table.
   */
  flipAndPourJar() {
    if (this.glassState === 'shattered') return;
    this._flipTimer = this._flipDuration;
    this._flipGraceTimer = 0.55;
    this._shakeTimer = 0;
    this._grabActive = false;
    this._tapStress = 0;
    this._pendingStartle = 1.0;
    if (this.jarBody) this.jarBody.wakeUp();
    this._wakeInternal();
  }

  /**
   * Spawns world-space detached rigid bodies for boulders, driftwood, ferns, and calathea.
   */
  detachContents(items = [], opts = {}) {
    if (this.contentsDetached) return;
    this.contentsDetached = true;
    this.state.contentsDetached = true;

    const fromMouth = Boolean(opts && opts.fromMouth);
    const neckOff = fromMouth ? quatRotateVec(this.state.jarQuat, { x: 0, y: 2.92, z: 0 }) : null;

    for (const item of items) {
      const rad = clamp(item.radius || 0.14, 0.08, 0.25);
      const wq = item.worldQuat || { x: 0, y: 0, z: 0, w: 1 };
      let wp;
      let vx;
      let vy;
      let vz;
      if (fromMouth) {
        wp = {
          x: this.state.jarPos.x + neckOff.x + (this._rand() - 0.5) * 0.24,
          y: Math.max(rad + 0.04, this.state.jarPos.y + neckOff.y + (this._rand() - 0.5) * 0.14),
          z: this.state.jarPos.z + neckOff.z + (this._rand() - 0.5) * 0.24,
        };
        vx = (this._rand() - 0.5) * 1.2;
        vy = -0.6 - this._rand() * 0.8;
        vz = (this._rand() - 0.5) * 1.2;
      } else {
        wp = item.worldPos || { x: this.state.jarPos.x, y: this.state.jarPos.y + 1.0, z: this.state.jarPos.z };
        vx = (wp.x - this.state.jarPos.x) * 2.4 + (this._rand() - 0.5) * 1.4;
        vy = 0.8 + this._rand() * 1.6;
        vz = (wp.z - this.state.jarPos.z) * 2.4 + (this._rand() - 0.5) * 1.4;
      }

      let body = null;
      if (this.worldExternal && this.RAPIER) {
        const RAPIER = this.RAPIER;
        const desc = RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(wp.x, Math.max(rad + 0.02, wp.y), wp.z)
          .setRotation(wq)
          .setLinvel(vx, vy, vz)
          .setAngvel({ x: (this._rand() - 0.5) * 6, y: (this._rand() - 0.5) * 5, z: (this._rand() - 0.5) * 6 })
          .setLinearDamping(0.38)
          .setAngularDamping(0.62);
        body = this.worldExternal.createRigidBody(desc);
        this.worldExternal.createCollider(
          RAPIER.ColliderDesc.ball(rad)
            .setDensity(item.mass || 0.6)
            .setFriction(0.82)
            .setRestitution(0.20)
            .setCollisionGroups(0x00040005),
          body
        );
      }

      this.detachedItems.push({
        id: item.id,
        radius: rad,
        pos: { x: wp.x, y: Math.max(rad, wp.y), z: wp.z },
        vel: { x: vx, y: vy, z: vz },
        quat: { ...wq },
        body,
      });
    }

    if (fromMouth && neckOff) {
      const origin = {
        x: this.state.jarPos.x + neckOff.x,
        y: Math.max(0.18, this.state.jarPos.y + neckOff.y),
        z: this.state.jarPos.z + neckOff.z,
      };
      for (let k = 0; k < 14; k++) {
        this._spawnSpilledClod(
          origin,
          { x: (this._rand() - 0.5) * 1.15, y: -0.5 - this._rand() * 0.9, z: (this._rand() - 0.5) * 1.15 },
          false
        );
      }
      for (let k = 0; k < 8; k++) {
        this._spawnSpilledClod(
          origin,
          { x: (this._rand() - 0.5) * 1.25, y: -0.6 - this._rand() * 0.9, z: (this._rand() - 0.5) * 1.25 },
          true
        );
      }
    }
  }

  _spawnSpilledClod(pos, vel, isLeca = false) {
    const list = isLeca ? this.spilledLeca : this.spilledDirt;
    const maxLen = isLeca ? this.maxSpilledLeca : this.maxSpilledDirt;
    if (list.length >= maxLen) {
      const oldest = list.shift();
      if (oldest && oldest.body && this.worldExternal) {
        this.worldExternal.removeRigidBody(oldest.body);
      }
    }

    const rad = isLeca ? 0.030 + this._rand() * 0.012 : 0.036 + this._rand() * 0.038;
    const px = pos.x + (this._rand() - 0.5) * 0.14;
    const py = Math.max(rad + 0.01, pos.y + (this._rand() - 0.5) * 0.08);
    const pz = pos.z + (this._rand() - 0.5) * 0.14;

    let body = null;
    if (this.worldExternal && this.RAPIER) {
      const RAPIER = this.RAPIER;
      const desc = RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(px, py, pz)
        .setLinvel(vel.x, vel.y, vel.z)
        .setAngvel({ x: (this._rand() - 0.5) * 12, y: (this._rand() - 0.5) * 10, z: (this._rand() - 0.5) * 12 })
        .setLinearDamping(isLeca ? 0.25 : 0.42)
        .setAngularDamping(0.85);
      body = this.worldExternal.createRigidBody(desc);
      this.worldExternal.createCollider(
        RAPIER.ColliderDesc.ball(rad)
          .setDensity(isLeca ? 1.4 : 1.8)
          .setFriction(isLeca ? 0.78 : 0.95)
          .setRestitution(isLeca ? 0.24 : 0.03)
          .setCollisionGroups(0x00040005),
        body
      );
    }

    const item = {
      radius: rad,
      pos: { x: px, y: py, z: pz },
      vel: { ...vel },
      quat: { x: 0, y: 0, z: 0, w: 1 },
      hueShift: this._rand(),
      body,
    };
    list.push(item);
    return item;
  }

  _spawnGlassShard(localPos, outVel) {
    const jp = this.state.jarPos;
    const jq = this.state.jarQuat;
    const wOff = quatRotateVec(jq, localPos);
    const wx = jp.x + wOff.x;
    const wy = Math.max(0.05, jp.y + wOff.y);
    const wz = jp.z + wOff.z;
    const spin = {
      x: (this._rand() - 0.5) * 18,
      y: (this._rand() - 0.5) * 18,
      z: (this._rand() - 0.5) * 18,
    };

    let body = null;
    if (this.worldExternal && this.RAPIER) {
      const RAPIER = this.RAPIER;
      const desc = RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(wx, wy, wz)
        .setRotation(jq)
        .setLinvel(outVel.x, outVel.y, outVel.z)
        .setAngvel(spin)
        .setLinearDamping(0.18)
        .setAngularDamping(0.32);
      body = this.worldExternal.createRigidBody(desc);
      this.worldExternal.createCollider(
        RAPIER.ColliderDesc.cuboid(0.085, 0.095, 0.014)
          .setDensity(1.6)
          .setFriction(0.45)
          .setRestitution(0.34)
          .setCollisionGroups(0x00040005),
        body
      );
    }

    const shard = {
      active: true,
      pos: { x: wx, y: wy, z: wz },
      vel: { ...outVel },
      quat: { ...jq },
      spin,
      body,
    };
    this.glassShards.push(shard);
  }

  /**
   * Catastrophic glass shattering: pops cork if sealed, bursts curved 3D shards,
   * avalanches remaining soil & LECA into a pile, spreads water puddle, and detaches props.
   */
  smashJar() {
    if (this.glassState === 'shattered') return false;
    this.glassState = 'shattered';
    this.glassIntegrity = 0;
    this.state.glassState = 'shattered';
    this.state.glassIntegrity = 0;
    this.state.events.shattered = true;
    this.state.events.shouldDetach = true;
    this._flipTimer = 0;
    this._flipGraceTimer = 0;
    this._shakeTimer = 0;
    this._grabActive = false;
    this._tapStress = 0;

    if (this._lastSealed) {
      this.setSealed(false);
    }

    // Clear old shards if any
    for (const s of this.glassShards) {
      if (s.body && this.worldExternal) this.worldExternal.removeRigidBody(s.body);
    }
    this.glassShards.length = 0;

    // Burst 40 (or 24) glass shards outward from cylinder wall & shoulder
    for (let i = 0; i < this.maxShards; i++) {
      const ang = (i / this.maxShards) * Math.PI * 2 + (this._rand() - 0.5) * 0.25;
      const tier = i % 3;
      const sy = tier === 0 ? 0.45 + this._rand() * 0.65 : tier === 1 ? 1.25 + this._rand() * 0.75 : 2.15 + this._rand() * 0.48;
      const sr = sy > 2.25 ? 0.92 : 1.11;
      const lPos = { x: Math.cos(ang) * sr, y: sy, z: Math.sin(ang) * sr };
      const spd = 1.4 + this._rand() * 2.9;
      this._spawnGlassShard(lPos, {
        x: Math.cos(ang) * spd + (this._rand() - 0.5) * 0.6,
        y: 0.9 + this._rand() * 2.4,
        z: Math.sin(ang) * spd + (this._rand() - 0.5) * 0.6,
      });
    }

    // Avalanche remaining soil and LECA pebbles across the walnut tabletop
    const jp = this.state.jarPos;
    const jq = this.state.jarQuat;
    const dirtBurst = Math.max(40, Math.round((this.isMobile ? 110 : 220) * Math.max(0.25, this.soilFillFrac)));
    const lecaBurst = Math.max(16, Math.round((this.isMobile ? 42 : 85) * Math.max(0.25, this.soilFillFrac)));

    for (let i = 0; i < dirtBurst; i++) {
      const a = this._rand() * Math.PI * 2;
      const r = Math.sqrt(this._rand()) * 0.78;
      const lp = { x: Math.cos(a) * r, y: 0.30 + this._rand() * 0.45, z: Math.sin(a) * r };
      const off = quatRotateVec(jq, lp);
      const spd = 0.25 + this._rand() * 1.15;
      this._spawnSpilledClod(
        { x: jp.x + off.x, y: jp.y + off.y, z: jp.z + off.z },
        { x: Math.cos(a) * spd, y: 0.4 + this._rand() * 1.4, z: Math.sin(a) * spd },
        false
      );
    }
    for (let i = 0; i < lecaBurst; i++) {
      const a = this._rand() * Math.PI * 2;
      const r = Math.sqrt(this._rand()) * 0.95;
      const lp = { x: Math.cos(a) * r, y: 0.12 + this._rand() * 0.22, z: Math.sin(a) * r };
      const off = quatRotateVec(jq, lp);
      const spd = 0.9 + this._rand() * 2.2;
      this._spawnSpilledClod(
        { x: jp.x + off.x, y: jp.y + off.y, z: jp.z + off.z },
        { x: Math.cos(a) * spd, y: 0.5 + this._rand() * 1.3, z: Math.sin(a) * spd },
        true
      );
    }

    this.soilFillFrac = 0.0;
    this.state.soilFillFrac = 0.0;
    this._puddleTarget = 1.0;
    this.puddleCenter = { x: jp.x, z: jp.z };
    this.state.puddleCenter = { ...this.puddleCenter };

    // Disable main jar external colliders once shattered
    if (this.jarBody) {
      this.jarBody.setBodyType(this.RAPIER.RigidBodyType.KinematicPositionBased, false);
      this.jarBody.setTranslation({ x: 0, y: -20, z: 0 }, false);
    }
    return true;
  }

  /**
   * Rebuilds the intact jar cleanly at origin, clearing all spilled debris, shards & puddles.
   */
  rebuildJar() {
    const clearList = (arr) => {
      for (const item of arr) {
        if (item.body && this.worldExternal) this.worldExternal.removeRigidBody(item.body);
      }
      arr.length = 0;
    };
    clearList(this.spilledDirt);
    clearList(this.spilledLeca);
    clearList(this.glassShards);
    clearList(this.detachedItems);

    this.glassState = 'intact';
    this.glassIntegrity = 1.0;
    this.soilFillFrac = 1.0;
    this.puddleFrac = 0.0;
    this._puddleTarget = 0.0;
    this.crackAngle = 0;
    this.contentsDetached = false;

    this.state.glassState = 'intact';
    this.state.glassIntegrity = 1.0;
    this.state.soilFillFrac = 1.0;
    this.state.puddleFrac = 0.0;
    this.state.contentsDetached = false;

    if (this.jarBody && this.RAPIER) {
      this.jarBody.setBodyType(this.RAPIER.RigidBodyType.Dynamic, true);
    }
    this._lastSealed = true;
    if (this.neckCapCollider) this.neckCapCollider.setEnabled(true);
    if (this.corkBody && this.RAPIER) {
      this.corkBody.setBodyType(this.RAPIER.RigidBodyType.KinematicPositionBased, false);
      if (this.corkCollider) this.corkCollider.setCollisionGroups(0x00020000);
    }
    this.resetJarPose();
    this.state.corkPose = {
      pos: { x: 0, y: 2.86, z: 0 },
      quat: { x: 0, y: 0, z: 0, w: 1 },
    };
  }

  dropObject(kind = 'random') {
    const chosenKind =
      kind === 'random' ? PEBBLE_KINDS[Math.floor(this._rand() * PEBBLE_KINDS.length)] : kind;
    const ang = this._rand() * Math.PI * 2;
    const rad = 0.05 + this._rand() * 0.24;
    const radius = 0.024 + this._rand() * 0.016;
    const startX = Math.cos(ang) * rad;
    const startZ = Math.sin(ang) * rad;
    const startY = 2.66 + this._rand() * 0.12;

    if (this.pebbles.length >= this.maxPebbles) {
      const recycled = this.pebbles.shift();
      if (recycled && recycled.body && this.worldInternal) {
        this.worldInternal.removeRigidBody(recycled.body);
      }
    }

    const p = {
      id: this._nextPebbleId++,
      kind: chosenKind,
      radius,
      pos: { x: startX, y: startY, z: startZ },
      vel: {
        x: (this._rand() - 0.5) * 0.35,
        y: -1.35 - this._rand() * 0.5,
        z: (this._rand() - 0.5) * 0.35,
      },
      quat: { x: 0, y: 0, z: 0, w: 1 },
      hueShift: this._rand(),
      body: null,
    };
    this.pebbles.push(p);
    this._attachRapierPebble(p);
    this._wakeInternal();
    return p;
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

  _wakeInternal() {
    for (const p of this.pebbles) {
      if (p.body) p.body.wakeUp();
    }
  }

  _applyExternalForces(dt) {
    if (this._flipTimer > 0 && this.glassState !== 'shattered') {
      this._flipTimer = Math.max(0, this._flipTimer - dt);
      this._flipGraceTimer = 0.55;
      const elapsed = this._flipDuration - this._flipTimer;
      // Lift jar high first before pitching ~132 deg so mouth (y + 2.86*cos) stays >= +0.55 above table
      let targetTiltZ;
      let targetY;
      let targetX;
      if (elapsed < 0.45) {
        const liftT = elapsed / 0.45;
        targetTiltZ = 0.08 * liftT;
        targetY = 0.15 + (2.48 - 0.15) * liftT;
        targetX = -0.30 * liftT;
      } else if (elapsed < 2.00) {
        targetTiltZ = Math.PI * 0.73 + Math.sin(elapsed * 18.0) * 0.10;
        targetY = 2.48 + Math.sin(elapsed * 14.0) * 0.08;
        targetX = -0.35 + Math.sin(elapsed * 11.0) * 0.22;
      } else {
        const retT = clamp(this._flipTimer / 0.60, 0, 1);
        targetTiltZ = Math.PI * 0.73 * retT;
        targetY = Math.max(0.05, 0.05 + (2.48 - 0.05) * Math.pow(retT, 1.3));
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
        if (elapsed >= 2.00 && cur.y < 0.35 && vel.y < -0.6) {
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
      this.state.shakeMag = Math.max(this.state.shakeMag, 0.9);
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

  _checkPourAndDamage(dt, jarVel, prevVel) {
    if (this._impactCooldown > 0) this._impactCooldown = Math.max(0, this._impactCooldown - dt);
    if (this._pourCooldown > 0) this._pourCooldown = Math.max(0, this._pourCooldown - dt);
    if (this._flipGraceTimer > 0) this._flipGraceTimer = Math.max(0, this._flipGraceTimer - dt);
    if (this._tapStress > 0) this._tapStress = Math.max(0, this._tapStress - dt * 0.55);

    // 1. Detect slam impact deceleration near walnut tabletop (suppressed during automated Flip & Pour)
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
        return;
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

    // 2. Pour soil clods, LECA pebbles, and uproot contents when inverted with open mouth
    const openOrBroken = !this._lastSealed || this.glassState === 'shattered';
    if (this.glassState !== 'shattered' && openOrBroken && this.state.jarTiltDeg > 46 && this.soilFillFrac > 0.03) {
      if (this._pourCooldown <= 0) {
        this._pourCooldown = 0.045;
        const pourRate = Math.min(1, (this.state.jarTiltDeg - 44) / 70);
        const neckOff = quatRotateVec(this.state.jarQuat, { x: 0, y: 2.92, z: 0 });
        const origin = {
          x: this.state.jarPos.x + neckOff.x,
          y: Math.max(0.18, this.state.jarPos.y + neckOff.y),
          z: this.state.jarPos.z + neckOff.z,
        };
        const count = pourRate > 0.5 ? 7 : 4;
        for (let i = 0; i < count; i++) {
          this._spawnSpilledClod(
            origin,
            {
              x: (this._rand() - 0.5) * 0.95,
              y: -0.6 - this._rand() * 0.9,
              z: (this._rand() - 0.5) * 0.95,
            },
            false
          );
        }
        if (this.soilFillFrac < 0.78) {
          for (let l = 0; l < 2; l++) {
            this._spawnSpilledClod(
              origin,
              { x: (this._rand() - 0.5) * 1.15, y: -0.75, z: (this._rand() - 0.5) * 1.15 },
              true
            );
          }
        }
        this.soilFillFrac = Math.max(0.02, this.soilFillFrac - 0.036 * pourRate);
        this.state.soilFillFrac = this.soilFillFrac;
        this.state.events.spilling = true;
        if (!this.contentsDetached && this.state.jarTiltDeg > 64) {
          this.state.events.shouldDetach = true;
        }
      }
    }
  }

  _syncWorldDebrisFallback(dt) {
    for (const d of this.spilledDirt) {
      d.vel.y += GRAVITY_Y * dt;
      d.pos.x += d.vel.x * dt;
      d.pos.y += d.vel.y * dt;
      d.pos.z += d.vel.z * dt;
      if (d.pos.y < d.radius) {
        d.pos.y = d.radius;
        d.vel.y = d.vel.y < -0.5 ? -d.vel.y * 0.08 : 0;
        d.vel.x *= 0.72;
        d.vel.z *= 0.72;
      }
    }
    for (const l of this.spilledLeca) {
      l.vel.y += GRAVITY_Y * dt;
      l.pos.x += l.vel.x * dt;
      l.pos.y += l.vel.y * dt;
      l.pos.z += l.vel.z * dt;
      if (l.pos.y < l.radius) {
        l.pos.y = l.radius;
        l.vel.y = l.vel.y < -0.5 ? -l.vel.y * 0.24 : 0;
        l.vel.x *= 0.80;
        l.vel.z *= 0.80;
      }
    }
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
    for (const item of this.detachedItems) {
      item.vel.y += GRAVITY_Y * dt;
      item.pos.x += item.vel.x * dt;
      item.pos.y += item.vel.y * dt;
      item.pos.z += item.vel.z * dt;
      if (item.pos.y < item.radius) {
        item.pos.y = item.radius;
        item.vel.y = item.vel.y < -0.5 ? -item.vel.y * 0.18 : 0;
        item.vel.x *= 0.76;
        item.vel.z *= 0.76;
      }
    }
  }

  step(dtReal, sealed = true) {
    const dt = clamp(dtReal || 0.016, 0.001, 0.045);
    this.state.events = { cracked: false, shattered: false, spilling: false, shouldDetach: false };

    if (this.glassState !== 'shattered' && Boolean(sealed) !== this._lastSealed) {
      this.setSealed(sealed);
    }

    const fixedStep = 1 / 60;
    this._accum = Math.min(0.05, this._accum + dt);
    let jarVel = { ...this._prevJarVel };

    if (this.worldExternal && this.worldInternal && this.jarBody) {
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

          this._checkPourAndDamage(fixedStep, curV, prevV);

          const q = this.jarBody.rotation();
          const netWorldG = {
            x: clamp(-rawAx, -22, 22),
            y: GRAVITY_Y + clamp(-rawAy, -18, 18),
            z: clamp(-rawAz, -22, 22),
          };
          const gLocal = quatConjugateRotateVec(q, netWorldG);
          this.worldInternal.gravity = { x: gLocal.x, y: gLocal.y, z: gLocal.z };
          this.state.localAccel = { x: gLocal.x, y: gLocal.y - GRAVITY_Y, z: gLocal.z };

          if (Math.hypot(gLocal.x, gLocal.z) > 0.75) {
            this._wakeInternal();
          }
          this.worldInternal.step();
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
      for (const p of this.pebbles) {
        if (!p.body) continue;
        const pp = p.body.translation();
        const pq = p.body.rotation();
        if (Number.isFinite(pp.x) && Number.isFinite(pp.y) && Number.isFinite(pp.z)) {
          p.pos = { x: pp.x, y: pp.y, z: pp.z };
          p.quat = { x: pq.x, y: pq.y, z: pq.z, w: pq.w };
        }
      }
      const syncExtList = (list) => {
        for (const item of list) {
          if (!item.body) continue;
          const pp = item.body.translation();
          const pq = item.body.rotation();
          if (Number.isFinite(pp.x) && Number.isFinite(pp.y) && Number.isFinite(pp.z)) {
            item.pos = { x: pp.x, y: Math.max(item.radius || 0.02, pp.y), z: pp.z };
            item.quat = { x: pq.x, y: pq.y, z: pq.z, w: pq.w };
          }
        }
      };
      syncExtList(this.spilledDirt);
      syncExtList(this.spilledLeca);
      syncExtList(this.glassShards);
      syncExtList(this.detachedItems);
    } else {
      const prevV = { ...this._fbJarVel };
      this._stepFallback(dt);
      jarVel = this._fbJarVel;
      this._checkPourAndDamage(dt, jarVel, prevV);
      this._syncWorldDebrisFallback(dt);
    }

    const upVec = quatRotateVec(this.state.jarQuat, { x: 0, y: 1, z: 0 });
    this.state.jarTiltDeg = (Math.acos(clamp(upVec.y, -1, 1)) * 180) / Math.PI;

    // Puddle expansion after shattering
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
        jv.y += GRAVITY_Y * dt;
        jv.x *= Math.exp(-dt * 2.8);
        jv.z *= Math.exp(-dt * 2.8);
      }
      jp.x = clamp(jp.x + jv.x * dt, -3.5, 3.5);
      jp.y += jv.y * dt;
      jp.z = clamp(jp.z + jv.z * dt, -3.5, 3.5);
      if (jp.y <= 0) {
        jp.y = 0;
        jv.y = Math.max(0, -jv.y * 0.18);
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

    for (const p of this.pebbles) {
      p.vel.x = (p.vel.x + gLocal.x * dt) * 0.96;
      p.vel.y += gLocal.y * dt;
      p.vel.z = (p.vel.z + gLocal.z * dt) * 0.96;
      p.pos.x += p.vel.x * dt;
      p.pos.y += p.vel.y * dt;
      p.pos.z += p.vel.z * dt;

      const maxR = p.pos.y > 2.25 ? 0.68 - p.radius : 1.05 - p.radius;
      const rr = Math.hypot(p.pos.x, p.pos.z);
      if (rr > maxR && rr > 1e-5) {
        const nxW = p.pos.x / rr;
        const nzW = p.pos.z / rr;
        p.pos.x = nxW * maxR;
        p.pos.z = nzW * maxR;
        const vn = p.vel.x * nxW + p.vel.z * nzW;
        if (vn > 0) {
          p.vel.x -= 1.35 * vn * nxW;
          p.vel.z -= 1.35 * vn * nzW;
        }
      }
      const floorY = this.terrainHeightFn(p.pos.x, p.pos.z) + p.radius;
      if (p.pos.y < floorY) {
        p.pos.y = floorY;
        p.vel.y = p.vel.y < -0.5 ? -p.vel.y * 0.25 : 0;
        p.vel.x *= 0.72;
        p.vel.z *= 0.72;
      }
    }
  }
}
