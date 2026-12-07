import { EcosystemEngine } from '../src/sim/EcosystemEngine.js';

function assert(cond, msg) {
  if (!cond) {
    print(`FAIL: ${msg}`);
    throw new Error(msg);
  }
  print(`PASS: ${msg}`);
}

function isFiniteState(state) {
  for (const [k, v] of Object.entries(state)) {
    if (typeof v === 'number' && !Number.isFinite(v)) {
      return `Non-finite state field ${k}=${v}`;
    }
  }
  return null;
}

// 1. Sealed Water & Carbon Conservation over 30 simulated days
{
  const engine = new EcosystemEngine('balanced');
  engine.advanceSeconds(30 * 86400);
  const mb = engine.checkMassBalance();
  print(`30-day balanced residuals: water=${mb.waterResidualG.toExponential(3)} g, carbon=${mb.carbonResidualG.toExponential(3)} g (rel=${mb.carbonRelativeError.toExponential(3)})`);
  assert(Math.abs(mb.waterResidualG) < 1e-3, `Sealed water mass conserved within 1e-3 g (got ${mb.waterResidualG})`);
  assert(mb.carbonRelativeError < 0.01, `Sealed carbon mass conserved within 1% (got ${(mb.carbonRelativeError * 100).toFixed(6)}%)`);
  assert(isFiniteState(engine.state) === null, 'All 30-day state fields finite');
}

// 2. Diurnal Photosynthesis / Respiration & Condensation Rhythm
{
  const engine = new EcosystemEngine('sunny_window');
  // Run 24h to settle diurnal rhythm, then advance to ~06:00 dawn and ~17:30 dusk
  engine.advanceSeconds(86400);
  while (Math.abs(engine.state.hourOfDay - 6.0) > 0.2) {
    engine.advanceSeconds(600);
  }
  const co2Dawn = engine.state.co2Ppm;
  const condDawn = engine.state.condensateG;

  while (Math.abs(engine.state.hourOfDay - 17.0) > 0.2) {
    engine.advanceSeconds(600);
  }
  const co2Dusk = engine.state.co2Ppm;

  while (Math.abs(engine.state.hourOfDay - 13.5) > 0.2) {
    engine.advanceSeconds(600);
  }
  const condNoon = engine.state.condensateG;

  print(`Diurnal check: CO2 dawn=${co2Dawn.toFixed(1)} ppm, dusk=${co2Dusk.toFixed(1)} ppm; condensate dawn=${condDawn.toFixed(2)} g, noon=${condNoon.toFixed(2)} g`);
  assert(co2Dusk < co2Dawn, `Daytime photosynthesis draws down CO2 (dawn ${co2Dawn.toFixed(1)} -> dusk ${co2Dusk.toFixed(1)})`);
  assert(condDawn > condNoon, `Cool night/dawn produces heavier wall condensation than warm afternoon`);
}

// 3. Drought & Recovery (Open lid dries soil -> Fittonia droops; Mist + Seal -> recovers)
{
  const engine = new EcosystemEngine('drought_recovery');
  const initialTurgor = engine.state.turgor;
  const initialSoilG = engine.state.soilWaterG;
  // Let open lid sit 3 days
  engine.advanceSeconds(3 * 86400);
  const drySoilG = engine.state.soilWaterG;
  const wiltedTurgor = engine.state.turgor;

  // Now mist and seal the cork lid
  engine.mist(65);
  engine.toggleLid(true);
  engine.advanceSeconds(12 * 3600);
  const recoveredTurgor = engine.state.turgor;
  const recoveredRH = engine.state.relativeHumidityPct;

  print(`Drought/Recovery: soil ${initialSoilG.toFixed(1)}->${drySoilG.toFixed(1)}g, turgor ${initialTurgor.toFixed(2)}->${wiltedTurgor.toFixed(2)}->${recoveredTurgor.toFixed(2)}, RH=${recoveredRH.toFixed(1)}%`);
  assert(drySoilG < initialSoilG, 'Open lid causes net evaporative soil drying');
  assert(wiltedTurgor < 0.72, `Drought reduces Fittonia turgor (${wiltedTurgor.toFixed(2)})`);
  assert(recoveredTurgor > wiltedTurgor + 0.15 && recoveredRH > 80, 'Misting + sealing restores RH and Fittonia turgor');
}

// 4. Ecological Homeostasis: Overwatered mold bloom -> springtails proliferate & suppress mold
{
  const engine = new EcosystemEngine('overwatered');
  const startSpringtails = engine.state.springtailCount;
  let peakMold = engine.state.moldC;
  let peakSpringtails = startSpringtails;

  for (let d = 0; d < 45; d++) {
    engine.advanceSeconds(86400);
    if (engine.state.moldC > peakMold) peakMold = engine.state.moldC;
    if (engine.state.springtailCount > peakSpringtails) peakSpringtails = engine.state.springtailCount;
  }
  const endMold = engine.state.moldC;

  print(`Mold/Springtail cycle: mold peak=${peakMold.toFixed(3)} g -> day45=${endMold.toFixed(3)} g; springtails ${startSpringtails}->peak ${peakSpringtails}->day45 ${engine.state.springtailCount}`);
  assert(peakSpringtails > startSpringtails * 1.4, 'Springtails proliferate in response to mold bloom');
  assert(endMold < peakMold * 0.75, 'Springtails suppress mold bloom below peak toward equilibrium');
}

// 5. 365-Day Accelerated Long-Term Stability Test (Balanced preset)
{
  const engine = new EcosystemEngine('balanced');
  for (let d = 0; d < 365; d++) {
    engine.advanceSeconds(86400);
    const err = isFiniteState(engine.state);
    if (err) throw new Error(`Day ${d}: ${err}`);
  }
  const s = engine.state;
  const totalPlantC = s.fittoniaC + s.fernC + s.mossC + s.vineC;
  const mb = engine.checkMassBalance();

  print(`365-day climax: plantC=${totalPlantC.toFixed(2)} g, CO2=${s.co2Ppm.toFixed(0)} ppm, O2=${s.o2Pct.toFixed(2)}%, RH=${s.relativeHumidityPct.toFixed(1)}%, springtails=${s.springtailCount}, isopods=${s.isopodCount}`);
  assert(totalPlantC > 8.0, `Living flora persists over 365 days (${totalPlantC.toFixed(2)} g C)`);
  assert(s.springtailCount > 4 && s.isopodCount >= 2, 'Microfauna clean-up crew persists over 365 days');
  assert(mb.carbonRelativeError < 1e-6 && Math.abs(mb.waterResidualG) < 1e-4, '365-day exact mass conservation');
}

print('\nALL SCIENTIFIC VERIFICATION CHECKS PASSED!');
