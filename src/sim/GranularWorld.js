// Pure-JS, zero-allocation typed-array cohesive granular XPBD + live prop physics solver
// Simulates LECA, charcoal, wet humus clumps, pebbles, water beads, moss chunks,
// rocks, driftwood, and rooted plants in unified world space (no static mesh swaps).

export const GRAIN_LECA = 0;
export const GRAIN_CHARCOAL = 1;
export const GRAIN_HUMUS = 2;
export const GRAIN_PEBBLE = 3;

const GRAVITY_Y = -9.81;
const HASH_SIZE = 16384; // power of 2
const CELL_SIZE = 0.145;

// Matches jarAndCondensation.js outer SHOULDER_PROFILE minus ~0.045 glass wall thickness
const INNER_SHOULDER = [
  [2.20, 1.072],
  [2.34, 1.057],
  [2.46, 0.985],
  [2.58, 0.815],
  [2.67, 0.665],
  [2.74, 0.635],
];

const OUTER_SHOULDER = [
  [2.20, 1.120],
  [2.34, 1.105],
  [2.46, 1.030],
  [2.58, 0.860],
  [2.67, 0.710],
  [2.74, 0.680],
];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function jarInnerRadiusAtY(y) {
  if (y < 0.12) {
    const t = Math.max(0, (y - 0.02) / 0.10);
    return 1.015 + t * 0.057;
  }
  if (y <= 2.20) return 1.072;
  for (let i = 1; i < INNER_SHOULDER.length; i++) {
    const [y0, r0] = INNER_SHOULDER[i - 1];
    const [y1, r1] = INNER_SHOULDER[i];
    if (y <= y1) {
      const t = (y - y0) / Math.max(1e-5, y1 - y0);
      return r0 + t * (r1 - r0);
    }
  }
  return 0.635;
}

export function jarInnerSlopeAtY(y) {
  if (y < 0.12) return 0.57;
  if (y <= 2.20 || y >= 2.74) return 0.0;
  for (let i = 1; i < INNER_SHOULDER.length; i++) {
    const [y0, r0] = INNER_SHOULDER[i - 1];
    const [y1, r1] = INNER_SHOULDER[i];
    if (y <= y1) {
      return (r1 - r0) / Math.max(1e-5, y1 - y0);
    }
  }
  return 0.0;
}

export function jarOuterRadiusAtY(y) {
  if (y < 0.12) {
    const t = Math.max(0, (y - 0.02) / 0.10);
    return 1.06 + t * 0.06;
  }
  if (y <= 2.20) return 1.12;
  for (let i = 1; i < OUTER_SHOULDER.length; i++) {
    const [y0, r0] = OUTER_SHOULDER[i - 1];
    const [y1, r1] = OUTER_SHOULDER[i];
    if (y <= y1) {
      const t = (y - y0) / Math.max(1e-5, y1 - y0);
      return r0 + t * (r1 - r0);
    }
  }
  return 0.68;
}

export function defaultTerrainHeight(x, z) {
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
  return 0.74 + rimWave * (0.4 + 0.6 * (r / 1.065)) + (terrace + micro) * edgeFade;
}

function quatRotateVec(q, v) {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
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

function integrateQuat(q, angVel, dt) {
  const hx = angVel.x * dt * 0.5;
  const hy = angVel.y * dt * 0.5;
  const hz = angVel.z * dt * 0.5;
  const nx = q.x + q.w * hx - q.z * hy + q.y * hz;
  const ny = q.y + q.z * hx + q.w * hy - q.x * hz;
  const nz = q.z - q.y * hx + q.x * hy + q.w * hz;
  const nw = q.w - q.x * hx - q.y * hy - q.z * hz;
  const len = Math.hypot(nx, ny, nz, nw) || 1;
  q.x = nx / len;
  q.y = ny / len;
  q.z = nz / len;
  q.w = nw / len;
}

export class GranularWorld {
  constructor(opts = {}) {
    this.isMobile = Boolean(opts.isMobile);
    this.baseCount = this.isMobile ? 1600 : 3800;
    this.maxDropSlots = 64;
    this.maxGrains = this.baseCount + this.maxDropSlots;
    this.sizeScale = this.isMobile ? 1.28 : 1.0;

    // Typed-array grain buffers
    this.px = new Float32Array(this.maxGrains);
    this.py = new Float32Array(this.maxGrains);
    this.pz = new Float32Array(this.maxGrains);
    this.prevX = new Float32Array(this.maxGrains);
    this.prevY = new Float32Array(this.maxGrains);
    this.prevZ = new Float32Array(this.maxGrains);
    this.vx = new Float32Array(this.maxGrains);
    this.vy = new Float32Array(this.maxGrains);
    this.vz = new Float32Array(this.maxGrains);
    this.rad = new Float32Array(this.maxGrains);
    this.invMass = new Float32Array(this.maxGrains);
    this.hue = new Float32Array(this.maxGrains);
    this.rotX = new Float32Array(this.maxGrains);
    this.rotY = new Float32Array(this.maxGrains);
    this.rotZ = new Float32Array(this.maxGrains);
    this.subKind = new Uint8Array(this.maxGrains); // e.g., bark/perlite/rock/acorn
    this.kind = new Uint8Array(this.maxGrains);
    this.insideJar = new Uint8Array(this.maxGrains);
    this.active = new Uint8Array(this.maxGrains);
    this.sleeping = new Uint8Array(this.maxGrains);
    this.sleepTimer = new Float32Array(this.maxGrains);
    this.moisture = new Float32Array(this.maxGrains);

    // Spatial hash acceleration buffers
    this._head = new Int32Array(HASH_SIZE);
    this._next = new Int32Array(this.maxGrains);

    // Real falling water droplets + wet wood stains
    this.maxWater = this.isMobile ? 40 : 80;
    this.waterDrops = [];
    this.wetSpots = [];
    this.maxWetSpots = 28;
    this._waterEmitAccum = 0;

    // Live dynamic props (rocks, driftwood, ferns, calathea, moss sod-chunks)
    this.props = [];
    this._propMap = new Map();

    // Scratch stats
    this.stats = {
      activeCount: this.baseCount,
      insideCount: this.baseCount,
      outsideCount: 0,
      soilFillFrac: 1.0,
      spilledDirtCount: 0,
      spilledLecaCount: 0,
      waterCount: 0,
      centerOfMassLocalX: 0,
      centerOfMassLocalZ: 0,
    };

    this._rngState = 93177;
    this._dropCursor = 0;
    this._pokeWakeTimer = 0;
    this._prevJarPos = { x: 0, y: 0, z: 0 };
    this._prevJarQuat = { x: 0, y: 0, z: 0, w: 1 };

    this._seedGrains(true);
  }

  _rand() {
    this._rngState = (this._rngState * 1664525 + 1013904223) >>> 0;
    return this._rngState / 4294967296;
  }

  _cellHash(ix, iy, iz) {
    const h = (Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663) ^ Math.imul(iz, 83492791)) & (HASH_SIZE - 1);
    return h;
  }

  _buildHash() {
    this._head.fill(-1);
    const cellInv = 1 / CELL_SIZE;
    for (let i = 0; i < this.maxGrains; i++) {
      if (!this.active[i]) continue;
      const ix = Math.floor(this.px[i] * cellInv);
      const iy = Math.floor(this.py[i] * cellInv);
      const iz = Math.floor(this.pz[i] * cellInv);
      const h = this._cellHash(ix, iy, iz);
      this._next[i] = this._head[h];
      this._head[h] = i;
    }
  }

  _seedGrains(runSettle = true) {
    this._rngState = 93177;
    this.waterDrops.length = 0;
    this.wetSpots.length = 0;
    this._dropCursor = 0;

    const N = this.baseCount;
    const sc = this.sizeScale;
    const nLeca = Math.round(N * 0.29);
    const nChar = Math.round(N * 0.16);
    const nHumus = Math.round(N * 0.52);
    const nPeb = N - nLeca - nChar - nHumus;

    this.sleeping.fill(0);
    this.sleepTimer.fill(0);
    for (let i = 0; i < this.maxGrains; i++) {
      this.active[i] = 0;
      this.vx[i] = 0;
      this.vy[i] = 0;
      this.vz[i] = 0;
      this.insideJar[i] = 1;
    }

    // Golden-angle Vogel spiral within concentric horizontal bands minimizes initial overlap spikes
    const goldenAngle = 2.399963229728653;
    let idx = 0;
    const placeBand = (count, kindId, rMin, rMax, yLoFn, yHiFn, mass, layersOverride, subKindFn) => {
      const layers = Math.max(1, layersOverride);
      const perLayer = Math.ceil(count / layers);

      for (let m = 0; m < count; m++) {
        const i = idx++;
        const layerIdx = Math.floor(m / perLayer);
        const inLayerIdx = m % perLayer;
        const layerT = layers > 1 ? layerIdx / (layers - 1) : 0.5;
        const r = (rMin + this._rand() * (rMax - rMin)) * sc;
        const rrRaw = Math.sqrt((inLayerIdx + 0.5) / perLayer) * (1.03 - r);
        const ang = (inLayerIdx + layerIdx * 0.41) * goldenAngle + (this._rand() - 0.5) * 0.12;
        let x = Math.cos(ang) * rrRaw;
        let z = Math.sin(ang) * rrRaw;
        const yLo = yLoFn(x, z, r);
        const yHi = Math.max(yLo + 0.01, yHiFn(x, z, r));
        const y = yLo + layerT * (yHi - yLo) + (this._rand() - 0.5) * 0.008;
        const maxRr = Math.min(1.03 - r, jarInnerRadiusAtY(y) - r - 0.012);
        if (rrRaw > maxRr && rrRaw > 1e-5) {
          x = Math.cos(ang) * Math.max(0.01, maxRr);
          z = Math.sin(ang) * Math.max(0.01, maxRr);
        }

        this.px[i] = x;
        this.py[i] = y;
        this.pz[i] = z;
        this.prevX[i] = x;
        this.prevY[i] = y;
        this.prevZ[i] = z;
        this.rad[i] = r;
        this.invMass[i] = 1.0 / mass;
        this.hue[i] = this._rand();
        this.rotX[i] = this._rand() * Math.PI * 2;
        this.rotY[i] = this._rand() * Math.PI * 2;
        this.rotZ[i] = this._rand() * Math.PI * 2;
        this.subKind[i] = subKindFn();
        this.kind[i] = kindId;
        this.insideJar[i] = 1;
        this.active[i] = 1;
        if (kindId === GRAIN_LECA) {
          this.moisture[i] = 0.90 + this._rand() * 0.08;
        } else if (kindId === GRAIN_CHARCOAL) {
          this.moisture[i] = 0.78 + this._rand() * 0.08;
        } else if (kindId === GRAIN_HUMUS) {
          this.moisture[i] = clamp(0.76 - (y - 0.30) * 0.34 + (this._rand() - 0.5) * 0.12, 0.38, 0.88);
        } else {
          this.moisture[i] = 0.50 + this._rand() * 0.15;
        }
      }
    };

    placeBand(
      nLeca,
      GRAIN_LECA,
      0.034,
      0.041,
      (_x, _z, r) => 0.072 + r,
      () => 0.220,
      1.40,
      3,
      () => 0
    );
    placeBand(
      nChar,
      GRAIN_CHARCOAL,
      0.032,
      0.039,
      () => 0.225,
      () => 0.295,
      1.08,
      2,
      () => 0
    );
    placeBand(
      nHumus,
      GRAIN_HUMUS,
      0.042,
      0.050,
      () => 0.305,
      (x, z, r) => defaultTerrainHeight(x, z) - r * 0.30,
      0.92,
      7,
      () => {
        const roll = this._rand();
        return roll < 0.78 ? 0 : roll < 0.93 ? 1 : 2;
      }
    );
    placeBand(
      nPeb,
      GRAIN_PEBBLE,
      0.025,
      0.033,
      (x, z, r) => defaultTerrainHeight(x, z) + r * 0.45,
      (x, z, r) => defaultTerrainHeight(x, z) + r * 0.85,
      0.85,
      1,
      () => {
        const kr = this._rand();
        return kr < 0.45 ? 0 : kr < 0.78 ? 1 : 2;
      }
    );

    if (runSettle) {
      const originPose = {
        jarPos: { x: 0, y: 0, z: 0 },
        jarQuat: { x: 0, y: 0, z: 0, w: 1 },
        jarVel: { x: 0, y: 0, z: 0 },
        sealed: true,
        glassState: 'intact',
        wetness: 0.72,
      };
      for (let s = 0; s < 14; s++) {
        this._stepInternal(1 / 60, originPose, false);
        for (let i = 0; i < N; i++) {
          this.vx[i] *= 0.55;
          this.vy[i] *= 0.55;
          this.vz[i] *= 0.55;
        }
      }
      for (let i = 0; i < N; i++) {
        this.vx[i] = 0;
        this.vy[i] = 0;
        this.vz[i] = 0;
        this.prevX[i] = this.px[i];
        this.prevY[i] = this.py[i];
        this.prevZ[i] = this.pz[i];
        this.sleeping[i] = 1;
        this.sleepTimer[i] = 1.0;
      }
      this._computeStats(originPose.jarPos, originPose.jarQuat);
    }
  }

  wakeAll(onlyInsideJar = false) {
    for (let i = 0; i < this.maxGrains; i++) {
      if (!this.active[i]) continue;
      if (onlyInsideJar && !this.insideJar[i]) continue;
      this.sleeping[i] = 0;
      this.sleepTimer[i] = 0;
    }
    for (const p of this.props) {
      if (onlyInsideJar && !p.insideJar) continue;
      p.sleeping = false;
      p.sleepTimer = 0;
    }
  }

  wakeNear(wx, wy, wz, rad) {
    const radSq = rad * rad;
    for (let i = 0; i < this.maxGrains; i++) {
      if (!this.active[i] || !this.sleeping[i]) continue;
      const dx = this.px[i] - wx;
      const dy = this.py[i] - wy;
      const dz = this.pz[i] - wz;
      if (dx * dx + dy * dy + dz * dz <= radSq) {
        this.sleeping[i] = 0;
        this.sleepTimer[i] = 0;
      }
    }
    for (const p of this.props) {
      if (!p.sleeping) continue;
      for (const s of p.spheres) {
        const sW = quatRotateVec(p.quat, { x: s.ox, y: s.oy, z: s.oz });
        const d = Math.hypot(p.pos.x + sW.x - wx, p.pos.y + sW.y - wy, p.pos.z + sW.z - wz);
        if (d <= rad + s.r) {
          p.sleeping = false;
          p.sleepTimer = 0;
          break;
        }
      }
    }
  }

  /**
   * Registers or replaces a live dynamic rigid/soft prop inside the unified physics world.
   */
  registerProp(spec) {
    if (!spec || !spec.id) return null;
    this.unregisterProp(spec.id);

    const lp = spec.origLocalPos || { x: 0, y: 0.9, z: 0 };
    const lq = spec.origLocalQuat || { x: 0, y: 0, z: 0, w: 1 };
    const prop = {
      id: spec.id,
      kind: spec.kind || 'rock', // 'rock' | 'wood' | 'fern' | 'calathea' | 'moss'
      radius: spec.radius || 0.14,
      mass: spec.mass || 0.65,
      invMass: 1.0 / Math.max(0.08, spec.mass || 0.65),
      spheres: spec.spheres && spec.spheres.length > 0
        ? spec.spheres.map((s) => ({ ox: s.ox || 0, oy: s.oy || 0, oz: s.oz || 0, r: s.r || spec.radius || 0.14 }))
        : [{ ox: 0, oy: 0, oz: 0, r: spec.radius || 0.14 }],
      origLocalPos: { x: lp.x, y: lp.y, z: lp.z },
      origLocalQuat: { x: lq.x, y: lq.y, z: lq.z, w: lq.w },
      pos: { x: lp.x, y: lp.y, z: lp.z },
      prevPos: { x: lp.x, y: lp.y, z: lp.z },
      vel: { x: 0, y: 0, z: 0 },
      quat: { x: lq.x, y: lq.y, z: lq.z, w: lq.w },
      angVel: { x: 0, y: 0, z: 0 },
      insideJar: true,
      sleeping: true,
      sleepTimer: 1.0,
      rootBurial: spec.kind === 'fern' || spec.kind === 'calathea' || spec.kind === 'moss' ? 1.0 : 0.0,
      uprightStrength:
        spec.kind === 'fern' || spec.kind === 'calathea'
          ? 24.0
          : spec.kind === 'moss'
          ? 16.0
          : 0.0,
      rootOffset: spec.rootOffset ?? (spec.kind === 'fern' || spec.kind === 'calathea' ? -0.04 : 0.0),
      buriedRadius: spec.buriedRadius || 0.24,
    };

    this.props.push(prop);
    this._propMap.set(prop.id, prop);
    return prop;
  }

  unregisterProp(id) {
    const existing = this._propMap.get(id);
    if (!existing) return;
    this._propMap.delete(id);
    const idx = this.props.indexOf(existing);
    if (idx !== -1) this.props.splice(idx, 1);
  }

  unregisterPropsByPrefix(prefix) {
    for (let i = this.props.length - 1; i >= 0; i--) {
      if (this.props[i].id.startsWith(prefix)) {
        this._propMap.delete(this.props[i].id);
        this.props.splice(i, 1);
      }
    }
  }

  getProp(id) {
    return this._propMap.get(id) || null;
  }

  resetProps() {
    for (const p of this.props) {
      p.pos.x = p.origLocalPos.x;
      p.pos.y = p.origLocalPos.y;
      p.pos.z = p.origLocalPos.z;
      p.prevPos.x = p.pos.x;
      p.prevPos.y = p.pos.y;
      p.prevPos.z = p.pos.z;
      p.quat.x = p.origLocalQuat.x;
      p.quat.y = p.origLocalQuat.y;
      p.quat.z = p.origLocalQuat.z;
      p.quat.w = p.origLocalQuat.w;
      p.vel.x = 0;
      p.vel.y = 0;
      p.vel.z = 0;
      p.angVel.x = 0;
      p.angVel.y = 0;
      p.angVel.z = 0;
      p.insideJar = true;
      p.sleeping = true;
      p.sleepTimer = 1.0;
      p.rootBurial = p.uprightStrength > 0 ? 1.0 : 0.0;
    }
  }

  reset() {
    this._prevJarPos = { x: 0, y: 0, z: 0 };
    this._prevJarQuat = { x: 0, y: 0, z: 0, w: 1 };
    this.resetProps();
    this._seedGrains(true);
    this.resetProps();
    this.wakeAll(false);
    // Keep initial intact settled sleep active on frame 0
    for (let i = 0; i < this.baseCount; i++) {
      this.sleeping[i] = 1;
      this.sleepTimer[i] = 1.0;
    }
    for (const p of this.props) {
      p.sleeping = true;
      p.sleepTimer = 1.0;
    }
  }

  /**
   * Drops a loose pebble / acorn / bark chip directly inside the open jar neck.
   */
  dropGrain(kindName = 'random', jarPos = { x: 0, y: 0, z: 0 }, jarQuat = { x: 0, y: 0, z: 0, w: 1 }) {
    const slot = this.baseCount + (this._dropCursor % this.maxDropSlots);
    this._dropCursor++;

    const ang = this._rand() * Math.PI * 2;
    const radOff = 0.04 + this._rand() * 0.22;
    const localStart = {
      x: Math.cos(ang) * radOff,
      y: 2.68 + this._rand() * 0.12,
      z: Math.sin(ang) * radOff,
    };
    const wOff = quatRotateVec(jarQuat, localStart);
    const wx = jarPos.x + wOff.x;
    const wy = jarPos.y + wOff.y;
    const wz = jarPos.z + wOff.z;

    const r = (0.034 + this._rand() * 0.015) * this.sizeScale;
    this.px[slot] = wx;
    this.py[slot] = wy;
    this.pz[slot] = wz;
    this.prevX[slot] = wx;
    this.prevY[slot] = wy + 0.018;
    this.prevZ[slot] = wz;
    this.vx[slot] = (this._rand() - 0.5) * 0.35;
    this.vy[slot] = -1.15 - this._rand() * 0.45;
    this.vz[slot] = (this._rand() - 0.5) * 0.35;
    this.rad[slot] = r;
    this.invMass[slot] = 1.0 / 1.15;
    this.hue[slot] = this._rand();
    this.rotX[slot] = this._rand() * Math.PI * 2;
    this.rotY[slot] = this._rand() * Math.PI * 2;
    this.rotZ[slot] = this._rand() * Math.PI * 2;
    this.subKind[slot] = kindName === 'bark' ? 1 : kindName === 'acorn' ? 2 : 0;
    this.kind[slot] = GRAIN_PEBBLE;
    this.insideJar[slot] = 1;
    this.active[slot] = 1;
    this.sleeping[slot] = 0;
    this.sleepTimer[slot] = 0;
    this.moisture[slot] = 0.18;
    this.wakeNear(wx, wy, wz, 0.35);

    return {
      id: slot,
      kind: kindName,
      radius: r,
      pos: { x: wx, y: wy, z: wz },
    };
  }

  /**
   * Direct interactive pointer poke / push impulse in world space.
   * Excavates soil grains, flips LECA, dislodges moss/rocks/wood, and uproots plants.
   */
  applyPoke(point, pushVel = { x: 0, y: -1.5, z: 0 }, radius = 0.28, strength = 1.0) {
    if (!point) return 0;
    const px0 = point.x;
    const py0 = point.y;
    const pz0 = point.z;
    const rad = Math.max(0.08, radius);
    const radSq = rad * rad;
    const pvx = clamp(pushVel.x || 0, -9, 9);
    const pvy = clamp(pushVel.y || 0, -9, 9);
    const pvz = clamp(pushVel.z || 0, -9, 9);
    this.wakeNear(px0, py0, pz0, rad * 1.8);
    let hitCount = 0;

    for (let i = 0; i < this.maxGrains; i++) {
      if (!this.active[i]) continue;
      const dx = this.px[i] - px0;
      const dy = this.py[i] - py0;
      const dz = this.pz[i] - pz0;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= radSq) continue;

      const d = Math.sqrt(d2) || 0.001;
      const w = (1 - d / rad) * strength;
      const rx = dx / d;
      const rz = dz / d;
      const rUp = dy >= -0.02 ? 0.55 : 0.15;
      const dvx = (rx * 2.2 + pvx * 0.9) * w;
      const dvy = (rUp * 2.1 + pvy * 0.85) * w;
      const dvz = (rz * 2.2 + pvz * 0.9) * w;

      this.vx[i] = clamp(this.vx[i] + dvx, -8, 8);
      this.vy[i] = clamp(this.vy[i] + dvy, -8, 8);
      this.vz[i] = clamp(this.vz[i] + dvz, -8, 8);
      // Slight immediate XPBD nudge
      this.px[i] += rx * 0.012 * w;
      this.pz[i] += rz * 0.012 * w;
      this.py[i] += Math.max(0, 0.008 * w);
      hitCount++;
    }

    for (const prop of this.props) {
      let minD = 1e9;
      for (const s of prop.spheres) {
        const sWorld = quatRotateVec(prop.quat, { x: s.ox, y: s.oy, z: s.oz });
        const sx = prop.pos.x + sWorld.x;
        const sy = prop.pos.y + sWorld.y;
        const sz = prop.pos.z + sWorld.z;
        const d = Math.hypot(sx - px0, sy - py0, sz - pz0) - s.r;
        if (d < minD) minD = d;
      }
      const effR = rad + 0.12;
      if (minD >= effR) continue;

      const w = (1 - Math.max(0, minD) / effR) * strength;
      const dx = prop.pos.x - px0;
      const dy = prop.pos.y - py0;
      const dz = prop.pos.z - pz0;
      const d = Math.hypot(dx, dy, dz) || 0.01;
      const scale = Math.min(1.6, prop.invMass * 0.85 + 0.35);

      prop.vel.x = clamp(prop.vel.x + ((dx / d) * 1.6 + pvx * 1.15) * w * scale, -7.5, 7.5);
      prop.vel.y = clamp(prop.vel.y + (0.95 + pvy * 0.95) * w * scale, -6.5, 7.5);
      prop.vel.z = clamp(prop.vel.z + ((dz / d) * 1.6 + pvz * 1.15) * w * scale, -7.5, 7.5);
      prop.angVel.x = clamp(prop.angVel.x + (pvz * 3.5 + (this._rand() - 0.5) * 4) * w, -9, 9);
      prop.angVel.z = clamp(prop.angVel.z - (pvx * 3.5 + (this._rand() - 0.5) * 4) * w, -9, 9);
      prop.rootBurial = Math.max(0, prop.rootBurial - 0.55 * w);
      hitCount++;
    }

    this._pokeWakeTimer = 0.45;
    return hitCount;
  }

  /**
   * Mists the upper soil horizon inside the jar, boosting moisture & cohesive capillary bridges.
   */
  sprayMoisture(amount = 0.30) {
    for (let i = 0; i < this.maxGrains; i++) {
      if (!this.active[i] || !this.insideJar[i] || this.py[i] <= 0.50) continue;
      const topW = clamp((this.py[i] - 0.50) / 0.24, 0.15, 1.0);
      this.moisture[i] = clamp(this.moisture[i] + amount * topW, 0.05, 0.98);
    }
  }

  /**
   * Bursts perched groundwater beads outward when jar shatters.
   */
  burstWaterOnShatter(jarPos, jarQuat) {
    this.wakeAll(false);
    const count = Math.min(this.maxWater, this.isMobile ? 28 : 56);
    for (let i = 0; i < count; i++) {
      if (this.waterDrops.length >= this.maxWater) this.waterDrops.shift();
      const ang = (i / count) * Math.PI * 2 + (this._rand() - 0.5) * 0.3;
      const rr = 0.25 + this._rand() * 0.72;
      const lOff = quatRotateVec(jarQuat, { x: Math.cos(ang) * rr, y: 0.14 + this._rand() * 0.14, z: Math.sin(ang) * rr });
      const spd = 0.85 + this._rand() * 1.9;
      this.waterDrops.push({
        x: jarPos.x + lOff.x,
        y: Math.max(0.03, jarPos.y + lOff.y),
        z: jarPos.z + lOff.z,
        vx: Math.cos(ang) * spd + (this._rand() - 0.5) * 0.4,
        vy: 0.45 + this._rand() * 1.15,
        vz: Math.sin(ang) * spd + (this._rand() - 0.5) * 0.4,
        r: 0.024 + this._rand() * 0.022,
        life: 3.5,
      });
    }
  }

  /**
   * Grounded full-column surface height and contact normal in world coordinates
   * across live soil grains, moss sod-chunks, rocks, driftwood, and tabletop.
   */
  sampleSurfaceAndNormal(wx, wz) {
    const cellInv = 1 / CELL_SIZE;
    const cix = Math.floor(wx * cellInv);
    const ciz = Math.floor(wz * cellInv);
    let maxY = -1;
    let nx = 0;
    let ny = 1;
    let nz = 0;

    for (let ciy = 0; ciy <= 22; ciy++) {
      for (let dix = -1; dix <= 1; dix++) {
        for (let diz = -1; diz <= 1; diz++) {
          let i = this._head[this._cellHash(cix + dix, ciy, ciz + diz)];
          let guard = 0;
          while (i !== -1 && guard++ < 40) {
            const rEff = this.rad[i] * 1.35;
            const dx = wx - this.px[i];
            const dz = wz - this.pz[i];
            const d2 = dx * dx + dz * dz;
            if (d2 < rEff * rEff) {
              const dyCap = Math.sqrt(Math.max(0, rEff * rEff - d2));
              const top = this.py[i] + dyCap;
              if (top > maxY) {
                maxY = top;
                const nLen = Math.hypot(dx, Math.max(0.01, dyCap), dz) || 1;
                nx = dx / nLen;
                ny = Math.max(0.01, dyCap) / nLen;
                nz = dz / nLen;
              }
            }
            i = this._next[i];
          }
        }
      }
    }

    for (const p of this.props) {
      if (p.kind !== 'moss' && p.kind !== 'rock' && p.kind !== 'wood') continue;
      for (const s of p.spheres) {
        const sW = quatRotateVec(p.quat, { x: s.ox, y: s.oy, z: s.oz });
        const sx = p.pos.x + sW.x;
        const sy = p.pos.y + sW.y;
        const sz = p.pos.z + sW.z;
        const sr = s.r * (p.kind === 'moss' ? 0.92 : 1.0);
        const dx = wx - sx;
        const dz = wz - sz;
        const d2 = dx * dx + dz * dz;
        if (d2 < sr * sr) {
          const dyCap = Math.sqrt(Math.max(0, sr * sr - d2));
          const top = sy + dyCap;
          if (top > maxY) {
            maxY = top;
            const nLen = Math.hypot(dx, Math.max(0.01, dyCap), dz) || 1;
            nx = dx / nLen;
            ny = Math.max(0.01, dyCap) / nLen;
            nz = dz / nLen;
          }
        }
      }
    }

    if (maxY > 0) {
      return { y: maxY, nx, ny, nz, hit: true };
    }
    return { y: 0.004, nx: 0, ny: 1, nz: 0, hit: false };
  }

  /**
   * Fast surface elevation sample in world coordinates for live microfauna walking on soil & spilled dirt.
   */
  sampleSurfaceY(wx, wz, fallbackY = 0.004) {
    const res = this.sampleSurfaceAndNormal(wx, wz);
    return res.hit ? res.y : fallbackY;
  }

  /**
   * Soil-grain-only elevation sample in world coordinates (ignores moss cushions, rocks & wood).
   * Ensures planted ferns, calathea, and rocks seat deep in soil rather than perching on props.
   */
  sampleSoilY(wx, wz, fallbackY = 0.80) {
    const cellInv = 1 / CELL_SIZE;
    const cix = Math.floor(wx * cellInv);
    const ciz = Math.floor(wz * cellInv);
    let maxY = -1;

    for (let ciy = 0; ciy <= 16; ciy++) {
      for (let dix = -1; dix <= 1; dix++) {
        for (let diz = -1; diz <= 1; diz++) {
          let i = this._head[this._cellHash(cix + dix, ciy, ciz + diz)];
          let guard = 0;
          while (i !== -1 && guard++ < 40) {
            const k = this.kind[i];
            if (k === GRAIN_HUMUS || k === GRAIN_CHARCOAL || k === GRAIN_LECA) {
              const rEff = this.rad[i] * 1.25;
              const dx = wx - this.px[i];
              const dz = wz - this.pz[i];
              const d2 = dx * dx + dz * dz;
              if (d2 < rEff * rEff) {
                const top = this.py[i] + Math.sqrt(Math.max(0, rEff * rEff - d2));
                if (top > maxY) maxY = top;
              }
            }
            i = this._next[i];
          }
        }
      }
    }
    return maxY > 0 ? maxY : fallbackY;
  }

  step(dtReal, params) {
    const dt = clamp(dtReal || 0.016, 0.001, 0.033);
    if (this._pokeWakeTimer > 0) this._pokeWakeTimer = Math.max(0, this._pokeWakeTimer - dt);
    this._stepInternal(dt, params, true);
    return this._computeStats(params.jarPos, params.jarQuat);
  }

  _stepInternal(dt, params, updatePropsAndWater = true) {
    const {
      jarPos = { x: 0, y: 0, z: 0 },
      jarQuat = { x: 0, y: 0, z: 0, w: 1 },
      jarVel = { x: 0, y: 0, z: 0 },
      sealed = true,
      glassState = 'intact',
      wetness = 0.72,
    } = params;

    const jarFrameDx = jarPos.x - this._prevJarPos.x;
    const jarFrameDy = jarPos.y - this._prevJarPos.y;
    const jarFrameDz = jarPos.z - this._prevJarPos.z;
    this._prevJarPos = { x: jarPos.x, y: jarPos.y, z: jarPos.z };

    const jarAngDelta = 1 - Math.abs(
      jarQuat.x * this._prevJarQuat.x +
      jarQuat.y * this._prevJarQuat.y +
      jarQuat.z * this._prevJarQuat.z +
      jarQuat.w * this._prevJarQuat.w
    );
    this._prevJarQuat = { x: jarQuat.x, y: jarQuat.y, z: jarQuat.z, w: jarQuat.w };

    // Determine tilt angle from jar local up vector vs world +Y
    const upW = quatRotateVec(jarQuat, { x: 0, y: 1, z: 0 });
    const tiltRad = Math.acos(clamp(upW.y, -1, 1));
    const subSteps = 2;
    const subDt = dt / subSteps;
    const intact = glassState !== 'shattered';
    const jarSpeed = Math.hypot(jarVel.x, jarVel.y, jarVel.z);
    const jarFrameMove = Math.hypot(jarFrameDx, jarFrameDy, jarFrameDz);
    const jarMoving =
      !intact ||
      jarSpeed >= 0.22 ||
      tiltRad >= 0.05 ||
      jarAngDelta >= 0.002 ||
      jarFrameMove >= 0.006;
    if (jarMoving) {
      this.wakeAll(intact);
    }
    const allowSleep = !jarMoving && this._pokeWakeTimer <= 0;

    // Capillary wicking from bottom water table & gradual air drying outside jar
    for (let i = 0; i < this.maxGrains; i++) {
      if (!this.active[i]) continue;
      if (intact && this.insideJar[i]) {
        if (this.py[i] < 0.22) {
          this.moisture[i] += (0.95 - this.moisture[i]) * Math.min(1, dt * 0.6);
        } else {
          const targetM = clamp(wetness * (1.12 - (this.py[i] - 0.22) * 0.34), 0.08, 0.96);
          this.moisture[i] += (targetM - this.moisture[i]) * Math.min(1, dt * 0.18);
        }
      } else {
        this.moisture[i] += (0.16 - this.moisture[i]) * Math.min(1, dt * 0.04);
      }
    }

    for (let stepIdx = 0; stepIdx < subSteps; stepIdx++) {
      // 1. Predict grain positions under gravity + jar transport carry
      for (let i = 0; i < this.maxGrains; i++) {
        if (!this.active[i]) continue;
        this.prevX[i] = this.px[i];
        this.prevY[i] = this.py[i];
        this.prevZ[i] = this.pz[i];
        if (this.sleeping[i]) continue;

        // Inside-jar grains smoothly feel container displacement to reduce tunneling on fast lift/shake
        if (intact && this.insideJar[i]) {
          this.px[i] += jarFrameDx / subSteps;
          this.py[i] += jarFrameDy / subSteps;
          this.pz[i] += jarFrameDz / subSteps;
          this.prevX[i] += jarFrameDx / subSteps;
          this.prevY[i] += jarFrameDy / subSteps;
          this.prevZ[i] += jarFrameDz / subSteps;
        }

        this.vy[i] += GRAVITY_Y * subDt;
        const damp = Math.exp(-subDt * 0.45);
        this.vx[i] *= damp;
        this.vy[i] *= damp;
        this.vz[i] *= damp;

        this.px[i] += this.vx[i] * subDt;
        this.py[i] += this.vy[i] * subDt;
        this.pz[i] += this.vz[i] * subDt;
      }

      // Predict props
      if (updatePropsAndWater) {
        for (const p of this.props) {
          p.prevPos.x = p.pos.x;
          p.prevPos.y = p.pos.y;
          p.prevPos.z = p.pos.z;
          if (p.sleeping) continue;
          if (intact && p.insideJar) {
            p.pos.x += jarFrameDx / subSteps;
            p.pos.y += jarFrameDy / subSteps;
            p.pos.z += jarFrameDz / subSteps;
            p.prevPos.x += jarFrameDx / subSteps;
            p.prevPos.y += jarFrameDy / subSteps;
            p.prevPos.z += jarFrameDz / subSteps;
          }
          p.vel.y += GRAVITY_Y * subDt;
          const pDamp = Math.exp(-subDt * (p.rootBurial > 0.25 ? 2.8 : 0.55));
          p.vel.x *= pDamp;
          p.vel.y *= pDamp;
          p.vel.z *= pDamp;
          p.pos.x += p.vel.x * subDt;
          p.pos.y += p.vel.y * subDt;
          p.pos.z += p.vel.z * subDt;

          // Root-buried anchor upright torque when buried in humus
          if (p.uprightStrength > 0 && p.rootBurial > 0.2) {
            const targetUp = intact && p.insideJar ? upW : { x: 0, y: 1, z: 0 };
            const curUp = quatRotateVec(p.quat, { x: 0, y: 1, z: 0 });
            const cx = curUp.y * targetUp.z - curUp.z * targetUp.y;
            const cy = curUp.z * targetUp.x - curUp.x * targetUp.z;
            const cz = curUp.x * targetUp.y - curUp.y * targetUp.x;
            const kU = p.uprightStrength * p.rootBurial;
            p.angVel.x += (cx * kU - p.angVel.x * 5.2) * subDt;
            p.angVel.y += (cy * kU - p.angVel.y * 5.2) * subDt;
            p.angVel.z += (cz * kU - p.angVel.z * 5.2) * subDt;
          } else {
            const aDamp = Math.exp(-subDt * 2.2);
            p.angVel.x *= aDamp;
            p.angVel.y *= aDamp;
            p.angVel.z *= aDamp;
          }
          integrateQuat(p.quat, p.angVel, subDt);
        }
      }

      // 2. Rebuild Spatial Hash
      this._buildHash();
      const cellInv = 1 / CELL_SIZE;
      const cohFactor = 0.045 + wetness * 0.075;

      // 3. XPBD Constraint Iterations (2 iterations for solid stack stability)
      for (let iter = 0; iter < 2; iter++) {
        // 3A. Grain <-> Grain collisions + Coulomb static friction + wet cohesion
        for (let i = 0; i < this.maxGrains; i++) {
          if (!this.active[i]) continue;
          const x1 = this.px[i];
          const y1 = this.py[i];
          const z1 = this.pz[i];
          const r1 = this.rad[i];
          const im1 = this.invMass[i];
          const k1 = this.kind[i];
          const ix = Math.floor(x1 * cellInv);
          const iy = Math.floor(y1 * cellInv);
          const iz = Math.floor(z1 * cellInv);

          for (let dxC = -1; dxC <= 1; dxC++) {
            for (let dyC = -1; dyC <= 1; dyC++) {
              for (let dzC = -1; dzC <= 1; dzC++) {
                let j = this._head[this._cellHash(ix + dxC, iy + dyC, iz + dzC)];
                let guard = 0;
                while (j !== -1 && guard++ < 48) {
                  if (j > i && (!this.sleeping[i] || !this.sleeping[j])) {
                    const dx = this.px[j] - x1;
                    const dy = this.py[j] - y1;
                    const dz = this.pz[j] - z1;
                    const d2 = dx * dx + dy * dy + dz * dz;
                    const minDist = r1 + this.rad[j];
                    const cohRange = minDist * 1.24;

                    if (d2 > 1e-10 && d2 < cohRange * cohRange) {
                      const d = Math.sqrt(d2);
                      const nx = dx / d;
                      const ny = dy / d;
                      const nz = dz / d;
                      const im2 = this.invMass[j];
                      const wSum = im1 + im2 || 1;
                      const w1 = im1 / wSum;
                      const w2 = im2 / wSum;
                      const mPair = 0.5 * (this.moisture[i] + this.moisture[j]);
                      const capBridge = 4.0 * mPair * (1.0 - mPair);

                      if (d < minDist) {
                        const pen = minDist - d;
                        if (pen > 0.0025) {
                          this.sleeping[i] = 0;
                          this.sleeping[j] = 0;
                          this.sleepTimer[i] = 0;
                          this.sleepTimer[j] = 0;
                        }
                        const corr = pen * 0.78;
                        this.px[i] -= nx * corr * w1;
                        this.py[i] -= ny * corr * w1;
                        this.pz[i] -= nz * corr * w1;
                        this.px[j] += nx * corr * w2;
                        this.py[j] += ny * corr * w2;
                        this.pz[j] += nz * corr * w2;

                        const mDiff = (this.moisture[j] - this.moisture[i]) * 0.035;
                        this.moisture[i] += mDiff;
                        this.moisture[j] -= mDiff;

                        // Moisture-coupled Coulomb friction (parabolic capillary bridge peaks at damp moisture ~0.5)
                        const fric =
                          k1 === GRAIN_LECA && this.kind[j] === GRAIN_LECA
                            ? 0.42
                            : clamp(0.56 + 0.38 * capBridge + 0.08 * mPair, 0.52, 0.96);
                        const rvx = (this.px[j] - this.prevX[j]) - (this.px[i] - this.prevX[i]);
                        const rvy = (this.py[j] - this.prevY[j]) - (this.py[i] - this.prevY[i]);
                        const rvz = (this.pz[j] - this.prevZ[j]) - (this.pz[i] - this.prevZ[i]);
                        const rn = rvx * nx + rvy * ny + rvz * nz;
                        const tx = rvx - rn * nx;
                        const ty = rvy - rn * ny;
                        const tz = rvz - rn * nz;
                        const tSlip = Math.min(0.85, fric * 0.75);
                        this.px[i] += tx * tSlip * w1;
                        this.py[i] += ty * tSlip * w1;
                        this.pz[i] += tz * tSlip * w1;
                        this.px[j] -= tx * tSlip * w2;
                        this.py[j] -= ty * tSlip * w2;
                        this.pz[j] -= tz * tSlip * w2;
                      } else if (
                        !allowSleep &&
                        (k1 === GRAIN_HUMUS || k1 === GRAIN_CHARCOAL) &&
                        (this.kind[j] === GRAIN_HUMUS || this.kind[j] === GRAIN_CHARCOAL)
                      ) {
                        // Gentle wet capillary cohesion while flowing/tilting/poking (never oscillates at rest)
                        const pairCoh = 0.02 + 0.115 * capBridge;
                        const pull = Math.min(0.0028, (d - minDist) * pairCoh);
                        this.px[i] += nx * pull * w1;
                        this.py[i] += ny * pull * w1;
                        this.pz[i] += nz * pull * w1;
                        this.px[j] -= nx * pull * w2;
                        this.py[j] -= ny * pull * w2;
                        this.pz[j] -= nz * pull * w2;
                      }
                    }
                  }
                  j = this._next[j];
                }
              }
            }
          }
        }

        // 3B. Two-way Grain <-> Prop collisions (also computes rootBurial on iter === 0)
        if (updatePropsAndWater) {
          for (const p of this.props) {
            let rootHits = 0;
            for (const s of p.spheres) {
              const sWorld = quatRotateVec(p.quat, { x: s.ox, y: s.oy, z: s.oz });
              const sx = p.pos.x + sWorld.x;
              const sy = p.pos.y + sWorld.y;
              const sz = p.pos.z + sWorld.z;
              const qRad = s.r + 0.10;
              const ix0 = Math.floor((sx - qRad) * cellInv);
              const ix1 = Math.floor((sx + qRad) * cellInv);
              const iy0 = Math.floor((sy - qRad) * cellInv);
              const iy1 = Math.floor((sy + qRad) * cellInv);
              const iz0 = Math.floor((sz - qRad) * cellInv);
              const iz1 = Math.floor((sz + qRad) * cellInv);

              for (let cix = ix0; cix <= ix1; cix++) {
                for (let ciy = iy0; ciy <= iy1; ciy++) {
                  for (let ciz = iz0; ciz <= iz1; ciz++) {
                    let gi = this._head[this._cellHash(cix, ciy, ciz)];
                    let guard = 0;
                    while (gi !== -1 && guard++ < 48) {
                      const gx = this.px[gi];
                      const gy = this.py[gi];
                      const gz = this.pz[gi];
                      if (p.sleeping && this.sleeping[gi]) {
                        gi = this._next[gi];
                        continue;
                      }
                      const dx = gx - sx;
                      const dy = gy - sy;
                      const dz = gz - sz;
                      const d2 = dx * dx + dy * dy + dz * dz;
                      const minD = s.r + this.rad[gi];

                      if (iter === 0 && p.uprightStrength > 0) {
                        const k = this.kind[gi];
                        if ((k === GRAIN_HUMUS || k === GRAIN_CHARCOAL) && d2 < (p.buriedRadius * p.buriedRadius)) {
                          rootHits++;
                        }
                      }

                      if (d2 > 1e-10 && d2 < minD * minD) {
                        const d = Math.sqrt(d2);
                        const nx = dx / d;
                        const ny = dy / d;
                        const nz = dz / d;
                        const pen = minD - d;
                        if (pen > 0.0025) {
                          if (p.sleeping && !this.sleeping[gi]) {
                            p.sleeping = false;
                            p.sleepTimer = 0;
                          } else if (!p.sleeping && this.sleeping[gi]) {
                            this.sleeping[gi] = 0;
                            this.sleepTimer[gi] = 0;
                          }
                        }
                        const gIm = this.invMass[gi];
                        const pIm = p.invMass * 0.45;
                        const wSum = gIm + pIm || 1;
                        const rootedAnchor =
                          p.uprightStrength > 0 &&
                          p.rootBurial > 0.5 &&
                          intact &&
                          tiltRad < 0.15 &&
                          allowSleep
                            ? 0.20
                            : 1.0;
                        const gw = (gIm / wSum) * 0.78;
                        const pw = (pIm / wSum) * 0.78 * rootedAnchor;

                        this.px[gi] += nx * pen * gw;
                        this.py[gi] += ny * pen * gw;
                        this.pz[gi] += nz * pen * gw;
                        p.pos.x -= nx * pen * pw;
                        p.pos.y -= ny * pen * pw;
                        p.pos.z -= nz * pen * pw;

                        // Root friction grip between prop & contacting grains
                        const grip = 0.45;
                        const rvx = (this.px[gi] - this.prevX[gi]) - (p.pos.x - p.prevPos.x);
                        const rvy = (this.py[gi] - this.prevY[gi]) - (p.pos.y - p.prevPos.y);
                        const rvz = (this.pz[gi] - this.prevZ[gi]) - (p.pos.z - p.prevPos.z);
                        const rn = rvx * nx + rvy * ny + rvz * nz;
                        this.px[gi] -= (rvx - rn * nx) * grip * gw;
                        this.py[gi] -= (rvy - rn * ny) * grip * gw;
                        this.pz[gi] -= (rvz - rn * nz) * grip * gw;
                        p.pos.x += (rvx - rn * nx) * grip * pw;
                        p.pos.y += (rvy - rn * ny) * grip * pw;
                        p.pos.z += (rvz - rn * nz) * grip * pw;
                      }
                      gi = this._next[gi];
                    }
                  }
                }
              }
            }
            if (iter === 0 && p.uprightStrength > 0) {
              const targetBurial = clamp(rootHits / 6, 0, 1);
              p.rootBurial += (targetBurial - p.rootBurial) * Math.min(1, subDt * 6.0);
            }
          }

          // Prop <-> Prop pairwise overlap resolution
          for (let a = 0; a < this.props.length; a++) {
            const pa = this.props[a];
            for (let b = a + 1; b < this.props.length; b++) {
              const pb = this.props[b];
              if (pa.sleeping && pb.sleeping) continue;
              const sa = pa.spheres[0];
              const sb = pb.spheres[0];
              const dx = pb.pos.x - pa.pos.x;
              const dy = pb.pos.y - pa.pos.y;
              const dz = pb.pos.z - pa.pos.z;
              const overlapScale = pa.kind === 'moss' || pb.kind === 'moss' ? 0.42 : 0.85;
              const minD = (sa.r + sb.r) * overlapScale;
              const d2 = dx * dx + dy * dy + dz * dz;
              if (d2 > 1e-10 && d2 < minD * minD) {
                const d = Math.sqrt(d2);
                const rawPen = minD - d;
                if (rawPen > 0.0025) {
                  pa.sleeping = false;
                  pa.sleepTimer = 0;
                  pb.sleeping = false;
                  pb.sleepTimer = 0;
                }
                const pen = rawPen * 0.55;
                const wSum = pa.invMass + pb.invMass || 1;
                const wa = (pa.invMass / wSum) * pen;
                const wb = (pb.invMass / wSum) * pen;
                const nx = dx / d;
                const ny = dy / d;
                const nz = dz / d;
                pa.pos.x -= nx * wa;
                pa.pos.y -= ny * wa;
                pa.pos.z -= nz * wa;
                pb.pos.x += nx * wb;
                pb.pos.y += ny * wb;
                pb.pos.z += nz * wb;
              }
            }
          }
        }

        // 3C. Curved Bell-Jar Container & Walnut Tabletop Constraints for Grains
        for (let i = 0; i < this.maxGrains; i++) {
          if (!this.active[i] || this.sleeping[i]) continue;
          const r = this.rad[i];

          // Tabletop floor always applies
          if (this.py[i] < r) {
            this.py[i] = r;
            const tableFric = this.kind[i] === GRAIN_LECA ? 0.45 : 0.86;
            this.px[i] = this.prevX[i] + (this.px[i] - this.prevX[i]) * (1 - tableFric);
            this.pz[i] = this.prevZ[i] + (this.pz[i] - this.prevZ[i]) * (1 - tableFric);
          }

          // Tabletop radial containment edge
          const wR = Math.hypot(this.px[i], this.pz[i]);
          if (wR > 6.8) {
            const s = 6.8 / wR;
            this.px[i] *= s;
            this.pz[i] *= s;
          }

          if (!intact) {
            this.insideJar[i] = 0;
            continue;
          }

          // Transform into jar-local coordinates
          const relW = {
            x: this.px[i] - jarPos.x,
            y: this.py[i] - jarPos.y,
            z: this.pz[i] - jarPos.z,
          };
          const loc = quatConjugateRotateVec(jarQuat, relW);

          if (this.insideJar[i]) {
            let changed = false;
            if (loc.y < 0.065 + r) {
              loc.y = 0.065 + r;
              changed = true;
            }
            if (sealed && loc.y > 2.74 - r && Math.hypot(loc.x, loc.z) < 0.65) {
              loc.y = 2.74 - r;
              changed = true;
            }

            const rr = Math.hypot(loc.x, loc.z);
            if (!sealed && loc.y > 2.86 && rr < 0.68) {
              // Exited cleanly through the open jar mouth!
              this.insideJar[i] = 0;
            } else {
              const maxR = Math.max(0.05, jarInnerRadiusAtY(clamp(loc.y, 0.02, 2.88)) - r);
              if (rr > maxR && rr > 1e-6) {
                const slope = jarInnerSlopeAtY(loc.y);
                const over = rr - maxR;
                const nxL = loc.x / rr;
                const nzL = loc.z / rr;
                // Push inward along curved glass wall + shoulder normal (funnels out neck when inverted!)
                const invNLen = 1 / Math.hypot(1, slope);
                loc.x -= nxL * over * (1 * invNLen);
                loc.z -= nzL * over * (1 * invNLen);
                loc.y += over * (slope * invNLen);
                changed = true;
              }
            }

            if (changed) {
              const correctedW = quatRotateVec(jarQuat, loc);
              this.px[i] = jarPos.x + correctedW.x;
              this.py[i] = Math.max(r, jarPos.y + correctedW.y);
              this.pz[i] = jarPos.z + correctedW.z;
            }
          } else {
            // Outside grains cannot penetrate back through external intact jar cylinder/base
            if (loc.y > -r && loc.y < 2.88 + r) {
              const extR = jarOuterRadiusAtY(clamp(loc.y, 0.02, 2.88)) + r;
              const rr = Math.hypot(loc.x, loc.z);
              if (rr < extR && rr > 1e-5) {
                const s = extR / rr;
                loc.x *= s;
                loc.z *= s;
                const correctedW = quatRotateVec(jarQuat, loc);
                this.px[i] = jarPos.x + correctedW.x;
                this.py[i] = Math.max(r, jarPos.y + correctedW.y);
                this.pz[i] = jarPos.z + correctedW.z;
              }
            }
          }
        }

        // 3D. Curved Bell-Jar & Tabletop Constraints for Live Props
        if (updatePropsAndWater) {
          for (const p of this.props) {
            if (p.sleeping) continue;
            const boundR = p.spheres[0].r;
            if (p.pos.y < boundR) {
              p.pos.y = boundR;
              p.pos.x = p.prevPos.x + (p.pos.x - p.prevPos.x) * 0.35;
              p.pos.z = p.prevPos.z + (p.pos.z - p.prevPos.z) * 0.35;
            }

            if (!intact) {
              p.insideJar = false;
              continue;
            }

            const loc = quatConjugateRotateVec(jarQuat, {
              x: p.pos.x - jarPos.x,
              y: p.pos.y - jarPos.y,
              z: p.pos.z - jarPos.z,
            });

            if (p.insideJar) {
              let changed = false;
              if (loc.y < 0.08 + boundR * 0.5) {
                loc.y = 0.08 + boundR * 0.5;
                changed = true;
              }
              if (sealed && loc.y > 2.66 - boundR && Math.hypot(loc.x, loc.z) < 0.65) {
                loc.y = 2.66 - boundR;
                changed = true;
              }
              const rr = Math.hypot(loc.x, loc.z);
              if (!sealed && loc.y > 2.82 && rr < 0.68) {
                p.insideJar = false;
              } else {
                const effR =
                  p.kind === 'fern'
                    ? 0.50
                    : p.kind === 'calathea'
                    ? 0.42
                    : p.kind === 'moss'
                    ? Math.max(0.18, boundR)
                    : Math.min(0.24, boundR * 0.72);
                const maxR = Math.max(0.08, jarInnerRadiusAtY(clamp(loc.y, 0.05, 2.88)) - effR);
                if (rr > maxR && rr > 1e-6) {
                  const slope = jarInnerSlopeAtY(loc.y);
                  const over = rr - maxR;
                  const invN = 1 / Math.hypot(1, slope);
                  loc.x -= (loc.x / rr) * over * invN;
                  loc.z -= (loc.z / rr) * over * invN;
                  loc.y += over * (slope * invN);
                  changed = true;
                }
              }
              if (changed) {
                const cw = quatRotateVec(jarQuat, loc);
                p.pos.x = jarPos.x + cw.x;
                p.pos.y = Math.max(boundR, jarPos.y + cw.y);
                p.pos.z = jarPos.z + cw.z;
              }
            }
          }
        }
      }

      // 4. XPBD Velocity Derivation + Per-Grain Sleep/Wake Lock + Grain Spin
      const invSubDt = 1 / subDt;

      for (let i = 0; i < this.maxGrains; i++) {
        if (!this.active[i]) continue;
        if (this.sleeping[i]) {
          this.vx[i] = 0;
          this.vy[i] = 0;
          this.vz[i] = 0;
          continue;
        }
        const dxStep = this.px[i] - this.prevX[i];
        const dyStep = this.py[i] - this.prevY[i];
        const dzStep = this.pz[i] - this.prevZ[i];
        const disp = Math.hypot(dxStep, dyStep, dzStep);
        const spd = disp * invSubDt;

        if (allowSleep && disp < 0.0018) {
          this.sleepTimer[i] += subDt;
          this.px[i] = this.prevX[i];
          this.py[i] = this.prevY[i];
          this.pz[i] = this.prevZ[i];
          this.vx[i] = 0;
          this.vy[i] = 0;
          this.vz[i] = 0;
          if (this.sleepTimer[i] >= 0.25) {
            this.sleeping[i] = 1;
          }
        } else {
          this.sleepTimer[i] = 0;
          const nvx = dxStep * invSubDt;
          const nvy = dyStep * invSubDt;
          const nvz = dzStep * invSubDt;
          this.vx[i] = clamp(nvx, -10, 10);
          this.vy[i] = clamp(nvy, -10, 10);
          this.vz[i] = clamp(nvz, -10, 10);

          if (spd > 0.14) {
            this.rotZ[i] -= nvx * subDt * 6.5;
            this.rotX[i] += nvz * subDt * 6.5;
          }
        }
      }

      if (updatePropsAndWater) {
        for (const p of this.props) {
          if (p.sleeping) {
            p.vel.x = 0;
            p.vel.y = 0;
            p.vel.z = 0;
            p.angVel.x = 0;
            p.angVel.y = 0;
            p.angVel.z = 0;
            continue;
          }
          const dxP = p.pos.x - p.prevPos.x;
          const dyP = p.pos.y - p.prevPos.y;
          const dzP = p.pos.z - p.prevPos.z;
          const pDisp = Math.hypot(dxP, dyP, dzP);
          const pSpd = pDisp * invSubDt;
          if (allowSleep && pDisp < 0.0015) {
            p.sleepTimer = (p.sleepTimer || 0) + subDt;
            p.pos.x = p.prevPos.x;
            p.pos.y = p.prevPos.y;
            p.pos.z = p.prevPos.z;
            p.vel.x = 0;
            p.vel.y = 0;
            p.vel.z = 0;
            if (p.sleepTimer >= 0.25) {
              p.sleeping = true;
              p.angVel.x = 0;
              p.angVel.y = 0;
              p.angVel.z = 0;
            }
          } else {
            p.sleepTimer = 0;
            p.vel.x = clamp(dxP * invSubDt, -9, 9);
            p.vel.y = clamp(dyP * invSubDt, -9, 9);
            p.vel.z = clamp(dzP * invSubDt, -9, 9);

            if (!p.insideJar && p.pos.y <= p.spheres[0].r + 0.025 && pSpd > 0.08) {
              p.angVel.z -= p.vel.x * 1.4 * subDt;
              p.angVel.x += p.vel.z * 1.4 * subDt;
            }
          }
        }
      }
    }

    // 5. Real perched water droplets (emit from wet LECA while tilted inverted & open; stain wood on hit)
    if (updatePropsAndWater) {
      if (intact && !sealed && tiltRad > 0.85) {
        this._waterEmitAccum += dt * (tiltRad - 0.8) * 18.0;
        while (this._waterEmitAccum >= 1 && this.waterDrops.length < this.maxWater) {
          this._waterEmitAccum -= 1;
          const mouthW = quatRotateVec(jarQuat, {
            x: (this._rand() - 0.5) * 0.45,
            y: 2.86,
            z: (this._rand() - 0.5) * 0.45,
          });
          this.waterDrops.push({
            x: jarPos.x + mouthW.x,
            y: Math.max(0.05, jarPos.y + mouthW.y),
            z: jarPos.z + mouthW.z,
            vx: (this._rand() - 0.5) * 0.7,
            vy: -0.9 - this._rand() * 0.8,
            vz: (this._rand() - 0.5) * 0.7,
            r: 0.022 + this._rand() * 0.018,
            life: 2.8,
          });
        }
      }

      for (let i = this.waterDrops.length - 1; i >= 0; i--) {
        const w = this.waterDrops[i];
        w.vy += GRAVITY_Y * dt;
        w.x += w.vx * dt;
        w.y += w.vy * dt;
        w.z += w.vz * dt;
        w.life -= dt;
        if (w.y <= 0.015) {
          w.y = 0.012;
          w.vy = 0;
          w.vx *= 0.86;
          w.vz *= 0.86;
          if (!w.stained && this.wetSpots.length < this.maxWetSpots) {
            w.stained = true;
            this.wetSpots.push({ x: w.x, z: w.z, r: 0.14 + this._rand() * 0.16, alpha: 0.42 });
          }
        }
        if (w.life <= 0) this.waterDrops.splice(i, 1);
      }
    }
  }

  _computeStats(jarPos, jarQuat) {
    let inside = 0;
    let outside = 0;
    let outsideDirt = 0;
    let outsideLeca = 0;
    let sumX = 0;
    let sumZ = 0;

    for (let i = 0; i < this.maxGrains; i++) {
      if (!this.active[i]) continue;
      if (this.insideJar[i]) {
        inside++;
        const loc = quatConjugateRotateVec(jarQuat, {
          x: this.px[i] - jarPos.x,
          y: this.py[i] - jarPos.y,
          z: this.pz[i] - jarPos.z,
        });
        sumX += loc.x;
        sumZ += loc.z;
      } else {
        outside++;
        if (this.kind[i] === GRAIN_LECA) outsideLeca++;
        else outsideDirt++;
      }
    }

    this.stats.activeCount = inside + outside;
    this.stats.insideCount = inside;
    this.stats.outsideCount = outside;
    this.stats.soilFillFrac = clamp(inside / Math.max(1, this.baseCount), 0, 1);
    this.stats.spilledDirtCount = outsideDirt;
    this.stats.spilledLecaCount = outsideLeca;
    this.stats.waterCount = this.waterDrops.length;
    this.stats.centerOfMassLocalX = inside > 0 ? sumX / inside : 0;
    this.stats.centerOfMassLocalZ = inside > 0 ? sumZ / inside : 0;
    return this.stats;
  }

  getStats() {
    return this.stats;
  }
}

/**
 * Generates exact interlocking curved bell-jar fracture shard specifications from
 * the jar's actual lathe profile (base, cylinder wall, curved shoulder, and neck).
 * Pure math (zero Three.js dependency) so headless physics & 3D renderer share 1 source of truth.
 */
export function buildExactShardSpecs(isMobile = false) {
  const tiers = isMobile
    ? [
        { y0: 0.08, y1: 0.72, n: 6 },
        { y0: 0.72, y1: 1.50, n: 6 },
        { y0: 1.50, y1: 2.22, n: 6 },
        { y0: 2.22, y1: 2.76, n: 6 },
      ]
    : [
        { y0: 0.08, y1: 0.72, n: 10 },
        { y0: 0.72, y1: 1.48, n: 10 },
        { y0: 1.48, y1: 2.20, n: 10 },
        { y0: 2.20, y1: 2.76, n: 10 },
      ];

  const specs = [];
  let idx = 0;
  for (let ti = 0; ti < tiers.length; ti++) {
    const t = tiers[ti];
    const stepA = (Math.PI * 2) / t.n;
    const stagger = (ti % 2) * stepA * 0.45;
    for (let k = 0; k < t.n; k++) {
      const a0 = k * stepA + stagger - stepA * 0.52;
      const a1 = (k + 1) * stepA + stagger - stepA * 0.48;
      const aMid = (a0 + a1) * 0.5;
      const yMid = (t.y0 + t.y1) * 0.5;
      const rMid = jarOuterRadiusAtY(yMid);
      // Tangent orientation facing outward (+Z local -> radial (sin, 0, cos) or (cos, 0, sin))
      const yaw = Math.PI * 0.5 - aMid;
      const hy = Math.sin(yaw * 0.5);
      const hw = Math.cos(yaw * 0.5);
      specs.push({
        id: idx++,
        tier: ti,
        a0,
        a1,
        aMid,
        y0: t.y0,
        y1: t.y1,
        yMid,
        rMid,
        localPos: {
          x: Math.cos(aMid) * rMid,
          y: yMid,
          z: Math.sin(aMid) * rMid,
        },
        localQuat: { x: 0, y: hy, z: 0, w: hw },
        halfW: Math.max(0.10, (a1 - a0) * 0.5 * rMid),
        halfH: (t.y1 - t.y0) * 0.5,
      });
    }
  }
  return specs;
}

