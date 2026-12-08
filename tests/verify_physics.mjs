import { JarPhysics } from '../src/sim/JarPhysics.js';
import { EcologySystem } from '../src/sim/ecology.js';

function assert(cond, msg) {
  if (!cond) {
    print(`FAIL: ${msg}`);
    throw new Error(msg);
  }
  print(`PASS: ${msg}`);
}

function assertFinitePhysics(phys) {
  const s = phys.state;
  const nums = [
    s.jarPos.x, s.jarPos.y, s.jarPos.z,
    s.jarQuat.x, s.jarQuat.y, s.jarQuat.z, s.jarQuat.w,
    s.corkPose.pos.x, s.corkPose.pos.y, s.corkPose.pos.z,
    s.localAccel.x, s.localAccel.y, s.localAccel.z,
    s.sloshX, s.sloshZ, s.shakeMag, s.jarTiltDeg,
  ];
  for (let i = 0; i < nums.length; i++) {
    if (!Number.isFinite(nums[i])) throw new Error(`Non-finite physics state field idx=${i}: ${nums[i]}`);
  }
  for (let i = 0; i < phys.pebbles.length; i++) {
    const p = phys.pebbles[i];
    if (!Number.isFinite(p.pos.x) || !Number.isFinite(p.pos.y) || !Number.isFinite(p.pos.z)) {
      throw new Error(`Non-finite pebble pos at id=${p.id}`);
    }
  }
}

// 1. Tap impulse moves/tilts jar and settles upright
{
  const phys = new JarPhysics();
  phys.tapJar({ x: 1.0, y: 1.8, z: 0 }, { x: 1, y: 0, z: 0 });
  let peakTilt = 0;
  let peakStartle = 0;
  for (let i = 0; i < 180; i++) {
    const st = phys.step(1 / 60, true);
    assertFinitePhysics(phys);
    if (st.jarTiltDeg > peakTilt) peakTilt = st.jarTiltDeg;
    if (st.pendingStartle > peakStartle) peakStartle = st.pendingStartle;
  }
  assert(peakTilt > 0.5, `Tap impulse tilts jar (peak=${peakTilt.toFixed(2)} deg)`);
  assert(peakStartle >= 0.8, `Tap emits startle impulse (${peakStartle})`);
  assert(phys.state.jarTiltDeg < 2.5, `Jar settles back upright after tap (final=${phys.state.jarTiltDeg.toFixed(2)} deg)`);
}

// 2. Shake sequence excites shakeMag & water slosh
{
  const phys = new JarPhysics();
  phys.shakeJar();
  let peakSlosh = 0;
  let peakShake = 0;
  for (let i = 0; i < 90; i++) {
    const st = phys.step(1 / 60, true);
    assertFinitePhysics(phys);
    peakSlosh = Math.max(peakSlosh, Math.hypot(st.sloshX, st.sloshZ));
    peakShake = Math.max(peakShake, st.shakeMag);
  }
  assert(peakShake > 1.0, `Shake sequence excites shakeMag (peak=${peakShake.toFixed(2)})`);
  assert(peakSlosh > 0.02, `Shake sequence induces water table slosh (peak=${peakSlosh.toFixed(4)} rad)`);
}

// 3. Cork pop-out & seal return + Pebble drop & radial containment
{
  const phys = new JarPhysics();
  const initialCount = phys.pebbles.length;
  phys.setSealed(false);
  const dropped = phys.dropObject('acorn');
  assert(phys.pebbles.length === initialCount + 1, `dropObject increases pebble count (${initialCount} -> ${phys.pebbles.length})`);
  assert(dropped.pos.y > 2.5, `Dropped acorn starts at neck (y=${dropped.pos.y.toFixed(2)})`);

  for (let i = 0; i < 120; i++) {
    phys.step(1 / 60, false);
    assertFinitePhysics(phys);
  }
  assert(
    phys.state.corkPose.pos.y >= 0.16 && phys.state.corkPose.pos.y < 0.6,
    `Opened cork pops and settles onto tabletop (y=${phys.state.corkPose.pos.y.toFixed(3)}, x=${phys.state.corkPose.pos.x.toFixed(2)})`
  );
  assert(
    Math.hypot(dropped.pos.x, dropped.pos.z) < 1.06 && dropped.pos.y >= 0.80 && dropped.pos.y < 1.20,
    `Dropped acorn settles inside jar floor (r=${Math.hypot(dropped.pos.x, dropped.pos.z).toFixed(3)}, y=${dropped.pos.y.toFixed(3)})`
  );

  for (let i = 0; i < 40; i++) {
    phys.step(1 / 60, true);
    assertFinitePhysics(phys);
  }
  assert(phys.state.corkPose.pos.y > 2.6, `Resealing returns cork toward jar mouth (y=${phys.state.corkPose.pos.y.toFixed(2)})`);
}

// 4. PD grab controller + 300-step stress stability + Springtail startle hook
{
  const phys = new JarPhysics();
  phys.beginGrab({ x: 0.2, y: 1.5, z: 0.1 });
  for (let i = 0; i < 60; i++) {
    phys.moveGrab({ x: 0.65, y: 1.85, z: -0.35 });
    phys.step(1 / 60, true);
    assertFinitePhysics(phys);
  }
  const grabbedDist = Math.hypot(phys.state.jarPos.x, phys.state.jarPos.z);
  assert(grabbedDist > 0.15, `Grab drag moves jar across table (dist=${grabbedDist.toFixed(2)})`);
  phys.endGrab();
  for (let i = 0; i < 240; i++) {
    phys.step(1 / 60, true);
    assertFinitePhysics(phys);
  }
  assert(phys.state.jarPos.y >= 0, `Released jar rests on tabletop (y=${phys.state.jarPos.y.toFixed(3)})`);

  const eco = new EcologySystem(42);
  eco.reset(24, 6, 0.05, 4.0);
  eco.startleSpringtails(1.0);
  const jumping = eco.springtails.filter((s) => s.jumpHeight > 0).length;
  assert(jumping > 0, `startleSpringtails triggers furcula hops (${jumping}/${eco.springtails.length} airborne)`);
}

// 5. Flip & Pour spills dirt & LECA pebbles + lowers interior soilFillFrac
{
  const phys = new JarPhysics();
  phys.setSealed(false);
  phys.flipAndPourJar();
  let peakTilt = 0;
  for (let i = 0; i < 150; i++) {
    const st = phys.step(1 / 60, false);
    assertFinitePhysics(phys);
    if (st.jarTiltDeg > peakTilt) peakTilt = st.jarTiltDeg;
  }
  assert(peakTilt > 110, `flipAndPourJar tilts jar inverted (peak=${peakTilt.toFixed(1)} deg)`);
  assert(phys.spilledDirt.length > 20, `flipAndPourJar spills dirt clods onto table (count=${phys.spilledDirt.length})`);
  assert(phys.spilledLeca.length > 4, `flipAndPourJar spills LECA pebbles onto table (count=${phys.spilledLeca.length})`);
  assert(phys.soilFillFrac < 0.85, `flipAndPourJar drains interior soil (fill=${phys.soilFillFrac.toFixed(2)})`);
}

// 6. Smash Jar shatters 3D glass shards, expands water puddle, avalanches soil, and rebuilds cleanly
{
  const phys = new JarPhysics();
  const ok = phys.smashJar();
  assert(ok === true && phys.glassState === 'shattered', 'smashJar transitions glassState to shattered');
  for (let i = 0; i < 120; i++) {
    phys.step(1 / 60, false);
    assertFinitePhysics(phys);
  }
  assert(phys.glassShards.length >= 24, `smashJar spawns exploded glass shards (${phys.glassShards.length})`);
  assert(phys.spilledDirt.length >= 65, `smashJar avalanches dirt clods (${phys.spilledDirt.length})`);
  assert(phys.spilledLeca.length >= 35, `smashJar avalanches LECA pebbles (${phys.spilledLeca.length})`);
  assert(phys.puddleFrac > 0.5, `smashJar expands water puddle on table (${phys.puddleFrac.toFixed(2)})`);

  phys.rebuildJar();
  assert(phys.glassState === 'intact', 'rebuildJar restores glassState to intact');
  assert(phys.soilFillFrac === 1.0, 'rebuildJar restores soilFillFrac to 1.0');
  assert(phys.glassShards.length === 0 && phys.spilledDirt.length === 0, 'rebuildJar clears all glass shards and spilled debris');
}

// 7. Real granular tilt slump inside intact jar + direct Poke / Push excavation on grains & props
{
  const phys = new JarPhysics();
  phys.registerProp({
    id: 'test_rock',
    kind: 'rock',
    radius: 0.16,
    mass: 0.6,
    origLocalPos: { x: 0.0, y: 0.90, z: 0.0 },
    origLocalQuat: { x: 0, y: 0, z: 0, w: 1 },
  });
  const baseComX = phys.granular.getStats().centerOfMassLocalX;

  // Tilt sealed jar ~42 deg to test real soil bed slumping while intact
  phys._grabActive = true;
  phys._grabTiltRad = 0.72;
  phys._grabTarget = { x: 0, y: 1.5, z: 0 };
  for (let i = 0; i < 45; i++) {
    phys.step(1 / 60, true);
    assertFinitePhysics(phys);
  }
  const tiltedComX = phys.granular.getStats().centerOfMassLocalX;
  assert(
    Math.abs(tiltedComX - baseComX) > 0.02,
    `Tilting intact jar visibly slumps granular soil inside (dComX=${(tiltedComX - baseComX).toFixed(4)})`
  );

  // Reset upright, then directly poke the top soil & rock
  phys.rebuildJar();
  const rock = phys.getProp('test_rock');
  const rockStartY = rock.pos.y;
  const pokedCount = phys.pokeAt({ x: 0.0, y: 0.88, z: 0.0 }, { x: 3.5, y: 1.2, z: 0.0 }, 0.35, 1.0);
  for (let i = 0; i < 20; i++) {
    phys.step(1 / 60, true);
    assertFinitePhysics(phys);
  }
  const rockDisp = Math.hypot(rock.pos.x, rock.pos.z, rock.pos.y - rockStartY);
  assert(pokedCount >= 10, `pokeAt directly affects live soil & props (hits=${pokedCount})`);
  assert(rockDisp > 0.05, `pokeAt displaces live rock prop (disp=${rockDisp.toFixed(3)})`);
}

// 8. Zero-Jitter Stationary Rest Check + Grounded Surface & Normal Sampling Check
{
  const phys = new JarPhysics();
  for (let i = 0; i < 60; i++) {
    phys.step(1 / 60, true);
    assertFinitePhysics(phys);
  }
  const gw = phys.granular;
  const N = gw.baseCount;
  const snapX = new Float32Array(gw.px.subarray(0, N));
  const snapY = new Float32Array(gw.py.subarray(0, N));
  const snapZ = new Float32Array(gw.pz.subarray(0, N));
  for (let i = 0; i < 60; i++) {
    phys.step(1 / 60, true);
    assertFinitePhysics(phys);
  }
  let sumDisp = 0;
  let maxDisp = 0;
  let sleepCount = 0;
  for (let i = 0; i < N; i++) {
    const d = Math.hypot(gw.px[i] - snapX[i], gw.py[i] - snapY[i], gw.pz[i] - snapZ[i]);
    sumDisp += d;
    if (d > maxDisp) maxDisp = d;
    if (gw.sleeping[i]) sleepCount++;
  }
  const meanDisp = sumDisp / Math.max(1, N);
  const sleepFrac = sleepCount / Math.max(1, N);
  assert(meanDisp < 0.0005, `Stationary resting jar has zero grain jitter (meanDisp=${meanDisp.toFixed(6)})`);
  assert(maxDisp < 0.005, `Stationary resting jar max grain drift < 0.005 (maxDisp=${maxDisp.toFixed(6)})`);
  assert(sleepFrac >= 0.9, `At least 90% of resting grains locked asleep (sleepFrac=${(sleepFrac * 100).toFixed(1)}%)`);

  const centerSurf = gw.sampleSurfaceAndNormal(0, 0);
  const tableSurf = gw.sampleSurfaceAndNormal(0, 2.5);
  assert(
    centerSurf.y >= 0.65 && centerSurf.y <= 1.15 && centerSurf.ny > 0.5,
    `sampleSurfaceAndNormal(0,0) returns grounded soil top & normal (y=${centerSurf.y.toFixed(3)}, ny=${centerSurf.ny.toFixed(3)})`
  );
  assert(
    tableSurf.y <= 0.02 && !tableSurf.hit,
    `sampleSurfaceAndNormal(0,2.5) drops cleanly onto tabletop, never floating (y=${tableSurf.y.toFixed(3)}, hit=${tableSurf.hit})`
  );

  gw.registerProp({
    id: 'test_overhead_wood',
    kind: 'wood',
    radius: 0.14,
    mass: 0.5,
    origLocalPos: { x: 0.0, y: 1.65, z: 0.0 },
    origLocalQuat: { x: 0, y: 0, z: 0, w: 1 },
  });
  const soilOnlyY = gw.sampleSoilY(0, 0, 0.80);
  assert(
    soilOnlyY >= 0.65 && soilOnlyY <= 1.05,
    `sampleSoilY(0,0) ignores overhead wood prop and returns true soil height (y=${soilOnlyY.toFixed(3)})`
  );
  gw.unregisterProp('test_overhead_wood');

  // Verify capillary moisture gradient & sprayMoisture() response
  let botSum = 0;
  let botN = 0;
  let topSum = 0;
  let topN = 0;
  let allMoistureFinite = true;
  for (let i = 0; i < gw.maxGrains; i++) {
    if (!gw.active[i]) continue;
    const m = gw.moisture[i];
    if (!Number.isFinite(m) || m < 0 || m > 1) allMoistureFinite = false;
    if (gw.insideJar[i] && gw.py[i] < 0.22) {
      botSum += m;
      botN++;
    } else if (gw.insideJar[i] && gw.py[i] > 0.55) {
      topSum += m;
      topN++;
    }
  }
  const botAvg = botSum / Math.max(1, botN);
  const topAvgBefore = topSum / Math.max(1, topN);
  assert(
    allMoistureFinite && botAvg > topAvgBefore,
    `Capillary moisture gradient active (bot=${botAvg.toFixed(3)} > top=${topAvgBefore.toFixed(3)})`
  );
  gw.sprayMoisture(0.32);
  let topSumAfter = 0;
  for (let i = 0; i < gw.maxGrains; i++) {
    if (gw.active[i] && gw.insideJar[i] && gw.py[i] > 0.55) {
      topSumAfter += gw.moisture[i];
    }
  }
  const topAvgAfter = topSumAfter / Math.max(1, topN);
  assert(
    topAvgAfter > topAvgBefore + 0.08 && topAvgAfter <= 0.99,
    `sprayMoisture(0.32) darkens/wets top soil (${topAvgBefore.toFixed(3)} -> ${topAvgAfter.toFixed(3)})`
  );

  // Slow-frame boot determinism check: moss prop remains asleep with zero drift at dt=0.045
  const bootPhys = new JarPhysics();
  const mossProp = bootPhys.registerProp({
    id: 'test_boot_moss',
    kind: 'moss',
    radius: 0.11,
    mass: 0.20,
    origLocalPos: { x: -0.44, y: 0.84, z: 0.34 },
    origLocalQuat: { x: 0, y: 0, z: 0, w: 1 },
  });
  for (let i = 0; i < 30; i++) {
    bootPhys.step(0.045, true);
    assertFinitePhysics(bootPhys);
  }
  const mossDrift = Math.hypot(mossProp.pos.x - (-0.44), mossProp.pos.y - 0.84, mossProp.pos.z - 0.34);
  assert(
    mossProp.sleeping === true && mossDrift < 0.001,
    `Slow-frame boot (dt=0.045) preserves sleeping moss without drift (sleeping=${mossProp.sleeping}, drift=${mossDrift.toFixed(6)})`
  );

  // Bottom-supported moss sphere prevents sinking underground when tapped
  const tapMossStartY = bootPhys.granular.sampleSoilY(-0.34, 0.34, 0.86) - 0.048;
  const tapMoss = bootPhys.registerProp({
    id: 'test_tap_moss',
    kind: 'moss',
    radius: 0.125,
    spheres: [{ ox: 0, oy: 0.115, oz: 0, r: 0.125 }],
    mass: 0.20,
    origLocalPos: { x: -0.34, y: tapMossStartY, z: 0.34 },
    origLocalQuat: { x: 0, y: 0, z: 0, w: 1 },
  });
  bootPhys.tapJar({ x: 1.0, y: 1.8, z: 0 }, { x: 1, y: 0, z: 0 });
  for (let i = 0; i < 90; i++) {
    bootPhys.step(1 / 60, true);
    assertFinitePhysics(bootPhys);
  }
  const tapMossSink = tapMossStartY - tapMoss.pos.y;
  assert(
    tapMoss.pos.y >= tapMossStartY - 0.045,
    `Bottom-supported moss stays on soil surface after tapJar (startY=${tapMossStartY.toFixed(3)}, finalY=${tapMoss.pos.y.toFixed(3)}, sink=${tapMossSink.toFixed(4)})`
  );
}

print('\nALL INTERACTIVE PHYSICS CHECKS PASSED!');
