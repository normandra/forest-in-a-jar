import * as THREE from 'three';

/**
 * Creates a custom sunlit-window studio room scene and bakes it via PMREMGenerator
 * so borosilicate glass reflections and wet moss/leaf specular highlights look photo-realistic.
 */
export function buildIndoorEnvironment(renderer, scene, textures, opts = {}) {
  const isMobile = Boolean(opts.isMobile);
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x161a1d);
  scene.fog = new THREE.Fog(0x4a443f, 8.8, 19.2);

  // Soft ceiling sky bounce
  const ceiling = new THREE.Mesh(
    new THREE.PlaneGeometry(18, 18),
    new THREE.MeshBasicMaterial({ color: 0x3b4856, side: THREE.DoubleSide })
  );
  ceiling.position.set(0, 6, 0);
  ceiling.rotation.x = Math.PI / 2;
  envScene.add(ceiling);

  // Warm walnut floor bounce
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(18, 18),
    new THREE.MeshBasicMaterial({ color: 0x261a12, side: THREE.DoubleSide })
  );
  floor.position.set(0, -4, 0);
  floor.rotation.x = Math.PI / 2;
  envScene.add(floor);

  // Bright tall window panel (bounded <= 2.4 so mobile half-float PMREM never overflows)
  const winPane = new THREE.Mesh(
    new THREE.PlaneGeometry(4.2, 6.2),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 2.3, 2.1), side: THREE.DoubleSide })
  );
  winPane.position.set(5.5, 3.0, 4.0);
  winPane.lookAt(0, 1.2, 0);
  envScene.add(winPane);

  // Cool sky fill bounce panel on opposite side
  const fillPane = new THREE.Mesh(
    new THREE.PlaneGeometry(5.0, 5.0),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.95, 1.22, 1.55), side: THREE.DoubleSide })
  );
  fillPane.position.set(-5.8, 2.2, -3.5);
  fillPane.lookAt(0, 1.0, 0);
  envScene.add(fillPane);

  // Warm studio rim strip
  const rimStrip = new THREE.Mesh(
    new THREE.PlaneGeometry(1.4, 5.5),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(1.9, 1.7, 1.4), side: THREE.DoubleSide })
  );
  rimStrip.position.set(-2.5, 2.6, 5.8);
  rimStrip.lookAt(0, 1.2, 0);
  envScene.add(rimStrip);

  const envRT = pmrem.fromScene(envScene, 0.035);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.85;
  pmrem.dispose();

  // --- Physical Tabletop Resting Plane ---
  const tableMat = new THREE.MeshStandardMaterial({
    map: textures.walnutMap,
    normalMap: textures.walnutNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.46,
    metalness: 0.04,
    envMapIntensity: 0.95,
  });
  tableMat.customProgramCacheKey = () => 'table-far-soft-v2';
  tableMat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'varying vec3 vTableWorldPos;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vTableWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );
    shader.fragmentShader =
      'varying vec3 vTableWorldPos;\n' +
      shader.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float farSoft = smoothstep(4.8, 15.5, length(vTableWorldPos.xz));
        roughnessFactor = mix(roughnessFactor, 0.96, farSoft * 0.90);`
      );
  };
  const tableGeo = new THREE.CylinderGeometry(28.0, 28.0, 0.3, 64);
  tableGeo.setAttribute('uv2', tableGeo.attributes.uv.clone());
  const tableMesh = new THREE.Mesh(tableGeo, tableMat);
  tableMesh.position.y = -0.15;
  tableMesh.receiveShadow = true;
  scene.add(tableMesh);

  // Grounded dual-layer soft contact + penumbra shadow beneath the glass jar (tracks jar movement & fades when lifted/shattered)
  const contactShadowMat = new THREE.MeshBasicMaterial({
    map: textures.particleSprite,
    color: 0x040201,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  });
  const contactShadow = new THREE.Mesh(new THREE.CircleGeometry(1.16, 48), contactShadowMat);
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.002;
  scene.add(contactShadow);

  const penumbraShadowMat = new THREE.MeshBasicMaterial({
    map: textures.particleSprite,
    color: 0x050302,
    transparent: true,
    opacity: 0.54,
    depthWrite: false,
  });
  const penumbraShadow = new THREE.Mesh(new THREE.CircleGeometry(1.62, 48), penumbraShadowMat);
  penumbraShadow.rotation.x = -Math.PI / 2;
  penumbraShadow.position.y = 0.0015;
  scene.add(penumbraShadow);

  const jarCastShadowMat = new THREE.MeshBasicMaterial({
    map: textures.particleSprite,
    color: 0x050301,
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
  });
  const jarCastShadow = new THREE.Mesh(new THREE.CircleGeometry(1.38, 48), jarCastShadowMat);
  jarCastShadow.rotation.x = -Math.PI / 2;
  jarCastShadow.position.set(0.45, 0.0012, -0.22);
  jarCastShadow.scale.set(1.26, 0.94, 1);
  scene.add(jarCastShadow);

  const causticUniforms = {
    uOpacity: { value: 0.14 },
    uSunXZ: { value: new THREE.Vector2(0.75, 0.65) },
    uGrowMix: { value: 0.0 },
  };
  const causticMat = new THREE.ShaderMaterial({
    uniforms: causticUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      uniform vec2 uSunXZ;
      uniform float uGrowMix;
      varying vec2 vUv;
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        vec2 sDir = normalize(-uSunXZ + vec2(1e-5));
        float ring = exp(-pow((r - 0.76) * 24.0, 2.0));
        float innerSoft = exp(-pow((r - 0.68) * 13.0, 2.0)) * 0.22;
        float crescent = pow(max(0.0, dot(normalize(p + vec2(1e-5)), sDir)), 4.2);
        float edgeFade = smoothstep(0.96, 0.78, r);
        float focusGlow = (ring + innerSoft) * crescent * edgeFade;
        vec3 sunTint = mix(vec3(0.92, 0.64, 0.26), vec3(0.38, 0.76, 0.56), smoothstep(0.68, 0.82, r));
        vec3 growTint = mix(vec3(1.0, 0.58, 0.86), vec3(0.76, 0.62, 1.0), smoothstep(0.68, 0.82, r));
        vec3 tint = mix(sunTint, growTint, uGrowMix);
        gl_FragColor = vec4(tint * focusGlow, clamp(focusGlow * uOpacity, 0.0, 0.065));
      }
    `,
  });
  const causticDisc = new THREE.Mesh(new THREE.CircleGeometry(1.52, 48), causticMat);
  causticDisc.rotation.x = -Math.PI / 2;
  causticDisc.position.set(-0.42, 0.004, -0.32);
  scene.add(causticDisc);
  let jarBaseX = 0;
  let jarBaseZ = 0;
  let jarLift = 0;
  let causticTiltFade = 1.0;

  // --- Lights ---
  const sunLight = new THREE.DirectionalLight(0xfff1d6, 3.1);
  sunLight.position.set(4.5, 6.0, 3.8);
  sunLight.castShadow = true;
  const shadowSize = isMobile ? 1024 : 2048;
  sunLight.shadow.mapSize.set(shadowSize, shadowSize);
  sunLight.shadow.camera.near = 0.5;
  sunLight.shadow.camera.far = 20;
  sunLight.shadow.camera.left = -2.8;
  sunLight.shadow.camera.right = 2.8;
  sunLight.shadow.camera.top = 3.6;
  sunLight.shadow.camera.bottom = -2.4;
  sunLight.shadow.bias = -0.00035;
  sunLight.shadow.normalBias = 0.015;
  sunLight.shadow.radius = 4.2;
  scene.add(sunLight);

  const hemiLight = new THREE.HemisphereLight(0xaecae8, 0x262018, 0.72);
  scene.add(hemiLight);

  // Soft underside/rim fill so soil strata & leaves stay luminous
  const rimLight = new THREE.DirectionalLight(0x88b4e6, 0.75);
  rimLight.position.set(-4.2, 2.8, -3.5);
  scene.add(rimLight);

  // Grow-lamp spot light (active when growLightMode is toggled on)
  const growSpot = new THREE.SpotLight(0xffb8ec, 0, 8, Math.PI * 0.24, 0.65, 1.2);
  growSpot.position.set(0, 4.6, 0.2);
  growSpot.target.position.set(0, 1.0, 0);
  scene.add(growSpot);
  scene.add(growSpot.target);

  // --- Volumetric Sunbeam Cones (outside jar, subtle Fresnel-faded) ---
  const beamUniforms = {
    uColor: { value: new THREE.Color(0xfff0c8) },
    uOpacity: { value: 0.09 },
  };
  const beamMat = new THREE.ShaderMaterial({
    uniforms: beamUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: `
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      varying vec2 vUv;
      void main() {
        float edgeFade = pow(max(0.0001, abs(dot(vNormalW, vViewDir))), 3.4);
        float verticalFade = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.25, vUv.y);
        gl_FragColor = vec4(uColor, uOpacity * edgeFade * verticalFade);
      }
    `,
  });
  const beamMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 1.08, 4.2, 24, 1, true), beamMat);
  beamMesh.position.set(0.55, 1.95, 0.45);
  beamMesh.rotation.z = 0.42;
  beamMesh.rotation.x = -0.22;
  scene.add(beamMesh);

  // --- Floating Micro-Mist Motes Inside Headspace ---
  const moteCount = 90;
  const motePos = new Float32Array(moteCount * 3);
  const moteSeed = new Float32Array(moteCount);
  for (let i = 0; i < moteCount; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.random()) * 0.92;
    motePos[i * 3] = Math.cos(a) * r;
    motePos[i * 3 + 1] = 0.95 + Math.random() * 1.45;
    motePos[i * 3 + 2] = Math.sin(a) * r;
    moteSeed[i] = Math.random() * Math.PI * 2;
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  const moteMat = new THREE.PointsMaterial({
    color: 0xdff5ff,
    map: textures.particleSprite,
    size: 0.016,
    transparent: true,
    opacity: 0.12,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const motes = new THREE.Points(moteGeo, moteMat);
  scene.add(motes);

  // Subtle far-field DSLR studio light-falloff bokeh discs behind jar
  const studioBokehSpecs = [
    { pos: [-5.6, 5.2, -15.5], size: 12.5, color: 0xffe8c4, growColor: 0xff82d0, baseOp: 0.062 },
    { pos: [5.4, 3.3, -16.5], size: 10.0, color: 0x52764c, growColor: 0xc864d8, baseOp: 0.045 },
    { pos: [-0.6, 2.5, -15.0], size: 9.2, color: 0xc8a47c, growColor: 0xe080b8, baseOp: 0.036 },
  ];
  const studioBokeh = studioBokehSpecs.map((sp) => {
    const mat = new THREE.MeshBasicMaterial({
      map: textures.particleSprite,
      color: sp.color,
      transparent: true,
      opacity: sp.baseOp,
      depthWrite: false,
      fog: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(sp.size, sp.size), mat);
    mesh.position.set(...sp.pos);
    mesh.renderOrder = -2;
    scene.add(mesh);
    return {
      mesh,
      mat,
      baseOp: sp.baseOp,
      baseColor: new THREE.Color(sp.color),
      growColor: new THREE.Color(sp.growColor),
    };
  });

  const bgDay = new THREE.Color(0x182220);
  const bgNight = new THREE.Color(0x0c1317);
  const fogDayColor = new THREE.Color(0x4a443f);
  const fogNightColor = new THREE.Color(0x151312);
  const sunDayColor = new THREE.Color(0xfff1d6);
  const sunDuskColor = new THREE.Color(0xffb47a);
  const sunNightColor = new THREE.Color(0x9ec4f2);
  const rimDayColor = new THREE.Color(0x88b4e6);
  const rimNightColor = new THREE.Color(0x4b74b0);
  const nightBokehColor = new THREE.Color(0x3a5b8c);
  scene.background = bgDay.clone();

  let hasHdriEnv = false;
  let activeEnvRT = envRT;
  let activeBgTex = null;

  return {
    sunLight,
    hemiLight,
    rimLight,
    growSpot,
    beamMesh,
    beamUniforms,
    motes,
    moteMat,
    moteSeed,
    tableMesh,
    tableMat,
    contactShadow,
    updateContactShadow(physState) {
      if (!physState) return;
      const jp = physState.jarPos;
      const visible = physState.glassState !== 'shattered';
      contactShadow.visible = visible;
      penumbraShadow.visible = visible;
      jarCastShadow.visible = visible;
      causticDisc.visible = visible;
      jarBaseX = jp.x;
      jarBaseZ = jp.z;
      contactShadow.position.set(jp.x, 0.002, jp.z);
      penumbraShadow.position.set(jp.x - 0.14, 0.0015, jp.z - 0.10);
      const lift = Math.max(0, jp.y);
      jarLift = lift;
      const jq = physState.jarQuat || { x: 0, y: 0, z: 0, w: 1 };
      const upY = Math.max(0, 1 - 2 * (jq.x * jq.x + jq.z * jq.z));
      causticTiltFade = Math.max(0, (upY - 0.85) / 0.15) * Math.exp(-lift * 2.0);
      contactShadowMat.opacity = Math.max(0.08, 0.92 * Math.exp(-lift * 1.6));
      penumbraShadowMat.opacity = Math.max(0.04, 0.54 * Math.exp(-lift * 1.1));
      const s = 1.0 + Math.min(0.45, lift * 0.35);
      contactShadow.scale.set(s, s, 1);
      penumbraShadow.scale.set(s * 1.05, s * 1.05, 1);
    },
    setHdriEnvironment(nextEnvRT, nextBgTex, preset = null) {
      if (!nextEnvRT || !nextEnvRT.texture) return;
      activeEnvRT = nextEnvRT;
      activeBgTex = nextBgTex || null;
      hasHdriEnv = true;
      if (preset?.fogDay != null) {
        fogDayColor.setHex(preset.fogDay);
      }
      if (preset?.fogNight != null) {
        fogNightColor.setHex(preset.fogNight);
      }
      if (scene.fog) {
        scene.fog.color.copy(fogDayColor);
      }
      scene.environment = nextEnvRT.texture;
      if (scene.environmentRotation) scene.environmentRotation.set(0, preset?.envRotY ?? -1.05, 0);
      if (nextBgTex) {
        scene.background = nextBgTex;
        if (scene.backgroundRotation) scene.backgroundRotation.set(0, preset?.bgRotY ?? -1.85, 0);
        scene.backgroundBlurriness = 0.34;
        scene.backgroundIntensity = 0.22;
      }
    },
    update(simState, dtReal) {
      const parNorm = Math.min(1.5, simState.parUmolM2S / 260.0);
      const dayVis = Math.max(0.0, Math.min(1.0, parNorm));

      // Orbit sun diagonally from left-front so moss & ferns get strong sculptural highlight vs shadow contrast
      const az = simState.sunAzimuthRad - 0.55;
      const el = Math.max(0.18, simState.sunElevationRad);
      const dist = 6.5;
      sunLight.position.set(
        Math.sin(az) * Math.cos(el) * dist,
        Math.sin(el) * dist + 1.2,
        Math.cos(az) * Math.cos(el) * dist
      );

      // Diurnal color & intensity transitions (never pitch black so nocturnal condensation/firefly glow stays visible!)
      const nightMix = simState.growLightMode ? 0.0 : 1.0 - Math.min(1.0, dayVis / 0.18);
      if (simState.growLightMode) {
        sunLight.intensity = 0.35 + dayVis * 0.4;
        growSpot.intensity = dayVis * 5.2;
        rimLight.color.copy(rimDayColor);
        beamUniforms.uColor.value.setHex(0xffc9f4);
        beamUniforms.uOpacity.value = dayVis * 0.028;
        causticUniforms.uGrowMix.value = 1.0;
      } else {
        growSpot.intensity = 0;
        sunLight.intensity = 0.42 + dayVis * 3.72;
        const lowSunMix = Math.max(0, 1 - Math.abs(el - 0.18) * 1.4) * (1.0 - nightMix);
        sunLight.color
          .copy(sunDayColor)
          .lerp(sunDuskColor, lowSunMix * 0.62)
          .lerp(sunNightColor, nightMix * 0.88);
        rimLight.color.copy(rimDayColor).lerp(rimNightColor, nightMix * 0.65);
        beamUniforms.uColor.value.copy(sunLight.color);
        beamUniforms.uOpacity.value = Math.max(0, dayVis - 0.12) * 0.016;
        causticUniforms.uGrowMix.value = 0.0;
      }

      beamMesh.position.set(
        sunLight.position.x * 0.11,
        1.9,
        sunLight.position.z * 0.11
      );
      beamMesh.lookAt(0, 0.9, 0);
      beamMesh.rotateX(Math.PI / 2);

      // Glass refractive caustic crescent slides opposite sun direction on tabletop
      causticUniforms.uSunXZ.value.set(sunLight.position.x, sunLight.position.z);
      causticDisc.position.set(
        jarBaseX - sunLight.position.x * 0.060,
        0.004,
        jarBaseZ - sunLight.position.z * 0.060
      );
      causticUniforms.uOpacity.value = Math.min(0.072, Math.max(0.008, dayVis * 0.068)) * causticTiltFade;

      const sLen = Math.hypot(sunLight.position.x, sunLight.position.z) || 1;
      const oppX = -sunLight.position.x / sLen;
      const oppZ = -sunLight.position.z / sLen;
      jarCastShadow.position.set(jarBaseX + oppX * 0.48, 0.0012, jarBaseZ + oppZ * 0.48);
      jarCastShadow.rotation.set(-Math.PI / 2, 0, -Math.atan2(oppZ, oppX));
      jarCastShadowMat.opacity = Math.max(0.05, (0.20 + dayVis * 0.34) * Math.exp(-jarLift * 1.4));

      hemiLight.intensity = 0.38 + dayVis * 0.28;
      rimLight.intensity = 0.48 + (1 - dayVis) * 0.28;
      if (scene.fog) {
        scene.fog.color.copy(fogNightColor).lerp(fogDayColor, 0.25 + 0.75 * dayVis);
      }
      if (hasHdriEnv) {
        scene.environmentIntensity = 0.58 + dayVis * 0.40;
        scene.backgroundIntensity = 0.06 + dayVis * 0.16;
      } else {
        scene.environmentIntensity = 0.56 + dayVis * 0.40;
        if (scene.background && scene.background.isColor) {
          scene.background.copy(bgNight).lerp(bgDay, 0.3 + 0.7 * dayVis);
        }
      }
      const growBokehMix = simState.growLightMode ? 0.65 : 0.0;
      for (const b of studioBokeh) {
        b.mat.opacity = b.baseOp * (0.14 + 0.86 * dayVis);
        b.mat.color
          .copy(b.baseColor)
          .lerp(nightBokehColor, nightMix * 0.72)
          .lerp(b.growColor, growBokehMix);
      }

      // Convective mist motes gently drift upward in center & down along cool wall
      const posAttr = moteGeo.getAttribute('position');
      const arr = posAttr.array;
      const t = performance.now() * 0.001;
      for (let i = 0; i < moteCount; i++) {
        const s = moteSeed[i];
        const idx = i * 3;
        const r = Math.hypot(arr[idx], arr[idx + 2]);
        const vConv = (0.55 - r) * 0.055; // warm air rises center, cool air sinks edge
        arr[idx + 1] += vConv * dtReal + Math.sin(t + s) * 0.0004;
        arr[idx] += Math.cos(t * 0.6 + s) * 0.0005;
        arr[idx + 2] += Math.sin(t * 0.55 + s) * 0.0005;
        if (arr[idx + 1] > 2.42) arr[idx + 1] = 0.95;
        if (arr[idx + 1] < 0.92) arr[idx + 1] = 2.38;
      }
      posAttr.needsUpdate = true;
      moteMat.opacity = 0.03 + (simState.relativeHumidityPct / 100) * 0.10;
    },
  };
}
