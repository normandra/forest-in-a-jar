/**
 * Pure Web Audio API procedural foley synthesizer for glass resonance, cork pops,
 * pouring dirt/pebbles, stress fractures, and shattering crystal impact.
 */
export class SoundFX {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this._lastRattleMs = 0;
  }

  _ensureCtx() {
    if (this.muted || typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      try {
        this.ctx = new AudioCtx();
      } catch (_err) {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
  }

  playGlassTap(strength = 0.8) {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const gainVal = Math.min(0.28, 0.08 + strength * 0.16);
    for (const [freq, decay, ratio] of [
      [1820, 0.19, 1.0],
      [2940, 0.13, 0.55],
      [4420, 0.07, 0.25],
    ]) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq + (Math.random() - 0.5) * 45, now);
      g.gain.setValueAtTime(gainVal * ratio, now);
      g.gain.exponentialRampToValueAtTime(0.0005, now + decay);
      osc.connect(g).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + decay + 0.02);
    }
  }

  playCorkPop() {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(510, now + 0.085);
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(g).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  playPebbleRattle(strength = 0.5) {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    const nowMs = performance.now();
    if (nowMs - this._lastRattleMs < 85) return;
    this._lastRattleMs = nowMs;

    const now = ctx.currentTime;
    const dur = 0.09;
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.35));
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1100 + Math.random() * 1400;
    filter.Q.value = 3.2;
    const g = ctx.createGain();
    g.gain.value = Math.min(0.18, 0.04 + strength * 0.12);
    src.connect(filter).connect(g).connect(ctx.destination);
    src.start(now);
  }

  playGlassCrack() {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const dur = 0.16;
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const click = i % 190 < 8 ? 1.0 : 0.25;
      ch[i] = (Math.random() * 2 - 1) * click * Math.exp(-i / (len * 0.25));
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2400;
    const g = ctx.createGain();
    g.gain.value = 0.28;
    src.connect(hp).connect(g).connect(ctx.destination);
    src.start(now);
    this.playGlassTap(1.1);
  }

  playGlassShatter() {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    // 1. Broadband crystalline burst
    const dur = 0.42;
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.22));
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1800;
    const g = ctx.createGain();
    g.gain.value = 0.34;
    src.connect(hp).connect(g).connect(ctx.destination);
    src.start(now);

    // 2. Cascading shard chimes
    for (let i = 0; i < 8; i++) {
      const delay = i * 0.028 + Math.random() * 0.015;
      const osc = ctx.createOscillator();
      const og = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(2200 + Math.random() * 3600, now + delay);
      og.gain.setValueAtTime(0.09, now + delay);
      og.gain.exponentialRampToValueAtTime(0.0005, now + delay + 0.16);
      osc.connect(og).connect(ctx.destination);
      osc.start(now + delay);
      osc.stop(now + delay + 0.18);
    }

    // 3. Heavy soil thud
    const sub = ctx.createOscillator();
    const sg = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(115, now);
    sub.frequency.exponentialRampToValueAtTime(38, now + 0.22);
    sg.gain.setValueAtTime(0.30, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    sub.connect(sg).connect(ctx.destination);
    sub.start(now);
    sub.stop(now + 0.25);
  }
}
