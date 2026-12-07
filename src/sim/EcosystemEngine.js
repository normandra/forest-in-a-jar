import { JAR_GEOMETRY, PHYSICS, SCENARIO_PRESETS } from './constants.js';
import { computeSolarForcing, stepThermodynamics } from './thermodynamics.js';
import { computeLayerThetaEff, computeSoilHydraulics, initSoilLayers, saturationVaporPressurePa, stepHydrology, vaporMassFromPressureG } from './hydrology.js';
import { evaluatePhotosynthesis, stepBiogeochemistry } from './biogeochemistry.js';
import { EcologySystem } from './ecology.js';

const HISTORY_CAPACITY = 240;

/**
 * Coupled EcosystemEngine orchestrating Thermodynamics, Hydrology,
 * FvCB Biogeochemistry, and Spatial Agent-Based Microfauna Ecology.
 */
export class EcosystemEngine {
  constructor(presetId = 'balanced', skipPrewarm = false) {
    this.ecology = new EcologySystem(2026);
    this.history = [];
    this._historyAccumSec = 0;
    this.loadPreset(presetId, skipPrewarm);
  }

  loadPreset(presetId = 'balanced', skipPrewarm = false) {
    const p = SCENARIO_PRESETS[presetId] || SCENARIO_PRESETS.balanced;
    const airCarbonG = (p.co2Ppm * 1e-6) * JAR_GEOMETRY.airMolesTotal * PHYSICS.M_CARBON;
    const o2Moles = (p.o2Pct / 100.0) * JAR_GEOMETRY.airMolesTotal;

    this.ecology.reset(p.springtails, p.isopods, p.moldC, p.litterC);
    const faunaCarbonG = this.ecology.totalFaunaCarbonG();

    const hydraulics = computeSoilHydraulics(p.soilWaterG);
    const waterVaporG = p.waterVaporG || vaporMassFromPressureG(
      saturationVaporPressurePa(p.ambientTempC) * 0.91,
      p.ambientTempC
    );

    this.state = {
      presetId: p.id,
      presetName: p.name,
      sealed: p.sealed,
      elapsedSimSec: 0,
      dayCount: 0,
      hourOfDay: p.hourOfDay,
      timeScale: 1, // default 1x, user can crank to 100,000x

      // External forcing controls
      ambientTempC: p.ambientTempC,
      ambientHumidityPct: p.ambientHumidityPct,
      lightIntensityScale: p.lightIntensityScale,
      growLightMode: p.growLightMode,

      // Thermal state
      roomTempC: p.ambientTempC,
      airTempC: p.ambientTempC + 0.6,
      soilTempC: p.ambientTempC - 0.3,
      leafTempC: p.ambientTempC + 0.7,
      glassSunTempC: p.ambientTempC + 0.2,
      glassShadeTempC: p.ambientTempC - 0.5,
      glassMeanTempC: p.ambientTempC - 0.15,
      solarCaptureW: 0,
      parUmolM2S: 0,
      sunElevationRad: 0.5,
      sunAzimuthRad: 0,
      isDaylight: true,

      // Water state (grams)
      waterVaporG,
      condensateG: p.condensateG,
      mossWaterG: p.mossWaterG,
      soilWaterG: p.soilWaterG,
      soilLayerWaterG: initSoilLayers(p.soilWaterG),
      soilLayerThetaEff: computeLayerThetaEff(initSoilLayers(p.soilWaterG)),
      drainageWaterG: p.drainageWaterG,
      relativeHumidityPct: 88,
      dewPointC: p.ambientTempC - 1.5,
      vpdKPa: 0.25,
      soilTheta: hydraulics.theta,
      soilThetaEff: hydraulics.thetaEff,
      soilMatricPotentialM: hydraulics.psiM,
      waterStressBeta: hydraulics.waterStressBeta,
      waterTableHeightFrac: Math.min(1, p.drainageWaterG / 255),
      evaporationRateGPerS: 0,
      transpirationRateGPerS: 0,
      condensationRateGPerS: 0,
      sunWallCondRateGPerS: 0,
      shadeWallCondRateGPerS: 0,
      runoffRateGPerS: 0,

      // Carbon, Oxygen, Nitrogen, Biology
      airCarbonG,
      co2Ppm: p.co2Ppm,
      o2Moles,
      o2Pct: p.o2Pct,
      fittoniaC: p.fittoniaC,
      fernC: p.fernC,
      mossC: p.mossC,
      vineC: p.vineC,
      litterC: p.litterC,
      soilOrganicC: p.soilOrganicC,
      moldC: p.moldC,
      myceliumC: p.myceliumC,
      soilMicrobeC: p.soilMicrobeC,
      faunaCarbonG,
      nitrateN: p.nitrateN,
      ammoniumN: p.ammoniumN,
      toxins: p.toxins,
      turgor: hydraulics.waterStressBeta * 0.95,
      chlorophyllHealth: 0.94,
      netCarbonFluxGPerS: 0,
      grossPppGPerDay: 0,
      ecoRespGPerDay: 0,

      // Microfauna counts
      springtailCount: p.springtails,
      isopodCount: p.isopods,
    };

    // Baseline totals for strict mass-balance verification
    this.initialWaterG = this.getTotalWaterG();
    this.initialCarbonG = this.getTotalCarbonG();
    this.cumulativeVentWaterG = 0;
    this.cumulativeVentCarbonG = 0;
    this.cumulativeAddedWaterG = 0;
    this.cumulativeAddedCarbonG = 0;

    this.history = [];
    this._historyAccumSec = 0;
    // Pre-populate 24h of diurnal telemetry charts via an isolated shadow copy so t=0 initial state & mass baseline stay exact!
    if (!skipPrewarm) {
      const shadow = new EcosystemEngine(p.id, true);
      shadow.advanceSeconds(86400);
      this.history = shadow.history.map((pt) => ({ ...pt, day: pt.day - 1.0 }));
      this.advanceSeconds(1.0);
    } else {
      // Perform one tiny zero-impact diagnostics refresh
      this.advanceSeconds(1.0);
      this._recordHistorySample();
    }
  }

  getTotalWaterG() {
    const s = this.state;
    return s.waterVaporG + s.condensateG + s.mossWaterG + s.soilWaterG + s.drainageWaterG;
  }

  getTotalCarbonG() {
    const s = this.state;
    return (
      s.airCarbonG +
      s.fittoniaC +
      s.fernC +
      s.mossC +
      s.vineC +
      s.litterC +
      s.soilOrganicC +
      s.moldC +
      s.myceliumC +
      s.soilMicrobeC +
      s.faunaCarbonG
    );
  }

  /**
   * Verifies exact mass balance accounting (returns residuals in grams).
   */
  checkMassBalance() {
    const expectedWater = this.initialWaterG + this.cumulativeVentWaterG + this.cumulativeAddedWaterG;
    const expectedCarbon = this.initialCarbonG + this.cumulativeVentCarbonG + this.cumulativeAddedCarbonG;
    const currentWater = this.getTotalWaterG();
    const currentCarbon = this.getTotalCarbonG();

    return {
      waterCurrentG: currentWater,
      waterExpectedG: expectedWater,
      waterResidualG: currentWater - expectedWater,
      carbonCurrentG: currentCarbon,
      carbonExpectedG: expectedCarbon,
      carbonResidualG: currentCarbon - expectedCarbon,
      carbonRelativeError: Math.abs(currentCarbon - expectedCarbon) / Math.max(1e-6, expectedCarbon),
    };
  }

  /**
   * Advances simulation by real-time frame delta * current timeScale.
   */
  step(dtRealSec) {
    const clampedReal = Math.min(0.05, Math.max(0, dtRealSec));
    const dtSim = clampedReal * this.state.timeScale;
    if (dtSim <= 0) return;
    this.advanceSeconds(dtSim);
  }

  /**
   * Advances simulation by an exact number of simulated seconds using sub-stepping
   * for unconditional stability across 1x .. 100,000x speeds.
   */
  advanceSeconds(totalSimSec) {
    const maxSubStepSec = 120.0;
    let remaining = totalSimSec;

    while (remaining > 1e-6) {
      const dt = Math.min(remaining, maxSubStepSec);
      this._subStep(dt);
      remaining -= dt;
    }
  }

  _subStep(dtSec) {
    const s = this.state;
    s.elapsedSimSec += dtSec;
    s.hourOfDay = (s.hourOfDay + dtSec / 3600.0) % 24.0;
    s.dayCount = s.elapsedSimSec / 86400.0;

    // 1. Solar forcing
    const solar = computeSolarForcing(s.hourOfDay, s.lightIntensityScale, s.growLightMode);
    s.parUmolM2S = solar.parUmolM2S;
    s.sunElevationRad = solar.sunElevationRad;
    s.sunAzimuthRad = solar.sunAzimuthRad;
    s.isDaylight = solar.isDaylight;

    // 2. Evaluate FvCB photosynthesis + Medlyn stomatal conductance
    const photo = evaluatePhotosynthesis(s, solar);

    // 3. Thermodynamics (Air, Soil, Leaf, Sun/Shade Glass temperatures)
    const thermoRes = stepThermodynamics(s, solar, dtSec);
    Object.assign(s, thermoRes);

    // 4. Hydrology (van Genuchten-Mualem + ET + condensation + runoff)
    const hydroRes = stepHydrology(s, photo, dtSec);
    this.cumulativeVentWaterG += hydroRes.ventWaterDeltaG;
    Object.assign(s, hydroRes);

    // 5. Spatial Ecology & Microfauna ABM
    const ecoRes = this.ecology.step(s, solar, dtSec);
    s.faunaCarbonG = ecoRes.faunaCarbonG;
    s.springtailCount = ecoRes.springtailCount;
    s.isopodCount = ecoRes.isopodCount;

    // 6. Biogeochemistry (FvCB carbon balance, litter, mold, N cycle, turgor)
    const bioRes = stepBiogeochemistry(s, photo, ecoRes, dtSec);
    this.cumulativeVentCarbonG += bioRes.ventCarbonDeltaG;
    Object.assign(s, bioRes);

    // 7. Record telemetry sample every 15 simulated minutes (900 s)
    this._historyAccumSec += dtSec;
    if (this._historyAccumSec >= 900) {
      this._historyAccumSec %= 900;
      this._recordHistorySample();
    }
  }

  _recordHistorySample() {
    const s = this.state;
    this.history.push({
      day: s.dayCount,
      hour: s.hourOfDay,
      co2Ppm: s.co2Ppm,
      o2Pct: s.o2Pct,
      rhPct: s.relativeHumidityPct,
      dewPointC: s.dewPointC,
      airTempC: s.airTempC,
      soilThetaPct: s.soilTheta * 100,
      condensateG: s.condensateG,
      moldC: s.moldC,
      springtails: s.springtailCount,
      isopods: s.isopodCount,
      plantC: s.fittoniaC + s.fernC + s.mossC + s.vineC,
      litterC: s.litterC,
      nitrateN: s.nitrateN,
      turgor: s.turgor,
    });
    if (this.history.length > HISTORY_CAPACITY) {
      this.history.shift();
    }
  }

  // --- Interactive Laboratory Interventions ---

  toggleLid(forceState = null) {
    this.state.sealed = forceState === null ? !this.state.sealed : Boolean(forceState);
    return this.state.sealed;
  }

  mist(waterGrams = 18.0) {
    // Misting deposits fine droplets on moss, foliage/air, and directly wets surface fine-dirt crust (layer 0)
    const toMoss = waterGrams * 0.55;
    const toSoil = waterGrams * 0.38;
    const toCondensate = waterGrams * 0.07;
    this.state.mossWaterG += toMoss;
    this.state.soilWaterG += toSoil;
    if (this.state.soilLayerWaterG) {
      this.state.soilLayerWaterG[0] += toSoil;
      this.state.soilLayerThetaEff = computeLayerThetaEff(this.state.soilLayerWaterG);
    }
    this.state.condensateG += toCondensate;
    this.cumulativeAddedWaterG += waterGrams;
  }

  addSpringtails(count = 15) {
    const before = this.ecology.totalFaunaCarbonG();
    this.ecology.addAgents('springtail', count);
    const after = this.ecology.totalFaunaCarbonG();
    this.state.faunaCarbonG = after;
    this.state.springtailCount = this.ecology.springtails.length;
    this.cumulativeAddedCarbonG += after - before;
  }

  addIsopods(count = 4) {
    const before = this.ecology.totalFaunaCarbonG();
    this.ecology.addAgents('isopod', count);
    const after = this.ecology.totalFaunaCarbonG();
    this.state.faunaCarbonG = after;
    this.state.isopodCount = this.ecology.isopods.length;
    this.cumulativeAddedCarbonG += after - before;
  }

  addLeafLitter(gramsC = 1.5) {
    this.state.litterC += gramsC;
    this.cumulativeAddedCarbonG += gramsC;
  }

  setTimeScale(scale) {
    this.state.timeScale = Math.max(0, Math.min(100000, scale));
  }

  setEnvironment({ ambientTempC, lightIntensityScale, growLightMode, ambientHumidityPct }) {
    if (ambientTempC !== undefined) this.state.ambientTempC = ambientTempC;
    if (lightIntensityScale !== undefined) this.state.lightIntensityScale = lightIntensityScale;
    if (growLightMode !== undefined) this.state.growLightMode = growLightMode;
    if (ambientHumidityPct !== undefined) this.state.ambientHumidityPct = ambientHumidityPct;
  }
}
