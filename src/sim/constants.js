/**
 * Physical, hydraulic, biochemical, and ecological constants for
 * "Sylva in Vitro" — a 5-liter borosilicate closed forest-in-a-jar simulation.
 */

export const JAR_GEOMETRY = {
  // Apothecary bell jar dimensions (meters)
  radiusM: 0.112,           // 22.4 cm diameter
  heightM: 0.285,           // 28.5 cm internal height
  totalVolumeM3: 0.0052,    // 5.2 L total internal volume
  substrateHeightM: 0.085,  // ~8.5 cm combined strata depth
  soilAreaM2: Math.PI * 0.110 * 0.110, // ~0.0380 m^2 cross-section
  headspaceVolumeM3: 0.00335, // 3.35 L air headspace
  glassAreaM2: 0.145,       // ~0.145 m^2 upper glass wall + dome area
  glassThicknessM: 0.0035,  // 3.5 mm borosilicate wall
  glassThermalMassJPerK: 720, // ~0.9 kg glass * 800 J/(kg K)
  airMolesTotal: 0.137,     // n = PV / RT at 21C, 1 atm, 3.35L (~0.137 mol)
};

export const PHYSICS = {
  R_GAS: 8.3144626,         // J / (mol K)
  R_VAPOR: 461.5,           // J / (kg K) specific gas constant for water vapor
  M_WATER: 18.01528,        // g / mol
  M_CARBON: 12.011,         // g / mol
  G_ACCEL: 9.80665,         // m / s^2
  STEFAN_BOLTZMANN: 5.670374e-8,
  LATENT_HEAT_VAP_J_PER_G: 2450, // J / g
  CP_AIR_J_PER_K: 4.1,      // Heat capacity of 3.35 L air (~4.1 J/K)
  CP_SOIL_J_PER_K: 3400,    // Thermal mass of wet soil + LECA + stones (~3400 J/K)
  CP_LEAF_J_PER_K: 42,      // Thermal mass of foliage (~42 J/K)
  P_ATM_PA: 101325,         // Pa
};

/**
 * van Genuchten (1980) - Mualem (1976) soil hydraulic retention parameters
 * for rich bioactive forest terrarium substrate (peat/coco/bark/compost/sand mix).
 */
export const SOIL_HYDRAULICS = {
  soilVolumeM3: 0.00145,    // 1.45 L active humus/substrate layer
  drainageVolumeM3: 0.00058,// 0.58 L LECA expanded clay false bottom
  lecaPorosity: 0.44,       // void fraction available for perched water table (~255 mL max)
  thetaR: 0.065,            // residual volumetric water content (m^3/m^3)
  thetaS: 0.56,             // saturated volumetric water content (m^3/m^3)
  alphaPerM: 3.4,           // inverse air-entry suction (1/m)
  n: 1.42,                  // pore-size distribution index (> 1)
  m: 1 - 1 / 1.42,          // Mualem restriction m = 1 - 1/n
  kSatMPerS: 1.8e-5,        // saturated hydraulic conductivity (m/s)
  poreConnectivityL: 0.5,   // Mualem tortuosity factor
  psiWiltingM: -120.0,      // permanent wilting point (~ -1.2 MPa / -120 m head)
  psiCritM: -6.0,           // onset of stomatal water stress (-60 kPa / -6 m head)
  mossMaxWaterG: 85.0,      // water holding capacity of cushion moss & surface litter
};

/**
 * Farquhar-von Caemmerer-Berry (FvCB) C3 photosynthesis & Medlyn stomatal constants
 * calibrated for understory shade-adapted terrarium flora (Fittonia + Maidenhair/Boston fern).
 */
export const BIOCHEM = {
  // FvCB reference rates at 25C (umol / m^2 / s) — shade-acclimated understory flora
  vcmax25: 5.2,             // Shade-adapted understory Vcmax
  jmax25: 10.5,             // Max electron transport rate
  rd25: 0.028,              // Acclimated mitochondrial dark respiration at 25C
  tpu25: 1.2,               // Triose phosphate utilization rate
  kc25Pa: 40.49,            // Michaelis constant for CO2 (Pa) -> ~400 umol/mol
  ko25KPa: 27.84,           // Michaelis constant for O2 (kPa)
  gammaStar25Pa: 4.275,     // CO2 compensation point in absence of Rd (Pa)
  alphaQuantum: 0.22,       // Effective quantum yield of electron transport
  thetaCurvature: 0.78,     // Hyperbolic light response curvature
  // Activation energies (J / mol)
  eaVcmax: 65330,
  eaJmax: 43540,
  eaRd: 46390,
  eaKc: 79430,
  eaKo: 36380,
  eaGamma: 37830,
  // Medlyn optimal stomatal conductance parameters
  g0Mol: 0.008,             // minimal cuticular conductance (mol / m^2 / s)
  g1SqrtKPa: 3.2,           // understory shade-plant marginal water cost parameter
  // Bryophyte (moss) poikilohydric parameters
  mossAmaxUmolM2S: 2.4,
  mossLightHalfSatUmol: 95,
  mossRd25UmolM2S: 0.035,
  // Stoichiometry & allocation
  specificLeafAreaM2PerG: 0.024, // 240 cm^2 / g C
  plantCNRatio: 24.0,       // g C / g N in vascular plants
  mossCNRatio: 32.0,
  litterCNRatio: 36.0,
  somCNRatio: 14.0,
  microbeCNRatio: 8.5,
  faunaCNRatio: 6.0,
};

export const SCENARIO_PRESETS = {
  balanced: {
    id: 'balanced',
    name: 'Balanced Woodland',
    subtitle: 'Self-regulating closed woodland micro-ecosystem',
    sealed: true,
    ambientTempC: 21.5,
    ambientHumidityPct: 48,
    lightIntensityScale: 1.0,
    growLightMode: false,
    soilWaterG: 390,
    drainageWaterG: 82,
    mossWaterG: 48,
    waterVaporG: 0.056,
    condensateG: 0.45,
    co2Ppm: 460,
    o2Pct: 20.94,
    fittoniaC: 4.2,
    fernC: 5.4,
    mossC: 6.1,
    vineC: 1.8,
    litterC: 3.8,
    soilOrganicC: 68.0,
    moldC: 0.09,
    myceliumC: 0.45,
    soilMicrobeC: 1.6,
    nitrateN: 0.28,
    ammoniumN: 0.09,
    toxins: 0.02,
    springtails: 44,
    isopods: 8,
    hourOfDay: 10.2,
  },
  overwatered: {
    id: 'overwatered',
    name: 'Overwatered Mold Bloom',
    subtitle: 'Saturated LECA & high humidity triggering fungal bloom + springtail surge',
    sealed: true,
    ambientTempC: 22.8,
    ambientHumidityPct: 55,
    lightIntensityScale: 0.72,
    growLightMode: false,
    soilWaterG: 540,
    drainageWaterG: 195,
    mossWaterG: 76,
    waterVaporG: 0.066,
    condensateG: 2.8,
    co2Ppm: 720,
    o2Pct: 20.89,
    fittoniaC: 4.0,
    fernC: 5.1,
    mossC: 6.4,
    vineC: 1.7,
    litterC: 6.8,
    soilOrganicC: 72.0,
    moldC: 0.48,
    myceliumC: 0.85,
    soilMicrobeC: 2.1,
    nitrateN: 0.34,
    ammoniumN: 0.19,
    toxins: 0.08,
    springtails: 24,
    isopods: 9,
    hourOfDay: 8.0,
  },
  sunny_window: {
    id: 'sunny_window',
    name: 'Sunny Window Heatwave',
    subtitle: 'Strong directional sun driving heavy wall condensation & thermal convection',
    sealed: true,
    ambientTempC: 24.5,
    ambientHumidityPct: 42,
    lightIntensityScale: 1.65,
    growLightMode: false,
    soilWaterG: 375,
    drainageWaterG: 75,
    mossWaterG: 44,
    waterVaporG: 0.072,
    condensateG: 1.6,
    co2Ppm: 410,
    o2Pct: 20.96,
    fittoniaC: 4.5,
    fernC: 5.7,
    mossC: 5.9,
    vineC: 2.1,
    litterC: 3.4,
    soilOrganicC: 66.0,
    moldC: 0.06,
    myceliumC: 0.38,
    soilMicrobeC: 1.5,
    nitrateN: 0.25,
    ammoniumN: 0.08,
    toxins: 0.02,
    springtails: 38,
    isopods: 7,
    hourOfDay: 13.5,
  },
  latimer_50yr: {
    id: 'latimer_50yr',
    name: '50-Year Latimer Equilibrium',
    subtitle: 'Ancient sealed bottle garden in deep homeostatic climax',
    sealed: true,
    ambientTempC: 20.2,
    ambientHumidityPct: 50,
    lightIntensityScale: 0.88,
    growLightMode: false,
    soilWaterG: 410,
    drainageWaterG: 90,
    mossWaterG: 52,
    waterVaporG: 0.054,
    condensateG: 0.8,
    co2Ppm: 435,
    o2Pct: 20.95,
    fittoniaC: 4.8,
    fernC: 6.4,
    mossC: 7.4,
    vineC: 2.9,
    litterC: 4.5,
    soilOrganicC: 74.0,
    moldC: 0.05,
    myceliumC: 0.62,
    soilMicrobeC: 1.9,
    nitrateN: 0.31,
    ammoniumN: 0.09,
    toxins: 0.01,
    springtails: 56,
    isopods: 11,
    hourOfDay: 11.0,
  },
  drought_recovery: {
    id: 'drought_recovery',
    name: 'Wilted Drought Recovery',
    subtitle: 'Desiccated soil & drooping Fittonia waiting to be misted and sealed',
    sealed: false,
    ambientTempC: 23.0,
    ambientHumidityPct: 36,
    lightIntensityScale: 1.0,
    growLightMode: false,
    soilWaterG: 145,
    drainageWaterG: 4,
    mossWaterG: 11,
    waterVaporG: 0.028,
    condensateG: 0.0,
    co2Ppm: 425,
    o2Pct: 20.94,
    fittoniaC: 3.4,
    fernC: 4.3,
    mossC: 4.9,
    vineC: 1.4,
    litterC: 4.6,
    soilOrganicC: 65.0,
    moldC: 0.02,
    myceliumC: 0.25,
    soilMicrobeC: 1.1,
    nitrateN: 0.22,
    ammoniumN: 0.06,
    toxins: 0.03,
    springtails: 16,
    isopods: 4,
    hourOfDay: 14.0,
  },
};
