import { JAR_GEOMETRY, PHYSICS, SOIL_HYDRAULICS } from './constants.js';

/**
 * Magnus-Tetens saturation vapor pressure (Pa) for temperature T (deg C).
 */
export function saturationVaporPressurePa(tempC) {
  return 610.78 * Math.exp((17.27 * tempC) / (tempC + 237.3));
}

/**
 * Dew point temperature (deg C) from actual vapor pressure e_a (Pa).
 */
export function dewPointFromVaporPressureC(vaporPressurePa) {
  const e = Math.max(10.0, vaporPressurePa);
  const lnRatio = Math.log(e / 610.78);
  return (237.3 * lnRatio) / (17.27 - lnRatio);
}

/**
 * Headspace vapor pressure (Pa) from water vapor mass (g), volume (m^3), and air temperature (C).
 */
export function vaporPressureFromMassPa(vaporMassG, tempC) {
  const massKg = Math.max(0, vaporMassG) * 1e-3;
  const tempK = tempC + 273.15;
  return (massKg * PHYSICS.R_VAPOR * tempK) / JAR_GEOMETRY.headspaceVolumeM3;
}

/**
 * Water vapor mass (g) from vapor pressure (Pa) and air temperature (C).
 */
export function vaporMassFromPressureG(vaporPressurePa, tempC) {
  const tempK = tempC + 273.15;
  const massKg = (Math.max(0, vaporPressurePa) * JAR_GEOMETRY.headspaceVolumeM3) / (PHYSICS.R_VAPOR * tempK);
  return massKg * 1e3;
}

/**
 * van Genuchten (1980) soil water retention curve & Mualem (1976) hydraulic conductivity.
 * Given soilWaterG (grams in SOIL_HYDRAULICS.soilVolumeM3), returns:
 * - theta: volumetric water content (m^3/m^3)
 * - thetaEff: effective saturation (0..1)
 * - psiM: matric potential head (meters, <= 0; -10 m = -100 kPa)
 * - kUnsatMPerS: unsaturated hydraulic conductivity (m/s)
 * - waterStressBeta: 0..1 stomatal/physiological availability factor
 */
export function computeSoilHydraulics(soilWaterG) {
  const {
    soilVolumeM3,
    thetaR,
    thetaS,
    alphaPerM,
    n,
    m,
    kSatMPerS,
    poreConnectivityL,
    psiCritM,
    psiWiltingM,
  } = SOIL_HYDRAULICS;

  // 1 g water = 1e-6 m^3
  const thetaRaw = (soilWaterG * 1e-6) / soilVolumeM3;
  const theta = Math.min(thetaS, Math.max(thetaR + 1e-4, thetaRaw));
  const thetaEff = Math.min(0.9995, Math.max(0.001, (theta - thetaR) / (thetaS - thetaR)));

  // Invert van Genuchten: psi = -(1/alpha) * (Theta^(-1/m) - 1)^(1/n)
  const invTerm = Math.pow(thetaEff, -1 / m) - 1;
  const psiM = -(1 / alphaPerM) * Math.pow(Math.max(0, invTerm), 1 / n);

  // Mualem unsaturated hydraulic conductivity K(Theta)
  const bracket = 1 - Math.pow(1 - Math.pow(thetaEff, 1 / m), m);
  const kUnsatMPerS = kSatMPerS * Math.pow(thetaEff, poreConnectivityL) * bracket * bracket;

  // Smooth logistic water-stress factor beta(psi) between psiCrit and psiWilting
  let waterStressBeta = 1.0;
  if (psiM < psiCritM) {
    const ratio = (psiM - psiCritM) / (psiWiltingM - psiCritM); // 0 at crit, 1 at wilting
    waterStressBeta = Math.max(0.02, Math.min(1.0, 1.0 - Math.pow(ratio, 0.72)));
  }

  return {
    theta,
    thetaEff,
    psiM,
    kUnsatMPerS,
    waterStressBeta,
  };
}

const LAYER_WEIGHTS = [0.08, 0.14, 0.18, 0.20, 0.20, 0.20];
const _tmpLayerTheta = new Float64Array(6);

export function initSoilLayers(soilWaterG) {
  const out = new Float64Array(6);
  for (let k = 0; k < 6; k++) out[k] = soilWaterG * LAYER_WEIGHTS[k];
  return out;
}

export function computeLayerThetaEff(layerWaterG, outOpt = null) {
  const { soilVolumeM3, thetaR, thetaS } = SOIL_HYDRAULICS;
  const invSpan = 1.0 / (thetaS - thetaR);
  const out = outOpt || new Float64Array(6);
  for (let k = 0; k < 6; k++) {
    const volK = soilVolumeM3 * LAYER_WEIGHTS[k];
    const thetaK = (layerWaterG[k] * 1e-6) / volK;
    const norm = (thetaK - thetaR) * invSpan;
    out[k] = norm < 0 ? 0 : norm > 1 ? 1 : norm;
  }
  return out;
}

/**
 * Steps the strictly mass-conserving closed-loop water cycle:
 * Pools (in grams):
 *   waterVaporG, condensateG, mossWaterG, soilWaterG (distributed across 6 Richards layers), drainageWaterG
 * Returns updated pools + diagnostic fluxes.
 */
export function stepHydrology(state, biochemHydro, dtSec) {
  const {
    sealed,
    airTempC,
    soilTempC,
    leafTempC,
    glassSunTempC,
    glassShadeTempC,
    ambientTempC,
    ambientHumidityPct,
    soilWaterG,
    soilLayerWaterG,
    drainageWaterG,
    mossWaterG,
    waterVaporG,
    condensateG,
    mossC,
  } = state;

  const layers = soilLayerWaterG && soilLayerWaterG.length === 6
    ? soilLayerWaterG
    : initSoilLayers(soilWaterG);

  const hydraulics = computeSoilHydraulics(soilWaterG);
  const eSatAir = saturationVaporPressurePa(airTempC);
  const eAir = vaporPressureFromMassPa(waterVaporG, airTempC);
  const rhPct = Math.min(100, Math.max(1, (eAir / eSatAir) * 100));
  const dewPointC = dewPointFromVaporPressureC(eAir);
  const vpdKPa = Math.max(0.01, (saturationVaporPressurePa(leafTempC) - eAir) / 1000.0);

  // 1. Subsurface 1D Darcy-Richards redistribution: Soil <-> LECA Drainage layer
  const lecaMaxWaterG = SOIL_HYDRAULICS.drainageVolumeM3 * SOIL_HYDRAULICS.lecaPorosity * 1e6; // ~255 g
  const soilMaxWaterG = SOIL_HYDRAULICS.soilVolumeM3 * SOIL_HYDRAULICS.thetaS * 1e6; // ~812 g
  const soilFieldCapG = SOIL_HYDRAULICS.soilVolumeM3 * 0.34 * 1e6; // ~493 g field capacity

  let soilDrainFluxG = 0; // positive = soil -> drainage LECA
  if (soilWaterG > soilFieldCapG) {
    // Gravitational percolation scaled by unsaturated conductivity
    const excessG = soilWaterG - soilFieldCapG;
    const drainRatePerS = (hydraulics.kUnsatMPerS / 0.04) * 0.25;
    soilDrainFluxG = Math.min(excessG * 0.5, lecaMaxWaterG - drainageWaterG, excessG * (1 - Math.exp(-drainRatePerS * dtSec)));
  } else if (drainageWaterG > 2.0 && soilWaterG < soilFieldCapG * 0.92) {
    // Capillary wicking upward from LECA reservoir into dry soil
    const deficitFrac = (soilFieldCapG - soilWaterG) / soilFieldCapG;
    const wickRatePerS = 0.00018 * deficitFrac * (hydraulics.thetaEff + 0.15);
    const wickG = Math.min(drainageWaterG - 1.0, (soilMaxWaterG - soilWaterG) * 0.4, drainageWaterG * (1 - Math.exp(-wickRatePerS * dtSec)));
    soilDrainFluxG = -wickG;
  }

  let nextSoilWaterG = soilWaterG - soilDrainFluxG;
  let nextDrainageWaterG = drainageWaterG + soilDrainFluxG;

  // 2. Surface moss hydration exchange with upper soil layer
  const mossCapG = Math.max(25, mossC * 12.0); // ~75 g max
  const mossTargetG = mossCapG * Math.min(0.98, hydraulics.thetaEff * 1.15);
  let soilToMossG = 0;
  if (mossWaterG > mossCapG) {
    // Excess mist/runoff drains immediately from moss to soil
    soilToMossG = -(mossWaterG - mossCapG) * (1 - Math.exp(-dtSec / 30.0));
  } else if (mossWaterG < mossTargetG && nextSoilWaterG > 90) {
    soilToMossG = Math.min(
      (nextSoilWaterG - 85) * 0.2,
      (mossTargetG - mossWaterG) * (1 - Math.exp(-dtSec / 600.0))
    );
  }
  let nextMossWaterG = mossWaterG + soilToMossG;
  nextSoilWaterG -= soilToMossG;

  // 3. Soil & moss bidirectional vapor exchange (evaporation when eSurface > eAir, dew deposition when eAir > eSurface)
  const soilTempK = soilTempC + 273.15;
  const hSoilSurface = Math.exp((hydraulics.psiM * PHYSICS.G_ACCEL) / (PHYSICS.R_VAPOR * soilTempK));
  const eSoilSurface = saturationVaporPressurePa(soilTempC) * hSoilSurface;
  const mossCoverFraction = Math.min(0.85, 0.35 + mossC * 0.06);

  // Evaporative conductance from bare soil + wet moss surface
  const evapCoeffSoil = 4.5e-8 * (1 - mossCoverFraction * 0.65); // g / (s * Pa)
  const mossWetnessFactor = Math.min(1, nextMossWaterG / (mossCapG * 0.4));
  const evapCoeffMoss = 7.5e-8 * mossCoverFraction * mossWetnessFactor;

  const rawSoilEvapGPerS = (eSoilSurface - eAir) * evapCoeffSoil;
  // When moss is drier than air saturation or soil is cooler than air, vapor can re-deposit onto moss/soil
  const rawMossEvapGPerS =
    eAir > saturationVaporPressurePa(soilTempC)
      ? (saturationVaporPressurePa(soilTempC) - eAir) * 7.5e-8 * mossCoverFraction
      : Math.max(0, (saturationVaporPressurePa(soilTempC + 0.3) - eAir) * evapCoeffMoss);

  // 4. Plant transpiration (Medlyn stomatal conductance passed from biogeochemistry)
  const leafAreaM2 = biochemHydro.vascularLeafAreaM2; // ~0.18 - 0.30 m^2
  const gVaporMolM2S = 1.6 * biochemHydro.stomatalConductanceMolM2S;
  const eLeafSat = saturationVaporPressurePa(leafTempC);
  const moleFracGrad = Math.max(0, (eLeafSat - eAir) / PHYSICS.P_ATM_PA);
  // Boundary-layer dampening inside calm jar
  const boundaryDamp = 0.022;
  const rawTranspGPerS = gVaporMolM2S * leafAreaM2 * moleFracGrad * PHYSICS.M_WATER * boundaryDamp;

  // Clamp total ET against available water and headspace capacity (avoid numerical overshoot)
  const maxAvailableSoilG = Math.max(0, nextSoilWaterG - SOIL_HYDRAULICS.soilVolumeM3 * SOIL_HYDRAULICS.thetaR * 1e6);
  const maxAvailableMossG = Math.max(0, nextMossWaterG - 1.5);

  const soilEvapG =
    rawSoilEvapGPerS >= 0
      ? Math.min(maxAvailableSoilG * 0.25, rawSoilEvapGPerS * dtSec)
      : -Math.min(waterVaporG * 0.25, -rawSoilEvapGPerS * dtSec);
  const transpG = Math.min(Math.max(0, maxAvailableSoilG - soilEvapG) * 0.35, rawTranspGPerS * dtSec);
  const mossEvapG =
    rawMossEvapGPerS >= 0
      ? Math.min(maxAvailableMossG * 0.35, rawMossEvapGPerS * dtSec)
      : -Math.min(Math.max(0, waterVaporG - Math.max(0, soilEvapG)) * 0.25, -rawMossEvapGPerS * dtSec);

  nextSoilWaterG -= soilEvapG + transpG;
  nextMossWaterG -= mossEvapG;
  let nextVaporG = waterVaporG + soilEvapG + transpG + mossEvapG;

  // Apply directional vertical fluxes to the 6-layer soil/fine-dirt Richards profile:
  // Layer 0 = surface fine-dirt crust, Layers 1-4 = root/humus horizons, Layer 5 = charcoal/LECA base
  layers[0] -= soilEvapG + soilToMossG;
  const transpPerRootLayer = transpG * 0.25;
  layers[1] -= transpPerRootLayer;
  layers[2] -= transpPerRootLayer;
  layers[3] -= transpPerRootLayer;
  layers[4] -= transpPerRootLayer;
  layers[5] -= soilDrainFluxG;

  // 5. Directional glass condensation & re-evaporation
  // Split glass area into sunlit half and shaded half
  const halfGlassArea = JAR_GEOMETRY.glassAreaM2 * 0.5;
  const hMassCoeff = 0.0022; // m / s convective mass transfer inside jar
  const airTempK = airTempC + 273.15;

  const eNow = vaporPressureFromMassPa(nextVaporG, airTempC);
  const eSatSun = saturationVaporPressurePa(glassSunTempC);
  const eSatShade = saturationVaporPressurePa(glassShadeTempC);

  // Positive flux = vapor -> glass condensate (g/s)
  const rawCondSunGPerS =
    halfGlassArea * hMassCoeff * ((eNow - eSatSun) / (PHYSICS.R_VAPOR * airTempK)) * 1000;
  const rawCondShadeGPerS =
    halfGlassArea * hMassCoeff * ((eNow - eSatShade) / (PHYSICS.R_VAPOR * airTempK)) * 1000;

  let nextCondensateG = condensateG;
  let sunWallCondRate = 0;
  let shadeWallCondRate = 0;

  // Evaluate condensation/evaporation cleanly:
  // When glass warms above air/dew point during sunny afternoon, condensate evaporates back into headspace;
  // when glass cools at night/dawn while soil holds thermal warmth, droplets condense.
  const eSatWallWeighted = 0.5 * (eSatSun + eSatShade);
  const vaporAtWallEqG = vaporMassFromPressureG(eSatWallWeighted, airTempC);
  const condTauS = 50.0;
  const condFraction = 1 - Math.exp(-dtSec / condTauS);

  let netCondensateG = 0;
  if (nextVaporG > vaporAtWallEqG) {
    netCondensateG = (nextVaporG - vaporAtWallEqG) * condFraction;
    const totalRawPos = Math.max(1e-9, Math.max(0, rawCondSunGPerS) + Math.max(0, rawCondShadeGPerS));
    sunWallCondRate = (Math.max(0, rawCondSunGPerS) / totalRawPos) * (netCondensateG / dtSec);
    shadeWallCondRate = (Math.max(0, rawCondShadeGPerS) / totalRawPos) * (netCondensateG / dtSec);
  } else if (nextCondensateG > 0) {
    // Evaporation driven both by headspace undersaturation and direct solar film warming
    const potentialEvapG = (vaporAtWallEqG - nextVaporG) * condFraction;
    const solarClearRateG = Math.max(0, glassSunTempC - soilTempC) * 4.5e-5 * nextCondensateG * dtSec;
    netCondensateG = -Math.min(nextCondensateG, potentialEvapG + solarClearRateG);
  }

  nextVaporG -= netCondensateG;
  nextCondensateG += netCondensateG;

  // 6. Gravitational droplet runoff from glass wall back to moss/soil
  const glassFilmCapacityG = 2.6;
  let runoffG = 0;
  if (nextCondensateG > glassFilmCapacityG) {
    const excessFilm = nextCondensateG - glassFilmCapacityG;
    runoffG = excessFilm * (1 - Math.exp(-dtSec / 220.0));
    nextCondensateG -= runoffG;
    const toMoss = runoffG * 0.45;
    nextMossWaterG += toMoss;
    const toSoilRunoff = runoffG - toMoss;
    nextSoilWaterG += toSoilRunoff;
    layers[0] += toSoilRunoff;
  }

  // 6b. 1D Darcy-Richards vertical redistribution across the 6 soil/fine-dirt layers
  // Preserves exact total mass: sum(layers) === nextSoilWaterG
  const soilMinLayerG = SOIL_HYDRAULICS.soilVolumeM3 * SOIL_HYDRAULICS.thetaR * 1e6;
  const kDiff = 0.00045 * (0.2 + 0.8 * hydraulics.thetaEff);
  const diffAlpha = Math.min(0.42, kDiff * dtSec);
  const layerTheta = computeLayerThetaEff(layers, _tmpLayerTheta);
  for (let k = 0; k < 5; k++) {
    // Downward gravity bias (+0.025) + matric suction gradient (thetaEff[k] - thetaEff[k+1])
    const grad = (layerTheta[k] - layerTheta[k + 1]) + 0.025;
    const flux = grad * diffAlpha * (layers[k] + layers[k + 1]) * 0.25;
    const clampedFlux =
      flux >= 0
        ? Math.min(Math.max(0, layers[k] - soilMinLayerG * LAYER_WEIGHTS[k]), flux)
        : -Math.min(Math.max(0, layers[k + 1] - soilMinLayerG * LAYER_WEIGHTS[k + 1]), -flux);
    layers[k] -= clampedFlux;
    layers[k + 1] += clampedFlux;
  }

  // Enforce exact sum(layers) === nextSoilWaterG (machine-precision conservation)
  let layerSum = 0;
  for (let k = 0; k < 6; k++) {
    if (layers[k] < 0) layers[k] = 0;
    layerSum += layers[k];
  }
  if (layerSum > 1e-9) {
    const scaleL = nextSoilWaterG / layerSum;
    for (let k = 0; k < 6; k++) layers[k] *= scaleL;
  }
  const nextLayerThetaEff = computeLayerThetaEff(layers, state.soilLayerThetaEff);

  // 7. Open-lid ventilation exchange with room air (only when unsealed)
  let ventWaterDeltaG = 0;
  if (!sealed) {
    const eRoom = saturationVaporPressurePa(ambientTempC) * (ambientHumidityPct / 100.0);
    const roomVaporEqG = vaporMassFromPressureG(eRoom, airTempC);
    const ventTauS = 240.0; // ~4 min air exchange with open cork neck
    ventWaterDeltaG = (roomVaporEqG - nextVaporG) * (1 - Math.exp(-dtSec / ventTauS));
    nextVaporG = Math.max(0.002, nextVaporG + ventWaterDeltaG);
  }

  // Final post-step diagnostics
  const eFinal = vaporPressureFromMassPa(nextVaporG, airTempC);
  const rhFinal = Math.min(100, Math.max(1, (eFinal / saturationVaporPressurePa(airTempC)) * 100));
  const dewFinal = dewPointFromVaporPressureC(eFinal);
  const finalHydraulics = computeSoilHydraulics(nextSoilWaterG);

  return {
    waterVaporG: nextVaporG,
    condensateG: nextCondensateG,
    mossWaterG: nextMossWaterG,
    soilWaterG: nextSoilWaterG,
    soilLayerWaterG: layers,
    soilLayerThetaEff: nextLayerThetaEff,
    drainageWaterG: nextDrainageWaterG,
    ventWaterDeltaG,
    relativeHumidityPct: rhFinal,
    dewPointC: dewFinal,
    vpdKPa,
    soilTheta: finalHydraulics.theta,
    soilThetaEff: finalHydraulics.thetaEff,
    soilMatricPotentialM: finalHydraulics.psiM,
    waterStressBeta: finalHydraulics.waterStressBeta,
    waterTableHeightFrac: Math.min(1, Math.max(0, nextDrainageWaterG / lecaMaxWaterG)),
    evaporationRateGPerS: (soilEvapG + mossEvapG) / dtSec,
    transpirationRateGPerS: transpG / dtSec,
    condensationRateGPerS: netCondensateG / dtSec,
    sunWallCondRateGPerS: sunWallCondRate,
    shadeWallCondRateGPerS: shadeWallCondRate,
    runoffRateGPerS: runoffG / dtSec,
  };
}
