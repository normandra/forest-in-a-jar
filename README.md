# Sylva in Vitro — Hyper-Realistic Forest in a Jar Simulation

A real-time WebGL2 / Three.js **closed-terrarium ecosystem simulation** coupling state-of-the-art procedural graphics with mass-conserving thermodynamics, soil hydrology, plant biochemistry, and agent-based microfauna ecology.

> **Live Simulation (GitHub Pages):** https://normandra.github.io/forest-in-a-jar/

## State-of-the-Art Physics & Biology Engine (`src/sim/`)

1. **Greenhouse Thermodynamics (`thermodynamics.js`)**
   - Diurnal solar forcing (natural windowsill arc or 14h LED grow-lamp mode).
   - Coupled thermal network tracking `T_air`, high-inertia `T_soil`, transpiration-cooled `T_leaf`, and directional `T_glass_sun` / `T_glass_shade`, plus open-lid ventilation exchange.

2. **Mass-Conserving Closed-Loop Hydrology (`hydrology.js`)**
   - **van Genuchten–Mualem** 4-horizon soil water retention curve ($\theta(\psi)$, unsaturated hydraulic conductivity $K(\Theta)$) coupling the visible LECA false-bottom water table, activated charcoal layer, humus substrate, and poikilohydric moss mat.
   - **Evapotranspiration & Dew Condensation:** Kelvin-equation soil evaporation, Medlyn stomatal transpiration, Magnus–Tetens vapor pressure / dew point, directional glass condensation, and gravity droplet runoff back to soil with machine-precision water mass conservation.

3. **Biogeochemistry & Plant Physiology (`biogeochemistry.js`)**
   - **Farquhar–von Caemmerer–Berry (FvCB)** $\text{C}_3$ photosynthesis ($W_c$, $W_j$, $W_p$) with Arrhenius temperature kinetics, Medlyn stomatal coupling, and $\beta(\psi)$ soil water stress driving *Fittonia* turgor wilting and recovery.
   - Closed-loop stoichiometric $\text{CO}_2 \leftrightarrow \text{O}_2$ exchange, leaf litterfall, mineralization & nitrification ($\text{NH}_4^+ \to \text{NO}_3^-$), activated-charcoal toxin scrubbing, saprotrophic mycelium, and opportunistic mold dynamics.

4. **Spatial Agent-Based Clean-Up Crew (`ecology.js`)**
   - 20×20 spatial floor patch grid populated by autonomous **Springtails** (*Collembola*, chemotactically grazing mold blooms with parabolic furcula jumps) and **Dwarf White Isopods** (*Trichorhina tomentosa*, fragmenting leaf litter into nutrient-rich frass).

## Hyper-Realistic WebGL2 Rendering (`src/render/`)

- **Refractive Borosilicate Glass & 2D Condensation Physics (`jarAndCondensation.js`):** `MeshPhysicalMaterial` (`transmission: 0.96`, `ior: 1.51`) driven by a live 2D fluid-droplet simulator that nucleates micro-fog, coalesces droplets ($r_{\text{new}} = \sqrt{r_1^2 + r_2^2}$), and slides gravity trails wiping clear streaks into live normal and roughness maps.
- **Backlit Subsurface Scattering Foliage (`flora.js`):** Custom `onBeforeCompile` SSS shader lighting ~3,400 instanced moss gametophyte tufts, sporophyte capsules, multi-frond arched ferns with coiled fiddleheads, turgor-responsive silver-veined *Fittonia albivenis*, trailing micro-vines, *Mycena* mushrooms, and dynamic surface mold patches.
- **Studio Lighting & Post-Processing (`environment.js`, `SceneManager.js`):** Baked `PMREMGenerator` sunlit-window studio reflections, `2048×2048` soft shadows, volumetric sunbeam cones, `ACESFilmicToneMapping`, and multisampled `HalfFloatType` `EffectComposer` + `UnrealBloomPass` + `OutputPass`.

## Local Development & Verification

Zero build step required (native ES modules + jsDelivr `three@0.172.0` import map):

```bash
# Run local static server
python3 -m http.server 8765

# Run automated physics & biology verification (macOS JavaScriptCore)
/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc -m tests/verify_sim.mjs
```
