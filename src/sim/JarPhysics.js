/**
 * Dual-world 3D rigid-body physics engine for Sylva in Vitro powered by
 * Rapier3D WebAssembly (@dimforge/rapier3d-compat), with an analytical fallback
 * for headless verification or offline environments.
 *
 * - worldExternal: Simulates the heavy bottom-weighted glass jar resting on the
 *   walnut tabletop and the removable cork stopper popping out onto the table.
 * - worldInternal: Non-inertial jar-local frame transforming world gravity and
 *   jar acceleration (g_local = q^-1 * (g - a_jar)) so loose pebbles, acorns,
 *   and bark chips collide cleanly against the terrain trimesh, boulders,
 *   bogwood log, and curved glass walls without ever tunneling when shaken.
 */

const GRAVITY_Y = -9.81;
const PEBBLE_KINDS = ['pebble', 'acorn', 'bark'];
const INITIAL_PEBBLE_COUNT = 18;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function quatConjugateRotateVec(q, v) {
  // Rotate vector v by q^-1 (unit quaternion { x, y, z, w })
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
  const edgeFade = Math.max(0, 1 - Math.pow(Math.min(1, r / 1.06), 3.2));
  const hill =
    0.105 * Math.exp(-((x + 0.34) * (x + 0.34) + (z + 0.32) * (z + 0.32)) / 0.28) +
    0.062 * Math.exp(-((x - 0.38) * (x - 0.38) + (z + 0.15) * (z + 0.15)) / 0.22) -
    0.045 * Math.exp(-((x - 0.18) * (x - 0.18) + (z - 0.38) * (z - 0.38)) / 0.18);
  const micro =
    0.018 * Math.sin(x * 5.2 + 0.4) * Math.cos(z * 4.8 - 0.3) +
    0.011 * Math.sin((x + z) * 9.1);
  return 0.85 + (hill + micro) * edgeFade;
}

export class JarPhysics {
  constructor(opts = {}) {
    this.terrainGeo = opts.terrainGeo || null;
    this.terrainHeightFn = opts.terrainHeightFn || defaultTerrainHeight;
    this.boulderColliders = opts.boulderColliders || [];
    this.woodColliders = opts.woodColliders || [];
    this.isMobile = Boolean(opts.isMobile);
    this.maxPebbles = this.isMobile ? 40 : 64;

    this.RAPIER = null;
    this.backend = 'analytical-fallback';
    this.version = null;

    this.worldExternal = null;
    this.worldInternal = null;
    this.jarBody = null;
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
    this._grabAnchorLocal = { x: 0, y: 1.2, z: 0 };

    this._shakeTimer = 0;
    this._shakePhase = 0;
    this._pendingStartle = 0;
    this._rngState = 48271;

    this._prevJarVel = { x: 0, y: 0, z: 0 };
    this._fbJarVel = { x: 0, y: 0, z: 0 };
    this._fbJarAng = { x: 0, y: 0, z: 0 };
    this._fbCorkVel = { x: 0, y: 0, z: 0 };

    this.pebbles = [];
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
    // 1. External World: heavy bottom-weighted glass jar + walnut table + cork stopper
    const wExt = new RAPIER.World({ x: 0, y: GRAVITY_Y, z: 0 });
    this.worldExternal = wExt;

    // Walnut tabletop top surface lies at y = 0.0
    const tableBody = wExt.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.15, 0));
    wExt.createCollider(
      RAPIER.ColliderDesc.cylinder(0.15, 8.5).setFriction(0.68).setRestitution(0.22),
      tableBody
    );

    // Bottom-heavy jar rigid body (COM near y ~ 0.65 over r = 1.11 base -> self-rights up to ~58 deg!)
    const jarDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(this.state.jarPos.x, this.state.jarPos.y, this.state.jarPos.z)
      .setLinearDamping(1.15)
      .setAngularDamping(2.6)
      .setCanSleep(false);
    const jarBody = wExt.createRigidBody(jarDesc);
    this.jarBody = jarBody;

    // Heavy LECA/soil base cylinder (y = 0..0.84)
    wExt.createCollider(
      RAPIER.ColliderDesc.cylinder(0.42, 1.10).setTranslation(0, 0.42, 0).setDensity(2.6).setFriction(0.70).setRestitution(0.16),
      jarBody
    );
    // Lighter borosilicate glass body (y = 0.84..2.58)
    wExt.createCollider(
      RAPIER.ColliderDesc.cylinder(0.87, 1.09).setTranslation(0, 1.71, 0).setDensity(0.28).setFriction(0.32).setRestitution(0.22),
      jarBody
    );
    // Neck collar (y = 2.58..2.86)
    wExt.createCollider(
      RAPIER.ColliderDesc.cylinder(0.14, 0.70).setTranslation(0, 2.72, 0).setDensity(0.24).setFriction(0.40).setRestitution(0.24),
      jarBody
    );

    // Cork stopper body: create as Dynamic so Rapier computes mass & inertia tensor, then switch to Kinematic while sealed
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

    // Exact sculpted terrain trimesh collider + solid clay safety disc beneath it
    if (this.terrainGeo && this.terrainGeo.attributes?.position && this.terrainGeo.index) {
      const verts = new Float32Array(this.terrainGeo.attributes.position.array);
      const idxs = new Uint32Array(this.terrainGeo.index.array);
      wInt.createCollider(
        RAPIER.ColliderDesc.trimesh(verts, idxs).setFriction(0.78).setRestitution(0.20),
        intFloorBody
      );
    }
    wInt.createCollider(
      RAPIER.ColliderDesc.cylinder(0.41, 1.07).setTranslation(0, 0.41, 0).setFriction(0.8).setRestitution(0.15),
      intFloorBody
    );

    // 24-segment cylindrical glass wall + curved shoulder panels enclosing interior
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
      // Angled shoulder baffle preventing objects escaping along curved neck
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
    // Toggleable neck cap (blocks interior exit when sealed, opens when vented)
    this.neckCapCollider = wInt.createCollider(
      RAPIER.ColliderDesc.cylinder(0.05, 0.72).setTranslation(0, 2.86, 0).setRestitution(0.35),
      intFloorBody
    );
    this.neckCapCollider.setEnabled(this._lastSealed);

    // Granite boulders & bogwood colliders inside jar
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

    // Create Rapier rigid bodies for pre-seeded pebbles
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
      bodyCount:
        this.worldExternal && this.worldInternal
          ? this.worldExternal.bodies.len() + this.worldInternal.bodies.len()
          : this.pebbles.length + 2,
      jarTiltDeg: Number(this.state.jarTiltDeg.toFixed(1)),
      jarPos: { ...this.state.jarPos },
    };
  }

  setSealed(sealed) {
    const next = Boolean(sealed);
    if (next === this._lastSealed) return;
    this._lastSealed = next;

    if (this.neckCapCollider) {
      this.neckCapCollider.setEnabled(next);
    }

    if (this.worldExternal && this.corkBody && this.RAPIER) {
      const RAPIER = this.RAPIER;
      if (!next) {
        // Pop cork cleanly clear of the neck lip toward front-left of walnut tabletop
        const mouthLocal = { x: -0.18, y: 3.06, z: 0.08 };
        const mouthOff = quatRotateVec(this.state.jarQuat, mouthLocal);
        this.corkBody.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
        if (this.corkCollider) this.corkCollider.setCollisionGroups(0xffffffff);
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
        // Smoothly glide cork back into jar mouth before locking kinematic
        const t = this.corkBody.translation();
        this._corkReturnStart = { x: t.x, y: t.y, z: t.z };
        this._corkReturnT = 0;
        this._corkReturning = true;
        this.corkBody.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
        if (this.corkCollider) this.corkCollider.setCollisionGroups(0x00020000);
      }
    } else {
      // Analytical fallback cork state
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
    this._grabActive = true;
    const p = worldPoint || this.state.jarPos;
    this._grabTarget = {
      x: clamp(p.x, -3.2, 3.2),
      y: clamp(Math.max(0.18, p.y), 0.18, 2.8),
      z: clamp(p.z, -3.2, 3.2),
    };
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
    this._grabTarget.x = clamp(worldPoint.x, -3.4, 3.4);
    this._grabTarget.y = clamp(worldPoint.y, 0.08, 3.0);
    this._grabTarget.z = clamp(worldPoint.z, -3.4, 3.4);
  }

  endGrab() {
    this._grabActive = false;
  }

  tapJar(worldPoint, worldNormal) {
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
    this._wakeInternal();
    return 0.85;
  }

  shakeJar() {
    this._shakeTimer = 0.95;
    this._shakePhase = 0;
    this.state.shakeMag = 1.45;
    this._pendingStartle = 1.0;
    if (this.jarBody) this.jarBody.wakeUp();
    this._wakeInternal();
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
    this._shakeTimer = 0;
    this.state.jarPos = { x: 0, y: 0, z: 0 };
    this.state.jarQuat = { x: 0, y: 0, z: 0, w: 1 };
    this.state.localAccel = { x: 0, y: 0, z: 0 };
    this.state.shakeMag = 0;
    this.state.sloshX = 0;
    this.state.sloshZ = 0;
    this.state.sloshVelX = 0;
    this.state.sloshVelZ = 0;
    this._prevJarVel = { x: 0, y: 0, z: 0 };
    this._fbJarVel = { x: 0, y: 0, z: 0 };
    this._fbJarAng = { x: 0, y: 0, z: 0 };

    if (this.jarBody) {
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
    if (this._shakeTimer > 0) {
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
        this.jarBody.applyTorqueImpulse(
          { x: sz * 18 * m * dt, y: 0, z: -sx * 18 * m * dt },
          true
        );
      } else {
        this._fbJarVel.x += (sx * 16 - this._fbJarVel.x * 6) * dt;
        this._fbJarVel.z += (sz * 16 - this._fbJarVel.z * 6) * dt;
        this._fbJarVel.y += (sy * 12 - this._fbJarVel.y * 5) * dt;
        this._fbJarAng.z -= sx * 14 * dt;
        this._fbJarAng.x += sz * 14 * dt;
      }
      this.state.shakeMag = Math.max(this.state.shakeMag, 1.15 * env);
    }

    if (this._grabActive) {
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
      } else {
        this._fbJarVel.x += clamp((tgt.x - this.state.jarPos.x) * 16 - this._fbJarVel.x * 5, -14, 14) * dt;
        this._fbJarVel.y += clamp((Math.max(0, tgt.y - 1.2) - this.state.jarPos.y) * 16 - this._fbJarVel.y * 5, -12, 16) * dt;
        this._fbJarVel.z += clamp((tgt.z - this.state.jarPos.z) * 16 - this._fbJarVel.z * 5, -14, 14) * dt;
      }
    }
  }

  step(dtReal, sealed = true) {
    const dt = clamp(dtReal || 0.016, 0.001, 0.045);
    if (Boolean(sealed) !== this._lastSealed) {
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

        // Enforce soft radial boundary on tabletop so jar stays in scene
        const jp = this.jarBody.translation();
        const dist = Math.hypot(jp.x, jp.z);
        if (dist > 3.6) {
          const s = 3.6 / dist;
          this.jarBody.setTranslation({ x: jp.x * s, y: jp.y, z: jp.z * s }, true);
          const v = this.jarBody.linvel();
          this.jarBody.setLinvel({ x: v.x * 0.3, y: v.y, z: v.z * 0.3 }, true);
        }

        // Keep cork glued to jar mouth while sealed (or smoothly flying home)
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

        // Transform inertial acceleration & gravity into jar-local frame for internal bodies
        const curV = this.jarBody.linvel();
        const rawAx = (curV.x - this._prevJarVel.x) / fixedStep;
        const rawAy = (curV.y - this._prevJarVel.y) / fixedStep;
        const rawAz = (curV.z - this._prevJarVel.z) / fixedStep;
        this._prevJarVel = { x: curV.x, y: curV.y, z: curV.z };
        jarVel = curV;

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

      // Sync external poses with NaN guards
      const jp = this.jarBody.translation();
      const jq = this.jarBody.rotation();
      if (Number.isFinite(jp.x) && Number.isFinite(jp.y) && Number.isFinite(jp.z)) {
        this.state.jarPos = { x: jp.x, y: Math.max(-0.02, jp.y), z: jp.z };
      }
      if (Number.isFinite(jq.x) && Number.isFinite(jq.w)) {
        this.state.jarQuat = { x: jq.x, y: jq.y, z: jq.z, w: jq.w };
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
    } else {
      this._stepFallback(dt);
      jarVel = this._fbJarVel;
    }

    // Compute jar tilt angle from local +Y up vector dot world +Y
    const upVec = quatRotateVec(this.state.jarQuat, { x: 0, y: 1, z: 0 });
    this.state.jarTiltDeg = (Math.acos(clamp(upVec.y, -1, 1)) * 180) / Math.PI;

    // Damped 2D surface-wave slosh oscillator for perched water table
    const targetSloshX = clamp(this.state.localAccel.x * 0.045, -0.22, 0.22);
    const targetSloshZ = clamp(this.state.localAccel.z * 0.045, -0.22, 0.22);
    this.state.sloshVelX += ((targetSloshX - this.state.sloshX) * 32 - this.state.sloshVelX * 2.8) * dt;
    this.state.sloshVelZ += ((targetSloshZ - this.state.sloshZ) * 32 - this.state.sloshVelZ * 2.8) * dt;
    this.state.sloshX = clamp(this.state.sloshX + this.state.sloshVelX * dt, -0.24, 0.24);
    this.state.sloshZ = clamp(this.state.sloshZ + this.state.sloshVelZ * dt, -0.24, 0.24);

    // Decay physical disturbance metric & emit one-frame startle impulse
    const speedMag = Math.hypot(jarVel.x, jarVel.y, jarVel.z);
    this.state.shakeMag = Math.max(0, Math.min(1.5, this.state.shakeMag * Math.exp(-dt * 2.4) + speedMag * 0.02));
    this.state.pendingStartle = this._pendingStartle;
    this._pendingStartle = 0;

    return this.state;
  }

  _stepFallback(dt) {
    this._applyExternalForces(dt);

    // Self-righting flat-base spring + damped motion in fallback mode
    const jp = this.state.jarPos;
    const jv = this._fbJarVel;
    if (!this._grabActive) {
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

    const q = this.state.jarQuat;
    const rx = q.x * 2;
    const rz = q.z * 2;
    this._fbJarAng.x += (-rx * 24 - this._fbJarAng.x * 4.5) * dt;
    this._fbJarAng.z += (-rz * 24 - this._fbJarAng.z * 4.5) * dt;
    const hx = this._fbJarAng.x * dt * 0.5;
    const hz = this._fbJarAng.z * dt * 0.5;
    const nx = q.x + q.w * hx - q.z * 0 + q.y * hz;
    const ny = q.y + q.z * hx - q.x * hz;
    const nz = q.z + q.w * hz - q.y * hx;
    const nw = q.w - q.x * hx - q.z * hz;
    const qLen = Math.hypot(nx, ny, nz, nw) || 1;
    this.state.jarQuat = { x: nx / qLen, y: ny / qLen, z: nz / qLen, w: nw / qLen };

    const rawAx = (jv.x - this._prevJarVel.x) / dt;
    const rawAz = (jv.z - this._prevJarVel.z) / dt;
    this._prevJarVel = { ...jv };
    const gLocal = quatConjugateRotateVec(this.state.jarQuat, {
      x: clamp(-rawAx, -22, 22),
      y: GRAVITY_Y,
      z: clamp(-rawAz, -22, 22),
    });
    this.state.localAccel = { x: gLocal.x, y: gLocal.y - GRAVITY_Y, z: gLocal.z };

    // Cork motion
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

    // Internal pebbles gravity + terrain + cylindrical wall containment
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
