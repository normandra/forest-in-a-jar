import { BIOCHEM, JAR_GEOMETRY, PHYSICS } from './constants.js';

/**
 * Arrhenius temperature scaling relative to 25 deg C (298.15 K).
 */
function arrhenius(val25, eaJPerMol, tempC) {
  const T = tempC + 273.15;
  const Tref = 298.15;
  return val25 * Math.exp((eaJPerMol * (T - Tref)) / (PHYSICS.R_GAS * T * Tref));
}

/**
 * High-temperature thermal inhibition factor for photosynthetic enzymes (>32 C).
 */
function heatInhibition(tempC) {
  if (tempC <= 30) return 1.0;
  return Math.max(0.05, 1.0 / (1.0 + Math.exp((tempC - 36.5) * 0.55)));
}

/**
 * Computes FvCB C3 leaf assimilation & Medlyn stomatal conductance (without mutating state),
 * so hydrology and carbon budgets stay cleanly coupled.
 */
export function evaluatePhotosynthesis(state, solar) {
  const {
    leafTempC,
    airTempC,
    co2Ppm,
    o2Pct,
    waterStressBeta,
    vpdKPa,
    fittoniaC,
    fernC,
    vineC,
    mossC,
    mossWaterG,
    nitrateN,
    ammoniumN,
    chlorophyllHealth,
  } = state;

  const vascularC = Math.max(0.1, fittoniaC + fernC + vineC);
  // Active leaf area (~0.18 - 0.30 m^2 inside jar, shaded overlap self-attenuation)
  const vascularLeafAreaM2 = Math.min(0.32, vascularC * 0.42 * BIOCHEM.specificLeafAreaM2PerG * 2.2);
  const mossAreaM2 = Math.min(0.042, 0.012 + mossC * 0.0042);

  // Nutrient availability factor (0.25 .. 1.0)
  const availN = nitrateN + ammoniumN;
  const nitrogenFactor = Math.min(1.0, 0.25 + 0.75 * (availN / (availN + 0.06)));
  const healthFactor = Math.max(0.25, chlorophyllHealth);

  // Temperature-adjusted FvCB biochemical parameters
  const heat = heatInhibition(leafTempC);
  const vcmax = arrhenius(BIOCHEM.vcmax25, BIOCHEM.eaVcmax, leafTempC) * waterStressBeta * nitrogenFactor * healthFactor * heat;
  const jmax = arrhenius(BIOCHEM.jmax25, BIOCHEM.eaJmax, leafTempC) * waterStressBeta * healthFactor * heat;
  const rdLeaf = arrhenius(BIOCHEM.rd25, BIOCHEM.eaRd, leafTempC);
  const kcPa = arrhenius(BIOCHEM.kc25Pa, BIOCHEM.eaKc, leafTempC);
  const koKPa = arrhenius(BIOCHEM.ko25KPa, BIOCHEM.eaKo, leafTempC);
  const gammaStarPa = arrhenius(BIOCHEM.gammaStar25Pa, BIOCHEM.eaGamma, leafTempC);

  const caPa = (Math.max(40, co2Ppm) * 1e-6) * PHYSICS.P_ATM_PA;
  // Intercellular CO2 tracks ~0.72 * Ca when stomata open, drops under water stress
  const ciFactor = 0.42 + 0.32 * waterStressBeta;
  const ccPa = Math.max(gammaStarPa * 0.6, caPa * ciFactor);
  const oxKPa = (o2Pct / 100.0) * (PHYSICS.P_ATM_PA / 1000.0);

  // Electron transport rate J from absorbed PAR (non-rectangular hyperbola)
  const iAbs = solar.parUmolM2S * 0.84;
  const aQuad = BIOCHEM.thetaCurvature;
  const bQuad = -(BIOCHEM.alphaQuantum * iAbs + jmax);
  const cQuad = BIOCHEM.alphaQuantum * iAbs * jmax;
  const disc = Math.max(0, bQuad * bQuad - 4 * aQuad * cQuad);
  const jRate = (-bQuad - Math.sqrt(disc)) / (2 * aQuad);

  // Limiting rates (umol CO2 / m^2 / s) — exact FvCB net carboxylation relative to Gamma*
  const ccNetPa = Math.max(0, ccPa - gammaStarPa);
  const wc = (vcmax * ccNetPa) / (ccPa + kcPa * (1 + oxKPa / koKPa));
  const wj = (jRate * ccNetPa) / (4.0 * ccPa + 8.0 * gammaStarPa);
  const wp = 3.0 * BIOCHEM.tpu25 * heat;

  const grossAssimUmolM2S = Math.min(wc, wj, wp);
  const netLeafUmolM2S = grossAssimUmolM2S - rdLeaf;

  // Medlyn optimal stomatal conductance (mol / m^2 / s)
  const csUmolMol = Math.max(50, co2Ppm * 0.92);
  const vpdSafe = Math.max(0.08, vpdKPa);
  const gsOpen =
    BIOCHEM.g0Mol +
    1.6 * (1.0 + BIOCHEM.g1SqrtKPa / Math.sqrt(vpdSafe)) * (Math.max(0, netLeafUmolM2S) / csUmolMol);
  const stomatalConductanceMolM2S = Math.max(
    BIOCHEM.g0Mol * 0.5,
    BIOCHEM.g0Mol + (gsOpen - BIOCHEM.g0Mol) * waterStressBeta
  );

  // Poikilohydric moss photosynthesis (depends on moss tissue hydration, not soil roots!)
  const mossCapG = Math.max(25, mossC * 12.0);
  const mossHydrationFrac = Math.min(1.0, mossWaterG / (mossCapG * 0.65));
  const mossLightResp = solar.parUmolM2S / (solar.parUmolM2S + BIOCHEM.mossLightHalfSatUmol);
  const co2Scalar = Math.min(1.4, Math.max(0.1, co2Ppm / 420.0));
  const mossGrossUmolM2S = BIOCHEM.mossAmaxUmolM2S * mossLightResp * mossHydrationFrac * co2Scalar * heatInhibition(airTempC);
  const mossRdUmolM2S = BIOCHEM.mossRd25UmolM2S * Math.pow(1.85, (airTempC - 20) / 10) * (0.2 + 0.8 * mossHydrationFrac);

  // Total jar carbon uptake & plant respiration (g C / s)
  // 1 umol CO2 = 12.011e-6 g C
  const umolToGC = 12.011e-6;
  const vascularGrossGPerS = grossAssimUmolM2S * vascularLeafAreaM2 * umolToGC;
  const vascularRespGPerS = rdLeaf * vascularLeafAreaM2 * umolToGC * 0.55; // acclimated shade-plant low dark respiration
  const mossGrossGPerS = mossGrossUmolM2S * mossAreaM2 * umolToGC;
  const mossRespGPerS = mossRdUmolM2S * mossAreaM2 * umolToGC * 0.6;

  return {
    vascularLeafAreaM2,
    mossAreaM2,
    stomatalConductanceMolM2S,
    grossAssimUmolM2S,
    netLeafUmolM2S,
    mossHydrationFrac,
    vascularGrossGPerS,
    vascularRespGPerS,
    mossGrossGPerS,
    mossRespGPerS,
  };
}

/**
 * Steps the strictly mass-conserving Carbon, Oxygen, and Nitrogen biogeochemical network,
 * plus Fittonia turgor, chlorophyll health, mold, and saprotrophic mycelium.
 */
export function stepBiogeochemistry(state, photo, ecoFeedback, dtSec) {
  const {
    sealed,
    airTempC,
    soilTempC,
    relativeHumidityPct,
    waterStressBeta,
    airCarbonG,
    o2Moles,
    fittoniaC,
    fernC,
    mossC,
    vineC,
    litterC,
    soilOrganicC,
    moldC,
    myceliumC,
    soilMicrobeC,
    nitrateN,
    ammoniumN,
    toxins,
    turgor,
    chlorophyllHealth,
    soilThetaEff,
  } = state;

  let cAir = airCarbonG;
  let cFit = fittoniaC;
  let cFern = fernC;
  let cMoss = mossC;
  let cVine = vineC;
  let cLitter = litterC;
  let cSom = soilOrganicC;
  let cMold = moldC;
  let cMycelium = myceliumC;
  let cMicrobe = soilMicrobeC;

  let nNo3 = nitrateN;
  let nNh4 = ammoniumN;
  let curToxins = toxins;

  // 1. Photosynthesis (CO2 -> Plant C) limited by available headspace CO2
  const grossVascG = Math.min(cAir * 0.45, photo.vascularGrossGPerS * dtSec);
  const grossMossG = Math.min((cAir - grossVascG) * 0.45, photo.mossGrossGPerS * dtSec);
  cAir -= grossVascG + grossMossG;

  // Partition vascular assimilation by relative leaf biomass + light adaptation
  const totalVasc = Math.max(0.01, cFit + cFern + cVine);
  cFit += grossVascG * (cFit / totalVasc);
  cFern += grossVascG * (cFern / totalVasc);
  cVine += grossVascG * (cVine / totalVasc);
  cMoss += grossMossG;

  // 2. Plant autotrophic respiration (Plant C -> CO2)
  const respFitG = Math.min(cFit * 0.08, photo.vascularRespGPerS * dtSec * (cFit / totalVasc));
  const respFernG = Math.min(cFern * 0.08, photo.vascularRespGPerS * dtSec * (cFern / totalVasc));
  const respVineG = Math.min(cVine * 0.08, photo.vascularRespGPerS * dtSec * (cVine / totalVasc));
  const respMossG = Math.min(cMoss * 0.08, photo.mossRespGPerS * dtSec);

  cFit -= respFitG;
  cFern -= respFernG;
  cVine -= respVineG;
  cMoss -= respMossG;
  const totalPlantRespG = respFitG + respFernG + respVineG + respMossG;
  cAir += totalPlantRespG;

  // 3. Senescence / leaf litterfall (accelerated by drought stress or high density)
  const droughtSenescence = 1.0 + (1.0 - waterStressBeta) * 4.5 + curToxins * 2.5;
  const baseTurnoverPerS = 2.6e-8 * droughtSenescence; // ~0.22% / day normal, higher under drought
  const shedFit = Math.min(cFit * 0.15, cFit * baseTurnoverPerS * dtSec);
  const shedFern = Math.min(cFern * 0.15, cFern * baseTurnoverPerS * dtSec);
  const shedVine = Math.min(cVine * 0.15, cVine * baseTurnoverPerS * 0.7 * dtSec);
  const shedMoss = Math.min(cMoss * 0.15, cMoss * baseTurnoverPerS * 0.55 * dtSec);

  cFit -= shedFit;
  cFern -= shedFern;
  cVine -= shedVine;
  cMoss -= shedMoss;
  cLitter += shedFit + shedFern + shedVine + shedMoss;

  // 4. Soil microbial & saprotrophic mycelium decomposition (Litter + SOM -> CO2 + Microbes + NH4+)
  // Calibrated to realistic 5L closed-terrarium carbon turnover (~0.004-0.012 g C / day)
  const q10Soil = Math.pow(2.0, (soilTempC - 20.0) / 10.0);
  const soilMoistActivity = Math.sin(Math.PI * Math.min(1, Math.max(0.05, soilThetaEff))); // peaks at optimal moisture ~0.5
  const litterDecayRatePerS = 4.2e-9 * q10Soil * (0.25 + 0.75 * soilMoistActivity);
  const somRespRatePerS = 2.4e-10 * q10Soil * (0.25 + 0.75 * soilMoistActivity); // slow recalcitrant humus turnover

  // Mycelium colonizes damp decaying litter/wood
  const rhFactor = Math.max(0, (relativeHumidityPct - 62) / 38.0);
  const mycUptakeFromLitter = Math.min(cLitter * 0.25, cMycelium * 5.2e-8 * q10Soil * (0.2 + 0.8 * rhFactor) * dtSec);
  const mycCue = 0.42; // Carbon Use Efficiency
  const mycMortalityG = Math.min(Math.max(0, cMycelium - 0.015) * 0.2, cMycelium * 1.8e-8 * q10Soil * dtSec);
  const mycRespG = mycUptakeFromLitter * (1 - mycCue) + mycMortalityG;
  cLitter -= mycUptakeFromLitter;
  cMycelium += mycUptakeFromLitter * mycCue - mycMortalityG;
  cAir += mycRespG;

  // Soil bacteria/microbes oxidize SOM & transform litter
  const litterToSom = Math.min(cLitter * 0.2, cLitter * litterDecayRatePerS * dtSec);
  cLitter -= litterToSom;
  cSom += litterToSom;

  const somRespG = Math.min(cSom * 0.05, cSom * somRespRatePerS * dtSec);
  cSom -= somRespG;
  cAir += somRespG;

  // 5. Opportunistic Surface Mold dynamics (thrives in stagnant, >82% RH, high litter)
  // Self-limited by surface area / substrate competition & suppressed by springtail grazing
  const highHumidityTrigger = Math.max(0, (relativeHumidityPct - 80.0) / 20.0);
  const moldSpaceLimit = 1.0 / (1.0 + cMold * 3.8);
  const moldGrowthRatePerS = 1.15e-6 * Math.pow(highHumidityTrigger, 1.35) * q10Soil * (cLitter / (cLitter + 2.2)) * moldSpaceLimit;
  const moldUptakeG = Math.min(cLitter * 0.25, (cMold + 0.015) * moldGrowthRatePerS * dtSec);
  const moldCue = 0.48;
  const moldGrowG = moldUptakeG * moldCue;
  const moldNatDecayG = Math.min(Math.max(0, cMold - 0.003) * 0.2, cMold * 4.5e-7 * dtSec);
  const moldBaseRespG = moldUptakeG * (1 - moldCue) + moldNatDecayG;

  cLitter -= moldUptakeG;
  cMold += moldGrowG - moldNatDecayG;
  cAir += moldBaseRespG;

  // Apply microfauna grazing & respiration feedback (strict C accounting)
  cMold = Math.max(0, cMold - ecoFeedback.moldGrazedG);
  cLitter = Math.max(0, cLitter - ecoFeedback.litterConsumedG);
  // Unassimilated frass & dead microfauna return directly to SOM, fauna respiration goes to CO2
  cSom += ecoFeedback.frassToSomG + ecoFeedback.faunaDeathToSomG;
  cAir += ecoFeedback.faunaRespiredG;

  // 6. Nitrogen Cycle (Mineralization -> Nitrification -> Plant Uptake)
  const totalDecompC = somRespG + mycRespG + moldBaseRespG + ecoFeedback.frassToSomG * 0.35;
  const mineralizedN = totalDecompC / BIOCHEM.somCNRatio;
  nNh4 += mineralizedN;

  // Nitrification: NH4+ -> NO3- (microbial Nitrosomonas/Nitrobacter)
  const nitrifRatePerS = 2.5e-6 * q10Soil * soilMoistActivity;
  const nitrifiedN = Math.min(nNh4 * 0.5, nNh4 * nitrifRatePerS * dtSec);
  nNh4 -= nitrifiedN;
  nNo3 += nitrifiedN;

  // Plant N uptake proportional to net photosynthesis + nitrogen demand
  const netPlantGrowthC = Math.max(0, grossVascG + grossMossG - totalPlantRespG);
  const nDemand = netPlantGrowthC / BIOCHEM.plantCNRatio;
  const nFromNo3 = Math.min(nNo3 * 0.4, nDemand * 0.72);
  const nFromNh4 = Math.min(nNh4 * 0.4, nDemand - nFromNo3);
  nNo3 -= nFromNo3;
  nNh4 -= nFromNh4;

  // Litterfall returns organic N back into soil pool implicitly via mineralization, keep inorganic pools bounded realistically
  const nLossToHumus = Math.max(0, (nNo3 + nNh4 - 0.85) * 0.05);
  if (nLossToHumus > 0) {
    nNo3 -= nLossToHumus * 0.7;
    nNh4 -= nLossToHumus * 0.3;
  }

  // 7. Activated charcoal toxin adsorption + anaerobic/mold toxin accumulation
  const anaerobicRisk = Math.max(0, (soilThetaEff - 0.82) * 3.0) + Math.max(0, cMold - 0.28) * 1.5;
  const charcoalAdsorbRate = 1.6e-5; // Activated charcoal band steadily scrubs volatile organic acids
  curToxins = Math.max(
    0.002,
    Math.min(1.0, curToxins + (anaerobicRisk * 3.5e-6 - curToxins * charcoalAdsorbRate) * dtSec)
  );

  // 8. Oxygen stoichiometry & Open-lid CO2/O2 gas exchange
  // Net CO2 change in air (g C) -> moles of C -> equal & opposite moles of O2
  const deltaCAirG = cAir - airCarbonG;
  let nextO2Moles = Math.max(0.005, o2Moles - deltaCAirG / PHYSICS.M_CARBON);

  let ventCarbonDeltaG = 0;
  if (!sealed) {
    // Open jar equilibrates with ambient 420 ppm CO2 and 20.95% O2
    const ambientCAirG = 420e-6 * JAR_GEOMETRY.airMolesTotal * PHYSICS.M_CARBON;
    const ambientO2Mol = 0.2095 * JAR_GEOMETRY.airMolesTotal;
    const ventAlpha = 1 - Math.exp(-dtSec / 220.0);
    ventCarbonDeltaG = (ambientCAirG - cAir) * ventAlpha;
    cAir += ventCarbonDeltaG;
    nextO2Moles += (ambientO2Mol - nextO2Moles) * ventAlpha;
  }

  // 9. Fittonia & Fern physiological Turgor and Chlorophyll Health
  // Fittonia is famously dramatic ("fainting" when psi drops or VPD spikes)
  const targetTurgor = Math.max(
    0.08,
    Math.min(1.0, 0.15 + 0.85 * Math.pow(waterStressBeta, 0.78) * Math.min(1.0, relativeHumidityPct / 68.0))
  );
  const turgorAlpha = 1 - Math.exp(-dtSec / 1400.0); // ~23 min visible hydraulic response
  const nextTurgor = turgor + (targetTurgor - turgor) * turgorAlpha;

  const availN = nNo3 + nNh4;
  const targetHealth = Math.max(
    0.22,
    Math.min(1.0, (0.45 + 0.55 * (availN / (availN + 0.04))) * (1.0 - curToxins * 0.45) * (0.4 + 0.6 * waterStressBeta))
  );
  const healthAlpha = 1 - Math.exp(-dtSec / 28800.0); // slow multi-hour chlorophyll shift
  const nextHealth = chlorophyllHealth + (targetHealth - chlorophyllHealth) * healthAlpha;

  const co2Ppm = (cAir / (JAR_GEOMETRY.airMolesTotal * PHYSICS.M_CARBON)) * 1e6;
  const o2Pct = (nextO2Moles / JAR_GEOMETRY.airMolesTotal) * 100.0;

  return {
    airCarbonG: cAir,
    co2Ppm,
    o2Moles: nextO2Moles,
    o2Pct,
    ventCarbonDeltaG,
    fittoniaC: cFit,
    fernC: cFern,
    mossC: cMoss,
    vineC: cVine,
    litterC: cLitter,
    soilOrganicC: cSom,
    moldC: cMold,
    myceliumC: cMycelium,
    soilMicrobeC: cMicrobe,
    nitrateN: Math.max(0.005, nNo3),
    ammoniumN: Math.max(0.002, nNh4),
    toxins: curToxins,
    turgor: nextTurgor,
    chlorophyllHealth: nextHealth,
    netCarbonFluxGPerS: (grossVascG + grossMossG - totalPlantRespG - mycRespG - somRespG - moldBaseRespG - ecoFeedback.faunaRespiredG) / dtSec,
    grossPppGPerDay: ((grossVascG + grossMossG) / dtSec) * 86400,
    ecoRespGPerDay: ((totalPlantRespG + mycRespG + somRespG + moldBaseRespG + ecoFeedback.faunaRespiredG) / dtSec) * 86400,
  };
}
