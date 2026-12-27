// GRAVITAS — procedural audio: adaptive generative soundtrack + synthesized SFX
(function () {
  const G = (window.GVT = window.GVT || {});
  const M = G.math;

  const midi2f = (m) => 440 * Math.pow(2, (m - 69) / 12);
  // A minor pentatonic
  const SCALE = [57, 60, 62, 64, 67];
  const CHORDS = [
    [45, 52, 57, 60], // Am
    [41, 48, 57, 60], // Fmaj7
    [48, 55, 60, 64], // C
    [43, 50, 59, 62], // G
  ];

  const A = (G.Audio = {
    ok: false,
    muted: false,
    I: 0.1, // musical intensity 0..1
    lowHp: false,

    init() {
      if (this.ok) return;
      let ctx;
      try {
        ctx = new (window.AudioContext || window.webkitAudioContext)();
      } catch (e) {
        return;
      }
      this.ctx = ctx;
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      this.ok = true;

      // master chain: buses -> filter (slowmo/death sweep) -> compressor -> out
      this.filter = ctx.createBiquadFilter();
      this.filter.type = 'lowpass';
      this.filter.frequency.value = 18000;
      this.comp = ctx.createDynamicsCompressor();
      this.comp.threshold.value = -14;
      this.comp.ratio.value = 5;
      this.master = ctx.createGain();
      this.master.gain.value = 0.85;
      this.master.connect(this.filter);
      this.filter.connect(this.comp);
      this.comp.connect(ctx.destination);

      // shared noise buffer
      const sr = ctx.sampleRate;
      this.noiseBuf = ctx.createBuffer(1, sr * 2, sr);
      const nd = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

      // generated impulse response reverb
      const ir = ctx.createBuffer(2, sr * 2.6, sr);
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch);
        for (let i = 0; i < d.length; i++) {
          d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 2.4);
        }
      }
      this.rev = ctx.createConvolver();
      this.rev.buffer = ir;
      this.revGain = ctx.createGain();
      this.revGain.gain.value = 0.5;
      this.rev.connect(this.revGain);
      this.revGain.connect(this.master);

      this.mus = ctx.createGain();
      this.mus.gain.value = 0.75;
      this.mus.connect(this.master);
      this.sfxBus = ctx.createGain();
      this.sfxBus.gain.value = 1.0;
      this.sfxBus.connect(this.master);

      // dotted-8th feedback delay for arps
      this.dly = ctx.createDelay(1);
      this.dly.delayTime.value = 0.402;
      this.dlyFb = ctx.createGain();
      this.dlyFb.gain.value = 0.32;
      this.dlyIn = ctx.createGain();
      this.dlyIn.gain.value = 0.5;
      this.dlyIn.connect(this.dly);
      this.dly.connect(this.dlyFb);
      this.dlyFb.connect(this.dly);
      this.dly.connect(this.mus);

      // continuous pad (detuned saws, chord glides)
      this.padGain = ctx.createGain();
      this.padGain.gain.value = 0.0;
      this.padFilt = ctx.createBiquadFilter();
      this.padFilt.type = 'lowpass';
      this.padFilt.frequency.value = 620;
      this.padFilt.Q.value = 0.8;
      this.padGain.connect(this.padFilt);
      this.padFilt.connect(this.mus);
      this.padFilt.connect(this.rev);
      this.padOscs = [];
      const c0 = CHORDS[0];
      for (let i = 0; i < 4; i++) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = midi2f(c0[i]);
        o.detune.value = (i % 2 ? 6 : -6);
        const g = ctx.createGain();
        g.gain.value = 0.045;
        o.connect(g);
        g.connect(this.padGain);
        o.start();
        this.padOscs.push(o);
      }
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.07;
      const lfoG = ctx.createGain();
      lfoG.gain.value = 260;
      lfo.connect(lfoG);
      lfoG.connect(this.padFilt.frequency);
      lfo.start();

      // tractor beam voice (continuous, gain-driven)
      this.tOsc1 = ctx.createOscillator();
      this.tOsc1.type = 'sawtooth';
      this.tOsc1.frequency.value = 46;
      this.tOsc2 = ctx.createOscillator();
      this.tOsc2.type = 'sine';
      this.tOsc2.frequency.value = 93;
      this.tFilt = ctx.createBiquadFilter();
      this.tFilt.type = 'lowpass';
      this.tFilt.frequency.value = 240;
      this.tFilt.Q.value = 6;
      this.tGain = ctx.createGain();
      this.tGain.gain.value = 0;
      this.tOsc1.connect(this.tFilt);
      this.tOsc2.connect(this.tFilt);
      this.tFilt.connect(this.tGain);
      this.tGain.connect(this.sfxBus);
      this.tOsc1.start();
      this.tOsc2.start();

      // black hole rumble (continuous)
      const bSrc = ctx.createBufferSource();
      bSrc.buffer = this.noiseBuf;
      bSrc.loop = true;
      this.bFilt = ctx.createBiquadFilter();
      this.bFilt.type = 'lowpass';
      this.bFilt.frequency.value = 68;
      this.bFilt.Q.value = 1.4;
      this.bGain = ctx.createGain();
      this.bGain.gain.value = 0;
      bSrc.connect(this.bFilt);
      this.bFilt.connect(this.bGain);
      this.bGain.connect(this.sfxBus);
      bSrc.start();

      // sequencer
      this.bpm = 112;
      this.step = 0;
      this.nextT = ctx.currentTime + 0.12;
      this.timer = setInterval(() => this._tick(), 25);
      this._impactT = 0;
    },

    // ---------- sequencer ----------
    _tick() {
      if (!this.ok) return;
      const ctx = this.ctx;
      const spb = 60 / this.bpm / 4; // 16th note
      while (this.nextT < ctx.currentTime + 0.14) {
        this._schedule(this.step, this.nextT);
        this.nextT += spb;
        this.step++;
      }
    },

    _schedule(s, t) {
      const I = this.I;
      // chord change every 2 bars
      if (s % 32 === 0) {
        const ch = CHORDS[(s >> 5) % CHORDS.length];
        for (let i = 0; i < 4; i++) {
          this.padOscs[i].frequency.setTargetAtTime(midi2f(ch[i]), t, 0.6);
        }
        this._chord = ch;
      }
      const root = (this._chord || CHORDS[0])[0];
      // sub bass on beats
      if (s % 8 === 0 && I > 0.06) {
        this._blip(this.mus, t, midi2f(root - 12), 0.42, 'sine', 0.20 + I * 0.10);
      }
      // kick
      if (I > 0.2 && (s % 8 === 0 || (I > 0.62 && s % 16 === 14))) {
        this._kick(t, 0.5 + I * 0.3);
      }
      // hats
      if (I > 0.32 && s % 4 === 2) this._hat(t, 0.05 + I * 0.06);
      if (I > 0.75 && s % 2 === 1) this._hat(t, 0.025);
      // arpeggio
      if (s % 2 === 0 && Math.random() < 0.20 + I * 0.62) {
        const deg = SCALE[(Math.random() * SCALE.length) | 0];
        const oct = Math.random() < I * 0.5 ? 12 : 0;
        const g = this._blip(this.mus, t, midi2f(deg + oct), 0.16, 'triangle', 0.055 + I * 0.045);
        if (g) g.connect(this.dlyIn);
      }
      // shimmer
      if (I > 0.7 && s % 16 === 8) {
        const g = this._blip(this.mus, t, midi2f(SCALE[(Math.random() * 5) | 0] + 24), 0.5, 'sine', 0.035);
        if (g) g.connect(this.rev);
      }
      // heartbeat when at 1 shield
      if (this.lowHp && (s % 16 === 0 || s % 16 === 3)) this._kick(t, 0.42, 60);
    },

    // ---------- synthesis helpers ----------
    _blip(dest, t, freq, dur, type, gain) {
      if (!this.ok) return null;
      const ctx = this.ctx;
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(gain, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g);
      g.connect(dest);
      o.start(t);
      o.stop(t + dur + 0.05);
      return g;
    },

    _kick(t, gain, f0) {
      const ctx = this.ctx;
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(f0 || 150, t);
      o.frequency.exponentialRampToValueAtTime(38, t + 0.09);
      const g = ctx.createGain();
      g.gain.setValueAtTime(gain, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      o.connect(g);
      g.connect(this.mus);
      o.start(t);
      o.stop(t + 0.3);
    },

    _hat(t, gain) {
      const ctx = this.ctx;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.playbackRate.value = 1.6;
      const f = ctx.createBiquadFilter();
      f.type = 'highpass';
      f.frequency.value = 7000;
      const g = ctx.createGain();
      g.gain.setValueAtTime(gain, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
      src.connect(f);
      f.connect(g);
      g.connect(this.mus);
      src.start(t, Math.random() * 1.2, 0.08);
    },

    _noiseHit(t, dur, hpF, lpF, gain, dest) {
      const ctx = this.ctx;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = hpF;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = lpF;
      const g = ctx.createGain();
      g.gain.setValueAtTime(gain, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      src.connect(hp);
      hp.connect(lp);
      lp.connect(g);
      g.connect(dest || this.sfxBus);
      src.start(t, Math.random() * 1.0, dur + 0.05);
      return g;
    },

    // ---------- game hooks ----------
    setIntensity(v) {
      this.I = M.clamp(v, 0, 1);
      if (!this.ok) return;
      const t = this.ctx.currentTime;
      this.padGain.gain.setTargetAtTime(0.5 + this.I * 0.5, t, 0.8);
      this.padFilt.frequency.setTargetAtTime(480 + this.I * 1500, t, 1.2);
    },

    setSlow(x) {
      if (!this.ok) return;
      const f = M.lerp(18000, 640, M.clamp(x, 0, 1));
      this.filter.frequency.setTargetAtTime(f, this.ctx.currentTime, 0.08);
    },

    tractorSet(active, load) {
      if (!this.ok) return;
      const t = this.ctx.currentTime;
      if (this._trT !== undefined && t - this._trT < 0.08 && Math.abs(active - this._trA) < 0.01) return;
      this._trT = t;
      this._trA = active;
      this.tGain.gain.setTargetAtTime(active * 0.16, t, 0.07);
      this.tFilt.frequency.setTargetAtTime(200 + load * 1500, t, 0.12);
      this.tOsc1.frequency.setTargetAtTime(42 + load * 26, t, 0.15);
    },

    bhSet(level) {
      if (!this.ok) return;
      const t = this.ctx.currentTime;
      level = M.clamp(level, 0, 1);
      if (this._bhT !== undefined && t - this._bhT < 0.1 && Math.abs(level - this._bhL) < 0.03) return;
      this._bhT = t;
      this._bhL = level;
      this.bGain.gain.setTargetAtTime(level * 0.5, t, 0.2);
    },

    nova() {
      if (!this.ok) return;
      const ctx = this.ctx, t = ctx.currentTime;
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(170, t);
      o.frequency.exponentialRampToValueAtTime(36, t + 0.5);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.5, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
      o.connect(g);
      g.connect(this.sfxBus);
      g.connect(this.rev);
      o.start(t);
      o.stop(t + 0.7);
      this._noiseHit(t, 0.35, 300, 4200, 0.30);
    },

    impact(v) {
      if (!this.ok) return;
      const t = this.ctx.currentTime;
      if (t - this._impactT < 0.045) return; // rate limit
      this._impactT = t;
      v = M.clamp(v, 0, 1);
      this._noiseHit(t, 0.05 + v * 0.09, 100, 500 + v * 2600, 0.05 + v * 0.24);
      if (v > 0.35) this._blip(this.sfxBus, t, 70 + Math.random() * 60, 0.1, 'triangle', v * 0.16);
    },

    kill(combo) {
      if (!this.ok) return;
      const t = this.ctx.currentTime;
      const idx = combo % SCALE.length;
      const oct = Math.min(2, (combo / SCALE.length) | 0) * 12;
      const f = midi2f(SCALE[idx] + 12 + oct);
      const g = this._blip(this.sfxBus, t, f, 0.22, 'sine', 0.17);
      if (g) g.connect(this.rev);
      this._blip(this.sfxBus, t, f * 2, 0.1, 'square', 0.03);
    },

    shieldHit() {
      if (!this.ok) return;
      const ctx = this.ctx, t = ctx.currentTime;
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(240, t);
      o.frequency.exponentialRampToValueAtTime(58, t + 0.4);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.34, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
      o.connect(g);
      g.connect(this.sfxBus);
      g.connect(this.rev);
      o.start(t);
      o.stop(t + 0.5);
      this._noiseHit(t, 0.3, 150, 2000, 0.25);
    },

    pickup() {
      if (!this.ok) return;
      const t = this.ctx.currentTime;
      this._blip(this.sfxBus, t, midi2f(69), 0.12, 'sine', 0.14);
      this._blip(this.sfxBus, t + 0.07, midi2f(76), 0.2, 'sine', 0.14);
    },

    uiPick() {
      if (!this.ok) return;
      const t = this.ctx.currentTime;
      this._blip(this.sfxBus, t, 620, 0.08, 'sine', 0.1);
      this._blip(this.sfxBus, t + 0.06, 930, 0.14, 'sine', 0.1);
    },

    waveClear() {
      if (!this.ok) return;
      const t = this.ctx.currentTime;
      [0, 4, 7].forEach((st, i) => {
        const g = this._blip(this.mus, t + i * 0.09, midi2f(69 + st), 0.3, 'triangle', 0.12);
        if (g) g.connect(this.rev);
      });
    },

    riser(dur) {
      if (!this.ok) return;
      const ctx = this.ctx, t = ctx.currentTime;
      const g = this._noiseHit(t, dur, 200, 400, 0.001, this.sfxBus);
      // manual swell: separate path with rising bp
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 2.2;
      bp.frequency.setValueAtTime(180, t);
      bp.frequency.exponentialRampToValueAtTime(2600, t + dur);
      const gg = ctx.createGain();
      gg.gain.setValueAtTime(0.001, t);
      gg.gain.exponentialRampToValueAtTime(0.24, t + dur);
      gg.gain.exponentialRampToValueAtTime(0.001, t + dur + 0.12);
      src.connect(bp);
      bp.connect(gg);
      gg.connect(this.sfxBus);
      src.start(t);
      src.stop(t + dur + 0.2);
    },

    collapse() {
      if (!this.ok) return;
      const t = this.ctx.currentTime;
      this._kick(t, 0.9, 90);
      this._noiseHit(t, 0.8, 60, 900, 0.4, this.rev);
      this._noiseHit(t, 0.5, 60, 2400, 0.3);
    },

    gameover() {
      if (!this.ok) return;
      const ctx = this.ctx, t = ctx.currentTime;
      for (let i = 0; i < 3; i++) {
        const o = ctx.createOscillator();
        o.type = i ? 'sawtooth' : 'sine';
        const f0 = midi2f([57, 60, 64][i]);
        o.frequency.setValueAtTime(f0, t);
        o.frequency.exponentialRampToValueAtTime(f0 * 0.5, t + 1.8);
        const g = ctx.createGain();
        g.gain.setValueAtTime(i ? 0.07 : 0.2, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 2.0);
        o.connect(g);
        g.connect(this.sfxBus);
        g.connect(this.rev);
        o.start(t);
        o.stop(t + 2.1);
      }
      this._kick(t, 0.8, 110);
    },

    setMuted(m) {
      this.muted = m;
      if (this.ok) {
        this.master.gain.setTargetAtTime(m ? 0 : 0.85, this.ctx.currentTime, 0.05);
      }
    },

    suspend() {
      if (this.ok && this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
    },
    resume() {
      if (this.ok && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    },
  });
})();
