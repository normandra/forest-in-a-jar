import { JAR_GEOMETRY, PHYSICS } from './constants.js';

/**
 * Computes diurnal solar elevation, azimuth, PAR (umol photons/m^2/s),
 * and total shortwave irradiance (W/m^2) hitting the jar.
 */
export function computeSolarForcing(hourOfDay, lightIntensityScale, growLightMode) {
  const h = ((hourOfDay % 24) + 24) % 24;

  if (growLightMode) {
    // Full-spectrum LED schedule: 06:30 to 20:30 with soft 30-min ramp
    let ramp = 0;
    if (h >= 6.5 && h <= 20.5) {
      ramp = 1.0;
      if (h < 7.0) ramp = (h - 6.5) / 0.5;
      else if (h > 20.0) ramp = (20.5 - h) / 0.5;
    }
    const par = 210 * lightIntensityScale * ramp;
    const shortwaveWPerM2 = par * 0.22; // Cool LED has high PAR/thermal ratio
    return {
      isDaylight: ramp > 0.02,
      sunElevationRad: 1.25,
      sunAzimuthRad: 0.35,
      parUmolM2S: par,
      shortwaveWPerM2,
      dayFactor: ramp,
    };
  }

  // Natural window sun: sunrise ~06:15, solar noon ~12:45, sunset ~19:15
  const dayStart = 6.25;
  const dayEnd = 19.25;
  const dayLen = dayEnd - dayStart;
  let dayFactor = 0;
  let sunElevationRad = -0.2;
  // Azimuth sweeps across a south-east to south-west window arc
  const sunAzimuthRad = ((h - 12.75) / 12.0) * Math.PI * 0.85;

  if (h > dayStart && h < dayEnd) {
    const phase = (h - dayStart) / dayLen; // 0..1
    dayFactor = Math.sin(Math.PI * phase);
    sunElevationRad = 0.08 + 0.95 * dayFactor;
  }

  // Peak indoor sunlit windowsill PAR ~ 320 umol/m^2/s at scale=1.0
  const parUmolM2S = 320 * lightIntensityScale * Math.pow(dayFactor, 1.15);
  // Shortwave irradiance entering glass (~48% PAR, 52% NIR)
  const shortwaveWPerM2 = parUmolM2S * 0.44;

  return {
    isDaylight: dayFactor > 0.01,
    sunElevationRad,
    sunAzimuthRad,
    parUmolM2S,
    shortwaveWPerM2,
    dayFactor,
  };
}

/**
 * Updates radiative-convective greenhouse thermal network:
 * - T_airC (headspace air temperature)
 * - T_soilC (substrate bulk temperature)
 * - T_leafC (foliage canopy temperature)
 * - T_glassSunC (sun-facing glass wall)
 * - T_glassShadeC (room-facing / shaded glass wall)
 * - T_glassMeanC (mean wall temperature)
 */
export function stepThermodynamics(state, solar, dtSec) {
  const {
    ambientTempC,
    sealed,
    airTempC,
    soilTempC,
    leafTempC,
    glassSunTempC,
    glassShadeTempC,
    transpirationRateGPerS,
    evaporationRateGPerS,
    condensationRateGPerS,
  } = state;

  // Room diurnal swing (+/- 1.8 C peaking at 15:00)
  const roomDiurnalOffset = 1.8 * Math.sin(((state.hourOfDay - 9.0) / 24.0) * Math.PI * 2);
  const T_room = ambientTempC + roomDiurnalOffset;
  // Window glass cools noticeably below room temp at night/dawn, driving morning dew
  const nightWindowChillC = state.growLightMode ? -0.35 : -1.55 * (1.0 - solar.dayFactor);

  // Effective absorbed cross-sectional solar capture of 5L indoor jar (~0.015 m^2 net absorbed)
  const captureArea = 0.0145;
  const qSolarTotalW = solar.shortwaveWPerM2 * captureArea;

  // Greenhouse partition: sunlit glass absorbs NIR/UV (~34%), canopy intercepts (~34%), shaded floor (~6%)
  const qGlassSunW = qSolarTotalW * 0.34;
  const qLeafSolarW = qSolarTotalW * 0.34;
  const qSoilSolarW = qSolarTotalW * 0.06;

  // Latent heat fluxes (W = g/s * J/g)
  const latentTranspW = transpirationRateGPerS * PHYSICS.LATENT_HEAT_VAP_J_PER_G;
  const latentEvapW = evaporationRateGPerS * PHYSICS.LATENT_HEAT_VAP_J_PER_G;
  const latentCondW = condensationRateGPerS * PHYSICS.LATENT_HEAT_VAP_J_PER_G;

  // Convective conductances (W / K)
  const kAirToGlass = 0.85;     // internal convection air <-> wall
  const kGlassToRoom = 1.45;    // external natural convection + IR to room/window
  const kAirToLeaf = 1.85;      // canopy convection keeps leaves close to headspace air temp
  const kAirToSoil = 0.55;      // boundary layer over moss/soil
  const kVentilation = sealed ? 0.008 : 0.42; // cork seal vs open jar air exchange

  // Target equilibrium wall temperatures (fast relaxation for glass walls)
  const tWallExt = T_room + nightWindowChillC;
  const tSunTarget =
    (kAirToGlass * 0.5 * airTempC + kGlassToRoom * 0.5 * tWallExt + qGlassSunW * 0.85 + latentCondW * 0.2) /
    (kAirToGlass * 0.5 + kGlassToRoom * 0.5);
  const tShadeTarget =
    (kAirToGlass * 0.5 * airTempC + kGlassToRoom * 0.5 * tWallExt + qGlassSunW * 0.40 + latentCondW * 0.8) /
    (kAirToGlass * 0.5 + kGlassToRoom * 0.5);

  const alphaGlass = 1 - Math.exp(-dtSec / 180.0);
  const nextGlassSun = glassSunTempC + (tSunTarget - glassSunTempC) * alphaGlass;
  const nextGlassShade = glassShadeTempC + (tShadeTarget - glassShadeTempC) * alphaGlass;
  const nextGlassMean = 0.5 * (nextGlassSun + nextGlassShade);

  // Leaf temperature update (with transpiration cooling)
  const leafTarget =
    (kAirToLeaf * airTempC + qLeafSolarW - latentTranspW) / kAirToLeaf;
  const alphaLeaf = 1 - Math.exp(-dtSec / 45.0);
  const nextLeaf = leafTempC + (leafTarget - leafTempC) * alphaLeaf;

  // Soil temperature update (high thermal inertia ~3400 J/K, coupled to cool tabletop)
  const kSoilToTable = 0.42; // conduction through bottom glass to walnut tabletop (lagged thermal mass)
  const tabletopTempC = ambientTempC + roomDiurnalOffset * 0.35;
  const dSoilDt =
    (qSoilSolarW + kAirToSoil * (airTempC - soilTempC) + kSoilToTable * (tabletopTempC - soilTempC) - latentEvapW) /
    PHYSICS.CP_SOIL_J_PER_K;
  const nextSoil = soilTempC + dSoilDt * dtSec;

  // Headspace air temperature update (quasi-steady relaxation to prevent stiffness)
  // Includes greenhouse IR trapping boost when sealed during high irradiance
  const greenhouseTrappingW = sealed ? qSolarTotalW * 0.14 : 0.0;
  const airNumerator =
    kAirToLeaf * nextLeaf +
    kAirToSoil * nextSoil +
    kAirToGlass * nextGlassMean +
    kVentilation * T_room +
    greenhouseTrappingW;
  const airDenominator = kAirToLeaf + kAirToSoil + kAirToGlass + kVentilation;
  const airTarget = airNumerator / airDenominator;
  const alphaAir = 1 - Math.exp(-dtSec / 25.0);
  const nextAir = airTempC + (airTarget - airTempC) * alphaAir;

  return {
    roomTempC: T_room,
    airTempC: nextAir,
    soilTempC: nextSoil,
    leafTempC: nextLeaf,
    glassSunTempC: nextGlassSun,
    glassShadeTempC: nextGlassShade,
    glassMeanTempC: nextGlassMean,
    solarCaptureW: qSolarTotalW,
  };
}
