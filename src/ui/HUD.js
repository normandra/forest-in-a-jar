/**
 * Observatory HUD controller: binds live simulation telemetry, sparkline charts,
 * interactive laboratory controls, camera/glass modes, and the Science modal.
 */
export class ObservatoryHUD {
  constructor(engine, sceneManager) {
    this.engine = engine;
    this.sceneManager = sceneManager;
    this.activeTab = 'atmo';
    this._uiAccum = 0;

    this.el = {
      sealDot: document.getElementById('seal-dot'),
      sealPill: document.getElementById('seal-pill'),
      clockPill: document.getElementById('clock-pill'),
      speedReadout: document.getElementById('speed-readout'),
      massBadge: document.getElementById('mass-badge'),
      valTemp: document.getElementById('val-temp'),
      valRh: document.getElementById('val-rh'),
      valDew: document.getElementById('val-dew'),
      valGas: document.getElementById('val-gas'),
      valSoil: document.getElementById('val-soil'),
      valPar: document.getElementById('val-par'),
      valTurgor: document.getElementById('val-turgor'),
      valMold: document.getElementById('val-mold'),
      valFauna: document.getElementById('val-fauna'),
      valN: document.getElementById('val-n'),
      chartCanvas: document.getElementById('telemetry-chart'),
      chartLegend: document.getElementById('chart-legend'),
      btnLid: document.getElementById('btn-lid'),
      presetSelect: document.getElementById('preset-select'),
      sliderTemp: document.getElementById('slider-temp'),
      lblTemp: document.getElementById('lbl-temp'),
      sliderLight: document.getElementById('slider-light'),
      lblLight: document.getElementById('lbl-light'),
      chkGrow: document.getElementById('chk-growlamp'),
      hudDrawer: document.getElementById('hud-drawer'),
      btnToggleHud: document.getElementById('btn-toggle-hud'),
      scienceModal: document.getElementById('science-modal'),
      physicsBadge: document.getElementById('physics-badge'),
      interactButtons: document.getElementById('interact-buttons'),
      chkSound: document.getElementById('chk-sound'),
      photoBadge: document.getElementById('photo-badge'),
      hdriSelect: document.getElementById('hdri-select'),
      chkUltraFx: document.getElementById('chk-ultrafx'),
      btnCinemaPhoto: document.getElementById('btn-cinema-photo'),
      photoModal: document.getElementById('photo-modal'),
      photoStatus: document.getElementById('photo-status'),
      photoPreview: document.getElementById('photo-preview'),
      btnDownloadPhoto: document.getElementById('btn-download-photo'),
    };
    this.onDropObject = null;
    if (this.sceneManager.isMobile && this.el.chkUltraFx) {
      this.el.chkUltraFx.disabled = true;
      this.el.chkUltraFx.title = 'Desktop WebGL2 only';
    }

    this._bindEvents();
    this.syncControlsFromState();
    // Collapse HUD by default on narrow/mobile screens so the 3D jar is unobstructed
    this._wasCompact = window.innerWidth <= 900;
    if (this._wasCompact) {
      this.el.hudDrawer.classList.add('collapsed');
      this.el.btnToggleHud.textContent = 'Show Lab HUD';
      this.el.btnToggleHud.setAttribute('aria-expanded', 'false');
    }
    window.addEventListener('resize', () => {
      const compact = window.innerWidth <= 900;
      if (compact && !this._wasCompact) {
        this.el.hudDrawer.classList.add('collapsed');
        this.el.btnToggleHud.textContent = 'Show Lab HUD';
        this.el.btnToggleHud.setAttribute('aria-expanded', 'false');
      }
      this._wasCompact = compact;
    });
    this.update(1.0);
  }

  _bindEvents() {
    // Toggle HUD collapse
    this.el.btnToggleHud.addEventListener('click', () => {
      const collapsed = this.el.hudDrawer.classList.toggle('collapsed');
      this.el.btnToggleHud.textContent = collapsed ? 'Show Lab HUD' : 'Hide Lab HUD';
      this.el.btnToggleHud.setAttribute('aria-expanded', String(!collapsed));
    });

    // Science & Model Modal
    document.getElementById('btn-science').addEventListener('click', () => {
      this.el.scienceModal.classList.remove('hidden');
    });
    document.getElementById('btn-close-modal').addEventListener('click', () => {
      this.el.scienceModal.classList.add('hidden');
    });
    this.el.scienceModal.addEventListener('click', (e) => {
      if (e.target === this.el.scienceModal) this.el.scienceModal.classList.add('hidden');
    });

    // Camera Presets
    const camContainer = document.getElementById('camera-buttons');
    camContainer.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-cam]');
      if (!btn) return;
      camContainer.querySelectorAll('button').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      this.sceneManager.setCameraPreset(btn.dataset.cam);
    });

    // Glass Display Modes
    const glassContainer = document.getElementById('glass-buttons');
    glassContainer.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-glass]');
      if (!btn) return;
      glassContainer.querySelectorAll('button').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      this.sceneManager.jar.setDisplayMode(btn.dataset.glass);
    });

    // Time-lapse Speed
    const speedContainer = document.getElementById('speed-buttons');
    speedContainer.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-speed]');
      if (!btn) return;
      speedContainer.querySelectorAll('button').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const spd = Number(btn.dataset.speed);
      this.engine.setTimeScale(spd);
      this.el.speedReadout.textContent = spd === 0 ? 'PAUSED' : `${spd.toLocaleString()}×`;
    });

    // Scenario Preset
    this.el.presetSelect.addEventListener('change', () => {
      const curSpeed = this.engine.state.timeScale;
      this.engine.loadPreset(this.el.presetSelect.value);
      this.engine.setTimeScale(curSpeed);
      this.syncControlsFromState();
      this.update(1.0);
    });

    // Lab Actions
    this.el.btnLid.addEventListener('click', () => {
      this.engine.toggleLid();
      this.syncControlsFromState();
    });

    document.getElementById('btn-mist').addEventListener('click', () => {
      this.engine.mist(18.0);
      this.sceneManager.triggerMistSpray();
    });

    document.getElementById('btn-springtails').addEventListener('click', () => {
      this.engine.addSpringtails(15);
    });

    document.getElementById('btn-isopods').addEventListener('click', () => {
      this.engine.addIsopods(4);
    });

    document.getElementById('btn-litter').addEventListener('click', () => {
      this.engine.addLeafLitter(1.5);
    });

    document.getElementById('btn-reset').addEventListener('click', () => {
      const curSpeed = this.engine.state.timeScale;
      this.engine.loadPreset(this.el.presetSelect.value);
      this.engine.setTimeScale(curSpeed);
      this.sceneManager.rebuildJar();
      this.syncControlsFromState();
    });

    // Pointer Interaction Mode Bar (Orbit / Grab Jar / Drop Pebble)
    if (this.el.interactButtons) {
      this.el.interactButtons.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-interact]');
        if (!btn) return;
        this.setInteractMode(btn.dataset.interact);
      });
    }

    // Jar Physics Action Buttons
    document.getElementById('btn-tap')?.addEventListener('click', () => {
      this.sceneManager.tapJarCenter();
    });
    document.getElementById('btn-shake')?.addEventListener('click', () => {
      this.sceneManager.shakeJar();
    });
    document.getElementById('btn-flip-pour')?.addEventListener('click', () => {
      this.sceneManager.flipAndPourJar();
    });
    document.getElementById('btn-smash')?.addEventListener('click', () => {
      this.sceneManager.smashJar();
    });
    document.getElementById('btn-drop-pebble')?.addEventListener('click', () => {
      if (this.onDropObject) this.onDropObject();
      else this.sceneManager.dropPebble('random');
    });
    document.getElementById('btn-center-jar')?.addEventListener('click', () => {
      this.sceneManager.rebuildJar();
      if (!this.engine.state.sealed) {
        this.engine.state.sealed = true;
        this.syncControlsFromState();
      }
    });
    this.el.chkSound?.addEventListener('change', () => {
      this.sceneManager.setSoundMuted(!this.el.chkSound.checked);
    });

    // Photorealism & Look Controls
    this.el.hdriSelect?.addEventListener('change', async () => {
      const val = this.el.hdriSelect.value;
      if (this.el.photoBadge) this.el.photoBadge.textContent = 'Loading HDRI…';
      await this.sceneManager.setHdriPreset(val);
      this.setPhotoBadge(this.sceneManager.photorealism.status);
    });

    this.el.chkUltraFx?.addEventListener('change', () => {
      const active = this.sceneManager.setUltraFx(this.el.chkUltraFx.checked);
      this.el.chkUltraFx.checked = active;
    });

    this.el.btnCinemaPhoto?.addEventListener('click', () => this.triggerCinemaPhoto());
    document.getElementById('btn-close-photo')?.addEventListener('click', () => {
      this.el.photoModal?.classList.add('hidden');
    });
    this.el.photoModal?.addEventListener('click', (e) => {
      if (e.target === this.el.photoModal) this.el.photoModal.classList.add('hidden');
    });

    // Environment Sliders
    this.el.sliderTemp.addEventListener('input', () => {
      const val = Number(this.el.sliderTemp.value);
      this.el.lblTemp.textContent = `${val.toFixed(1)} °C`;
      this.engine.setEnvironment({ ambientTempC: val });
    });

    this.el.sliderLight.addEventListener('input', () => {
      const val = Number(this.el.sliderLight.value);
      this.el.lblLight.textContent = `${val.toFixed(2)}×`;
      this.engine.setEnvironment({ lightIntensityScale: val });
    });

    this.el.chkGrow.addEventListener('change', () => {
      this.engine.setEnvironment({ growLightMode: this.el.chkGrow.checked });
    });

    // Telemetry Chart Tabs
    const tabContainer = document.getElementById('chart-tabs');
    tabContainer.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-tab]');
      if (!btn) return;
      tabContainer.querySelectorAll('button').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      this.activeTab = btn.dataset.tab;
      this.drawChart();
    });
  }

  setInteractMode(mode) {
    this.sceneManager.setInteractMode(mode);
    if (!this.el.interactButtons) return;
    this.el.interactButtons.querySelectorAll('button[data-interact]').forEach((b) => {
      b.classList.toggle('active', b.dataset.interact === mode);
    });
  }

  setPhysicsBadge(info) {
    if (!this.el.physicsBadge || !info) return;
    const base =
      info.backend === 'rapier-wasm'
        ? `Rapier3D${info.version ? ` v${info.version}` : ''}`
        : 'Fallback 3D';
    let suffix = '';
    if (info.glassState === 'shattered') suffix = ' · Shattered';
    else if (info.glassState === 'cracked') suffix = ' · Cracked';
    else if (info.soilFillFrac !== undefined && info.soilFillFrac < 0.96) {
      suffix = ` · Spilled ${Math.round((1 - info.soilFillFrac) * 100)}%`;
    }
    this.el.physicsBadge.textContent = `${base}${suffix}`;
    this.el.physicsBadge.classList.toggle('muted', info.backend !== 'rapier-wasm');
  }

  setPhotoBadge(st) {
    if (!this.el.photoBadge || !st) return;
    if (st.loadedModels >= st.totalModels && st.hdriLoaded && st.pbrLoaded) {
      this.el.photoBadge.textContent = `CC0 Scans ${st.loadedModels}/${st.totalModels}`;
      this.el.photoBadge.classList.remove('muted');
    } else if (st.loadedModels > 0 || st.hdriLoaded || st.pbrLoaded) {
      this.el.photoBadge.textContent = `Scans ${st.loadedModels}/${st.totalModels}`;
      this.el.photoBadge.classList.remove('muted');
    } else {
      this.el.photoBadge.textContent = 'Procedural PBR';
      this.el.photoBadge.classList.add('muted');
    }
  }

  async triggerCinemaPhoto() {
    if (!this.el.photoModal) return null;
    this.el.photoModal.classList.remove('hidden');
    if (this.el.photoStatus) this.el.photoStatus.textContent = 'Accumulating 32 thin-lens samples… 0/32';
    const res = await this.sceneManager.captureCinemaPhoto((cur, total, url) => {
      if (this.el.photoStatus) this.el.photoStatus.textContent = `Accumulating optical bokeh + soft shadows… ${cur}/${total}`;
      if (url && this.el.photoPreview) this.el.photoPreview.src = url;
    });
    if (res && res.dataUrl) {
      if (this.el.photoPreview) this.el.photoPreview.src = res.dataUrl;
      if (this.el.btnDownloadPhoto) this.el.btnDownloadPhoto.href = res.dataUrl;
      if (this.el.photoStatus) {
        this.el.photoStatus.textContent = `Completed ${res.samples}× render (${res.width}×${res.height} PNG)`;
      }
    }
    return res;
  }

  syncControlsFromState() {
    const s = this.engine.state;
    this.el.presetSelect.value = s.presetId;
    this.el.sliderTemp.value = s.ambientTempC;
    this.el.lblTemp.textContent = `${s.ambientTempC.toFixed(1)} °C`;
    this.el.sliderLight.value = s.lightIntensityScale;
    this.el.lblLight.textContent = `${s.lightIntensityScale.toFixed(2)}×`;
    this.el.chkGrow.checked = s.growLightMode;
    this.el.btnLid.textContent = s.sealed ? 'Open Cork Lid' : 'Seal Cork Lid';
    this.el.sealPill.textContent = s.sealed ? 'SEALED' : 'VENTED';
    this.el.sealDot.classList.toggle('open', !s.sealed);
    this.setPhysicsBadge(this.sceneManager.physics.getDebugInfo());
  }

  update(dtReal) {
    this._uiAccum += dtReal;
    if (this._uiAccum < 0.1) return;
    this._uiAccum = 0;

    const s = this.engine.state;
    const hrs = Math.floor(s.hourOfDay);
    const mins = Math.floor((s.hourOfDay - hrs) * 60);
    const hh = String(hrs).padStart(2, '0');
    const mm = String(mins).padStart(2, '0');

    this.el.clockPill.textContent = `Day ${s.dayCount.toFixed(1)} · ${hh}:${mm}`;
    this.el.btnLid.textContent = s.sealed ? 'Open Cork Lid' : 'Seal Cork Lid';
    this.el.sealPill.textContent = s.sealed ? 'SEALED' : 'VENTED';
    this.el.sealDot.classList.toggle('open', !s.sealed);
    this.setPhysicsBadge(this.sceneManager.physics.getDebugInfo());

    const mb = this.engine.checkMassBalance();
    this.el.massBadge.textContent = `H₂O Δ ${mb.waterResidualG.toFixed(4)}g`;

    this.el.valTemp.textContent = `${s.airTempC.toFixed(1)}° / ${s.soilTempC.toFixed(1)}°C`;
    this.el.valRh.textContent = `${s.relativeHumidityPct.toFixed(1)}%`;
    this.el.valDew.textContent = `${s.dewPointC.toFixed(1)}° / ${s.glassMeanTempC.toFixed(1)}°C`;
    this.el.valGas.textContent = `${Math.round(s.co2Ppm)} ppm / ${s.o2Pct.toFixed(2)}%`;
    const crustPct = s.soilLayerThetaEff ? Math.round(s.soilLayerThetaEff[0] * 100) : Math.round(s.soilThetaEff * 100);
    this.el.valSoil.textContent = `${(s.soilTheta * 100).toFixed(1)}% · Crust ${crustPct}%`;
    this.el.valPar.textContent = `${Math.round(s.parUmolM2S)} µmol`;
    this.el.valTurgor.textContent = `${Math.round(s.turgor * 100)}%`;
    this.el.valMold.textContent = `${(s.moldC * 1000).toFixed(0)} / ${(s.myceliumC * 1000).toFixed(0)} mg`;
    this.el.valFauna.textContent = `${s.springtailCount} / ${s.isopodCount}`;
    this.el.valN.textContent = `${(s.nitrateN * 1000).toFixed(0)} / ${(s.ammoniumN * 1000).toFixed(0)} mg`;

    this.drawChart();
  }

  drawChart() {
    const canvas = this.el.chartCanvas;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const hist = this.engine.history;
    if (hist.length < 2) {
      this.el.chartLegend.textContent = 'Accumulating telemetry...';
      return;
    }

    // Subtle horizontal gridlines
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    for (let g = 1; g <= 3; g++) {
      const gy = (h * g) / 4;
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(w, gy);
      ctx.stroke();
    }

    let series = [];
    if (this.activeTab === 'atmo') {
      series = [
        { key: 'co2Ppm', color: '#f6ad55', label: `CO₂ ${Math.round(hist[hist.length - 1].co2Ppm)}ppm` },
        { key: 'o2Pct', color: '#68d391', label: `O₂ ${hist[hist.length - 1].o2Pct.toFixed(2)}%` },
      ];
    } else if (this.activeTab === 'hydro') {
      series = [
        { key: 'rhPct', color: '#63b3ed', label: `RH ${hist[hist.length - 1].rhPct.toFixed(0)}%` },
        { key: 'condensateG', color: '#b794f4', label: `Dew ${hist[hist.length - 1].condensateG.toFixed(2)}g` },
        { key: 'soilThetaPct', color: '#68d391', label: `Soil θ ${hist[hist.length - 1].soilThetaPct.toFixed(0)}%` },
      ];
    } else if (this.activeTab === 'eco') {
      series = [
        { key: 'moldC', color: '#feb2b2', label: `Mold ${(hist[hist.length - 1].moldC * 1000).toFixed(0)}mg` },
        { key: 'springtails', color: '#9ae6b4', label: `Spr ${hist[hist.length - 1].springtails}` },
        { key: 'isopods', color: '#fbd38d', label: `Iso ${hist[hist.length - 1].isopods}` },
      ];
    } else {
      series = [
        { key: 'plantC', color: '#68d391', label: `Flora ${hist[hist.length - 1].plantC.toFixed(1)}g` },
        { key: 'litterC', color: '#d69e2e', label: `Litter ${hist[hist.length - 1].litterC.toFixed(1)}g` },
      ];
    }

    for (const ser of series) {
      let min = Infinity;
      let max = -Infinity;
      for (const pt of hist) {
        const v = pt[ser.key];
        if (v < min) min = v;
        if (v > max) max = v;
      }
      const span = Math.max(1e-5, max - min);
      const padMin = min - span * 0.1;
      const padSpan = span * 1.2;

      ctx.strokeStyle = ser.color;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      for (let i = 0; i < hist.length; i++) {
        const x = (i / (hist.length - 1)) * (w - 8) + 4;
        const norm = (hist[i][ser.key] - padMin) / padSpan;
        const y = h - 6 - norm * (h - 12);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    this.el.chartLegend.innerHTML = series
      .map((s) => `<span style="color:${s.color}">● ${s.label}</span>`)
      .join('');
  }
}
