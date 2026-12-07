/**
 * Spatial 20x20 patch grid + Agent-Based Model (ABM) for:
 * - Springtails (Collembola): micro-decomposers chemotactically grazing mold with characteristic hops
 * - Dwarf White Isopods (Trichorhina tomentosa): macro-detritivores fragmenting leaf litter into frass
 *
 * Strictly conserves carbon across grazing, assimilation, frass excretion, respiration, reproduction, and death.
 */

const GRID_N = 20;
const JAR_FLOOR_RADIUS = 0.098; // active floor radius in meters (~9.8 cm)

function createRng(seed = 1337) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export class EcologySystem {
  constructor(seed = 42) {
    this.rng = createRng(seed);
    this.gridN = GRID_N;
    // Patch arrays (normalized densities 0..1)
    this.patchValid = new Uint8Array(GRID_N * GRID_N);
    this.patchMold = new Float32Array(GRID_N * GRID_N);
    this.patchLitter = new Float32Array(GRID_N * GRID_N);
    this.patchShade = new Float32Array(GRID_N * GRID_N);

    const validList = [];
    for (let j = 0; j < GRID_N; j++) {
      for (let i = 0; i < GRID_N; i++) {
        const nx = (i + 0.5) / GRID_N * 2 - 1;
        const nz = (j + 0.5) / GRID_N * 2 - 1;
        const r = Math.hypot(nx, nz);
        const idx = j * GRID_N + i;
        if (r <= 0.96) {
          this.patchValid[idx] = 1;
          validList.push(idx);
          // Rocks/driftwood cast shade in pockets
          this.patchShade[idx] = 0.25 + 0.7 * Math.max(0, Math.sin(nx * 3.1 + nz * 2.2));
        }
      }
    }
    this.validIndices = new Uint16Array(validList);

    this.springtails = [];
    this.isopods = [];
    this.nextId = 1;
  }

  /**
   * Initializes patch fields and agent populations from preset counts.
   */
  reset(springtailCount, isopodCount, moldC, litterC) {
    this.springtails = [];
    this.isopods = [];
    this.syncPatchesFromPools(moldC, litterC, 1.0);

    for (let i = 0; i < springtailCount; i++) {
      this.spawnAgent('springtail', 0.55 + this.rng() * 0.35);
    }
    for (let i = 0; i < isopodCount; i++) {
      this.spawnAgent('isopod', 0.55 + this.rng() * 0.35);
    }
  }

  spawnAgent(type, energyNorm = 0.7, xOpt = null, zOpt = null) {
    let x = xOpt;
    let z = zOpt;
    if (x === null || z === null) {
      const ang = this.rng() * Math.PI * 2;
      const rad = Math.sqrt(this.rng()) * JAR_FLOOR_RADIUS * 0.88;
      x = Math.cos(ang) * rad;
      z = Math.sin(ang) * rad;
    }

    // Springtail individual mass ~ 0.00018 g C; Isopod ~ 0.0022 g C
    const baseMassC = type === 'springtail' ? 0.00018 : 0.0022;
    const agent = {
      id: this.nextId++,
      type,
      x,
      z,
      heading: this.rng() * Math.PI * 2,
      energy: energyNorm, // 0..1.4 (reproduces > 1.15)
      massC: baseMassC * (0.85 + this.rng() * 0.3),
      ageSec: this.rng() * 86400 * 6,
      jumpHeight: 0,
      jumpVel: 0,
      phase: this.rng() * Math.PI * 2,
    };

    if (type === 'springtail') {
      if (this.springtails.length < 220) this.springtails.push(agent);
    } else {
      if (this.isopods.length < 48) this.isopods.push(agent);
    }
  }

  addAgents(type, count) {
    for (let i = 0; i < count; i++) {
      this.spawnAgent(type, 0.75 + this.rng() * 0.25);
    }
  }

  /**
   * Keeps spatial patch mold & litter totals calibrated to global biogeochemical pools
   * while preserving organic spatial heterogeneity (blooms on damp shaded pockets).
   */
  syncPatchesFromPools(moldC, litterC, blend = 0.25) {
    const indices = this.validIndices;
    const validCount = indices.length;
    let sumMold = 0;
    let sumLitter = 0;

    for (let k = 0; k < validCount; k++) {
      const idx = indices[k];
      sumMold += this.patchMold[idx];
      sumLitter += this.patchLitter[idx];
    }

    const avgMoldTarget = moldC / validCount;
    const avgLitterTarget = litterC / validCount;

    if (sumMold <= 1e-9 || sumLitter <= 1e-9) {
      for (let k = 0; k < validCount; k++) {
        const idx = indices[k];
        if (sumMold <= 1e-9) {
          this.patchMold[idx] = avgMoldTarget * (0.4 + 1.2 * this.patchShade[idx]);
        } else {
          const target = 0.3 * avgMoldTarget + (0.7 * moldC / sumMold) * this.patchMold[idx];
          this.patchMold[idx] += (target - this.patchMold[idx]) * blend;
        }
        if (sumLitter <= 1e-9) {
          this.patchLitter[idx] = avgLitterTarget * (0.5 + this.rng());
        } else {
          const target = 0.35 * avgLitterTarget + (0.65 * litterC / sumLitter) * this.patchLitter[idx];
          this.patchLitter[idx] += (target - this.patchLitter[idx]) * blend;
        }
      }
      return;
    }

    const moldBase = 0.3 * avgMoldTarget;
    const moldScale = (0.7 * moldC) / sumMold;
    const litBase = 0.35 * avgLitterTarget;
    const litScale = (0.65 * litterC) / sumLitter;

    if (blend === 1.0) {
      for (let k = 0; k < validCount; k++) {
        const idx = indices[k];
        this.patchMold[idx] = moldBase + moldScale * this.patchMold[idx];
        this.patchLitter[idx] = litBase + litScale * this.patchLitter[idx];
      }
    } else {
      for (let k = 0; k < validCount; k++) {
        const idx = indices[k];
        this.patchMold[idx] += (moldBase + moldScale * this.patchMold[idx] - this.patchMold[idx]) * blend;
        this.patchLitter[idx] += (litBase + litScale * this.patchLitter[idx] - this.patchLitter[idx]) * blend;
      }
    }
  }

  coordToPatch(x, z) {
    const i = Math.max(0, Math.min(GRID_N - 1, Math.floor(((x / JAR_FLOOR_RADIUS) * 0.5 + 0.5) * GRID_N)));
    const j = Math.max(0, Math.min(GRID_N - 1, Math.floor(((z / JAR_FLOOR_RADIUS) * 0.5 + 0.5) * GRID_N)));
    return j * GRID_N + i;
  }

  totalFaunaCarbonG() {
    let total = 0;
    for (let i = 0; i < this.springtails.length; i++) total += this.springtails[i].massC;
    for (let i = 0; i < this.isopods.length; i++) total += this.isopods[i].massC;
    return total;
  }

  /**
   * Startles Collembola springtails into furcula hops when the jar receives a physical tap or shake.
   */
  startleSpringtails(intensity = 1.0) {
    const frac = Math.max(0.2, Math.min(0.9, 0.35 + intensity * 0.5));
    const amp = Math.max(0.3, Math.min(1.6, intensity));
    for (let i = 0; i < this.springtails.length; i++) {
      if (this.rng() > frac) continue;
      const a = this.springtails[i];
      a.jumpVel = Math.max(a.jumpVel, 0.12 + this.rng() * 0.14 * amp);
      a.jumpHeight = Math.max(a.jumpHeight, 0.004 + this.rng() * 0.012 * amp);
      a.heading += (this.rng() - 0.5) * 2.4;
    }
  }

  /**
   * Advances spatial movement, chemotaxis, grazing, fragmentation, respiration,
   * reproduction, and mortality over dtSec.
   */
  step(state, solar, dtSec) {
    const { moldC, litterC, relativeHumidityPct, airTempC } = state;
    // Exact 1.0 sync ensures sum(patchMold) === moldC and sum(patchLitter) === litterC
    this.syncPatchesFromPools(moldC, litterC, 1.0);

    const rhStress = relativeHumidityPct < 60 ? (60 - relativeHumidityPct) / 60 : 0;
    const tempRate = Math.pow(1.85, (airTempC - 20) / 10);

    let moldGrazedG = 0;
    let litterConsumedG = 0;
    let frassToSomG = 0;
    let faunaRespiredG = 0;
    let faunaDeathToSomG = 0;

    // 1. Step Springtails (Collembola) — mold grazers
    const moveDt = Math.min(dtSec, 8.0); // cap visual stride per physics substep
    const springtailSpeed = 0.0085; // m/s crawling
    const newSpringtails = [];

    for (let k = this.springtails.length - 1; k >= 0; k--) {
      const a = this.springtails[k];
      a.ageSec += dtSec;
      a.phase += moveDt * 5.0;

      // Chemotaxis toward higher local mold patch
      const idx = this.coordToPatch(a.x, a.z);
      const localMold = this.patchMold[idx];
      if (this.rng() < 0.35) {
        // Sample ahead vs side
        const probeAng = a.heading + (this.rng() - 0.5) * 1.4;
        const px = a.x + Math.cos(probeAng) * 0.012;
        const pz = a.z + Math.sin(probeAng) * 0.012;
        if (Math.hypot(px, pz) < JAR_FLOOR_RADIUS * 0.92) {
          const pIdx = this.coordToPatch(px, pz);
          if (this.patchMold[pIdx] > localMold) a.heading = probeAng;
          else a.heading += (this.rng() - 0.5) * 0.9;
        }
      } else {
        a.heading += (this.rng() - 0.5) * 0.6;
      }

      // Parabolic furcula jump when disturbed or high mold excitement
      if (a.jumpHeight <= 0 && this.rng() < 0.004 * moveDt) {
        a.jumpVel = 0.14 + this.rng() * 0.08;
        a.heading += (this.rng() - 0.5) * 1.8;
      }
      if (a.jumpHeight > 0 || a.jumpVel > 0) {
        const hopDt = Math.min(moveDt, 0.05);
        a.jumpHeight += a.jumpVel * hopDt;
        a.jumpVel -= 1.4 * hopDt;
        if (a.jumpHeight <= 0) {
          a.jumpHeight = 0;
          a.jumpVel = 0;
        }
      }

      // Move & keep inside circular jar wall
      const speedMult = a.jumpHeight > 0 ? 3.2 : 1.0;
      const nx = a.x + Math.cos(a.heading) * springtailSpeed * speedMult * moveDt * 0.35;
      const nz = a.z + Math.sin(a.heading) * springtailSpeed * speedMult * moveDt * 0.35;
      const r = Math.hypot(nx, nz);
      if (r < JAR_FLOOR_RADIUS * 0.92) {
        a.x = nx;
        a.z = nz;
      } else {
        a.heading += Math.PI * 0.75 + (this.rng() - 0.5) * 0.5;
      }

      // Grazing on patch mold + trace biofilm on damp litter
      const curIdx = this.coordToPatch(a.x, a.z);
      const availMold = this.patchMold[curIdx];
      const availLitterPatch = this.patchLitter[curIdx];
      const maxDemandG = a.massC * 1.4e-5 * tempRate * dtSec;
      const moldAvailability = availMold / (availMold + 0.00025);
      const eatenMoldG = Math.min(availMold * 0.45, maxDemandG * moldAvailability * (1.25 - 0.4 * Math.min(1, a.energy)));
      // When visible mold is scarce, springtails nibble microscopic fungal biofilm on litter
      const biofilmDemandG = Math.max(0, maxDemandG * 0.09 - eatenMoldG * 0.4);
      const eatenBiofilmG = Math.min(availLitterPatch * 0.03, biofilmDemandG * (availLitterPatch / (availLitterPatch + 0.006)));
      this.patchMold[curIdx] -= eatenMoldG;
      this.patchLitter[curIdx] -= eatenBiofilmG;
      moldGrazedG += eatenMoldG;
      litterConsumedG += eatenBiofilmG;
      const eatenG = eatenMoldG + eatenBiofilmG;

      // Partition eaten C: 34% assimilation, 38% frass, 28% SDA respiration
      const assimG = eatenG * 0.34;
      const frassG = eatenG * 0.38;
      const respFromFoodG = eatenG * 0.28;
      frassToSomG += frassG;

      // Basal metabolism (scaled by temperature + desiccation stress), bounded so massC stays >= 0.00004 without inventing C
      const maxLoss = Math.max(0, a.massC + assimG - 0.00004);
      const basalMetabG = Math.min(maxLoss, a.massC * 1.8e-7 * tempRate * (1 + rhStress * 3.0) * dtSec);
      const netMassDelta = assimG - basalMetabG;
      a.massC = a.massC + netMassDelta;
      a.energy = Math.max(0, Math.min(1.4, a.energy + (netMassDelta / 0.00018) * 1.8));
      faunaRespiredG += respFromFoodG + basalMetabG;

      // Food-regulated carrying capacity (blooms up to 190 during mold outbreak, settles ~30-55 in steady litter)
      const sprCap = Math.min(190, Math.round(16 + moldC * 450 + litterC * 6));
      if (a.energy > 1.08 && this.springtails.length + newSpringtails.length < sprCap) {
        const childMass = a.massC * 0.44;
        a.massC -= childMass;
        a.energy *= 0.55;
        newSpringtails.push({
          id: this.nextId++,
          type: 'springtail',
          x: a.x + (this.rng() - 0.5) * 0.006,
          z: a.z + (this.rng() - 0.5) * 0.006,
          heading: this.rng() * Math.PI * 2,
          energy: 0.65,
          massC: childMass,
          ageSec: 0,
          jumpHeight: 0,
          jumpVel: 0,
          phase: this.rng() * Math.PI * 2,
        });
      }

      // Mortality (starvation, desiccation, or old age > 42 days)
      const dieProb =
        (a.energy <= 0.06 ? 0.00045 * dtSec : 0) +
        (rhStress > 0.25 ? 0.00018 * rhStress * dtSec : 0) +
        (a.ageSec > 86400 * 42 ? 0.00004 * dtSec : 0);

      if (this.springtails.length > 4 && this.rng() < Math.min(0.35, dieProb)) {
        faunaDeathToSomG += a.massC;
        this.springtails.splice(k, 1);
      }
    }
    for (let i = 0; i < newSpringtails.length; i++) {
      this.springtails.push(newSpringtails[i]);
    }

    // 2. Step Dwarf White Isopods (Trichorhina tomentosa) — leaf litter fragmenters
    const isopodSpeed = 0.0052;
    const newIsopods = [];

    for (let k = this.isopods.length - 1; k >= 0; k--) {
      const iso = this.isopods[k];
      iso.ageSec += dtSec;
      iso.phase += moveDt * 3.5;

      const idx = this.coordToPatch(iso.x, iso.z);
      // Isopods seek shade during bright noon light, otherwise forage for litter
      if (this.rng() < 0.28) {
        const probeAng = iso.heading + (this.rng() - 0.5) * 1.2;
        const px = iso.x + Math.cos(probeAng) * 0.015;
        const pz = iso.z + Math.sin(probeAng) * 0.015;
        if (Math.hypot(px, pz) < JAR_FLOOR_RADIUS * 0.90) {
          const pIdx = this.coordToPatch(px, pz);
          const curScore =
            this.patchLitter[idx] + (solar.isDaylight ? this.patchShade[idx] * 0.02 : 0);
          const nextScore =
            this.patchLitter[pIdx] + (solar.isDaylight ? this.patchShade[pIdx] * 0.02 : 0);
          if (nextScore > curScore) iso.heading = probeAng;
          else iso.heading += (this.rng() - 0.5) * 0.7;
        }
      } else {
        iso.heading += (this.rng() - 0.5) * 0.35;
      }

      const nx = iso.x + Math.cos(iso.heading) * isopodSpeed * moveDt * 0.32;
      const nz = iso.z + Math.sin(iso.heading) * isopodSpeed * moveDt * 0.32;
      if (Math.hypot(nx, nz) < JAR_FLOOR_RADIUS * 0.90) {
        iso.x = nx;
        iso.z = nz;
      } else {
        iso.heading += Math.PI * 0.78 + (this.rng() - 0.5) * 0.5;
      }

      // Fragment & consume dead leaf litter (high frass production enriches soil!)
      const curIdx = this.coordToPatch(iso.x, iso.z);
      const availLitter = this.patchLitter[curIdx];
      const maxDemandG = iso.massC * 8.5e-7 * tempRate * dtSec;
      const litAvail = availLitter / (availLitter + 0.008);
      const eatenG = Math.min(availLitter * 0.35, maxDemandG * litAvail * (1.2 - 0.35 * Math.min(1, iso.energy)));
      this.patchLitter[curIdx] -= eatenG;
      litterConsumedG += eatenG;

      // Isopods assimilate ~36%, excrete ~46% as nutrient-rich frass, respire ~18%
      const assimG = eatenG * 0.36;
      const frassG = eatenG * 0.46;
      const respFoodG = eatenG * 0.18;
      frassToSomG += frassG;

      const maxLossIso = Math.max(0, iso.massC + assimG - 0.0005);
      const basalMetabG = Math.min(maxLossIso, iso.massC * 1.25e-7 * tempRate * (1 + rhStress * 2.5) * dtSec);
      const netMassDelta = assimG - basalMetabG;
      iso.massC = iso.massC + netMassDelta;
      iso.energy = Math.max(0, Math.min(1.4, iso.energy + (netMassDelta / 0.0022) * 2.2));
      faunaRespiredG += respFoodG + basalMetabG;

      // Food-regulated carrying capacity (~4..24 isopods depending on leaf litter reserve)
      const isoCap = Math.min(26, Math.round(3 + litterC * 2.6));
      if (iso.energy > 1.12 && this.isopods.length + newIsopods.length < isoCap && litterC > 0.6) {
        const childMass = iso.massC * 0.40;
        iso.massC -= childMass;
        iso.energy *= 0.55;
        newIsopods.push({
          id: this.nextId++,
          type: 'isopod',
          x: iso.x + (this.rng() - 0.5) * 0.008,
          z: iso.z + (this.rng() - 0.5) * 0.008,
          heading: this.rng() * Math.PI * 2,
          energy: 0.65,
          massC: childMass,
          ageSec: 0,
          jumpHeight: 0,
          jumpVel: 0,
          phase: this.rng() * Math.PI * 2,
        });
      }

      const dieProb =
        (iso.energy <= 0.08 ? 0.0003 * dtSec : 0) +
        (rhStress > 0.3 ? 0.00015 * rhStress * dtSec : 0) +
        (iso.ageSec > 86400 * 90 ? 0.00003 * dtSec : 0);

      if (this.isopods.length > 2 && this.rng() < Math.min(0.35, dieProb)) {
        faunaDeathToSomG += iso.massC;
        this.isopods.splice(k, 1);
      }
    }
    for (let i = 0; i < newIsopods.length; i++) {
      this.isopods.push(newIsopods[i]);
    }

    return {
      moldGrazedG,
      litterConsumedG,
      frassToSomG,
      faunaRespiredG,
      faunaDeathToSomG,
      springtailCount: this.springtails.length,
      isopodCount: this.isopods.length,
      faunaCarbonG: this.totalFaunaCarbonG(),
    };
  }
}
