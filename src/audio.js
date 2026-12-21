// All the sounds are made with the Web Audio API, so there are no sound files to load.
export class Sound {
  constructor() {
    this.ready = false;
    this.lastJoint = 0;
    this.mode = 'electric'; // or 'steam'
  }

  setMode(mode) {
    this.mode = mode;
  }

  // A looping noise source through a filter, for steady hisses and roars.
  loopNoise(type, freq, q = 0.7) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.value = 0;
    src.connect(f).connect(g).connect(this.master);
    src.start(0, Math.random());
    return { src, f, g };
  }

  init() {
    if (this.ready) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);

    // Shared noise buffer.
    const len = ctx.sampleRate * 2;
    this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.04 * white) / 1.04; // brown-ish
      d[i] = white * 0.5 + last * 3;
    }

    // Wheels rumbling on the rails.
    this.roll = ctx.createBufferSource();
    this.roll.buffer = this.noiseBuf;
    this.roll.loop = true;
    this.rollFilter = ctx.createBiquadFilter();
    this.rollFilter.type = 'lowpass';
    this.rollFilter.frequency.value = 200;
    this.rollGain = ctx.createGain();
    this.rollGain.gain.value = 0;
    this.roll.connect(this.rollFilter).connect(this.rollGain).connect(this.master);
    this.roll.start();

    // Engine throb.
    this.engine = ctx.createOscillator();
    this.engine.type = 'sawtooth';
    this.engine.frequency.value = 40;
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 300;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engine.connect(this.engineFilter).connect(this.engineGain).connect(this.master);
    this.engine.start();

    // Electric motor whine that rises with speed.
    this.whine = ctx.createOscillator();
    this.whine.type = 'triangle';
    this.whine.frequency.value = 100;
    this.whineGain = ctx.createGain();
    this.whineGain.gain.value = 0;
    this.whine.connect(this.whineGain).connect(this.master);
    this.whine.start();

    // Brake squeal at low speed.
    this.squeal = ctx.createOscillator();
    this.squeal.type = 'sine';
    this.squeal.frequency.value = 2650;
    this.squealGain = ctx.createGain();
    this.squealGain.gain.value = 0;
    this.squeal.connect(this.squealGain).connect(this.master);
    this.squeal.start();

    // Steam engine: a gentle hiss, the roar of the fire, and the safety valve.
    this.hiss = this.loopNoise('highpass', 3200);
    this.roar = this.loopNoise('lowpass', 380, 0.5);
    this.safety = this.loopNoise('highpass', 2200, 0.4);

    // Yard: water pouring into the tender, and the turntable's motor.
    this.pour = this.loopNoise('bandpass', 900, 0.5);
    this.motor = ctx.createOscillator();
    this.motor.type = 'sawtooth';
    this.motor.frequency.value = 55;
    this.motorFilter = ctx.createBiquadFilter();
    this.motorFilter.type = 'lowpass';
    this.motorFilter.frequency.value = 260;
    this.motorGain = ctx.createGain();
    this.motorGain.gain.value = 0;
    this.motor.connect(this.motorFilter).connect(this.motorGain).connect(this.master);
    this.motor.start();

    // London mission: trains rushing past on the other line, and a chugging tractor.
    this.passing = this.loopNoise('lowpass', 420, 0.6);
    this.passHiss = this.loopNoise('bandpass', 1800, 0.5);
    this.tractorOsc = ctx.createOscillator();
    this.tractorOsc.type = 'sawtooth';
    this.tractorOsc.frequency.value = 38;
    const tf = ctx.createBiquadFilter();
    tf.type = 'lowpass';
    tf.frequency.value = 320;
    this.tractorGain = ctx.createGain();
    this.tractorGain.gain.value = 0;
    // A slow wobble in the volume makes it chug.
    const chug = ctx.createOscillator();
    chug.frequency.value = 7;
    const chugDepth = ctx.createGain();
    chugDepth.gain.value = 0;
    this.tractorChug = chugDepth;
    chug.connect(chugDepth).connect(this.tractorGain.gain);
    this.tractorOsc.connect(tf).connect(this.tractorGain).connect(this.master);
    this.tractorOsc.start();
    chug.start();

    this.ready = true;
  }

  resume() {
    if (this.ctx && this.ctx.state !== 'running') this.ctx.resume();
  }
  suspend() {
    if (this.ctx && this.ctx.state === 'running') this.ctx.suspend();
  }

  get now() {
    return this.ctx.currentTime;
  }

  update(dt, { speed, power, brake, tunnel, odometer, fire = 0, safety = 0 }) {
    if (!this.ready) return false;
    const t = this.now;
    const k = Math.min(1, speed / 25);
    const steam = this.mode === 'steam';
    this.tunnel = tunnel;
    this.rollFilter.frequency.setTargetAtTime(160 + speed * 22, t, 0.1);
    this.rollGain.gain.setTargetAtTime(k * 0.22 * (1 + tunnel * 0.9), t, 0.15);
    this.engine.frequency.setTargetAtTime(38 + power * 34 + speed * 0.6, t, 0.25);
    this.engineFilter.frequency.setTargetAtTime(220 + power * 600, t, 0.2);
    this.engineGain.gain.setTargetAtTime(steam ? 0 : 0.035 + power * 0.1, t, 0.25);
    this.whine.frequency.setTargetAtTime(80 + speed * 30, t, 0.1);
    this.whineGain.gain.setTargetAtTime(!steam && speed > 0.2 ? 0.006 + 0.018 * Math.min(1, speed / 8) * (0.35 + power) : 0, t, 0.15);
    this.hiss.g.gain.setTargetAtTime(steam ? 0.012 + power * 0.012 : 0, t, 0.3);
    this.roar.g.gain.setTargetAtTime(steam ? 0.03 + fire * 0.16 : 0, t, 0.15);
    this.roar.f.frequency.setTargetAtTime(300 + fire * 250 + Math.random() * 120, t, 0.05);
    this.safety.g.gain.setTargetAtTime(steam ? safety * 0.2 : 0, t, 0.12);
    const squeal = brake > 0.2 && speed > 0.3 && speed < 4.5 ? 0.025 * (1 - speed / 4.5) * brake : 0;
    this.squealGain.gain.setTargetAtTime(squeal, t, 0.08);
    this.squeal.frequency.setTargetAtTime(2600 + Math.sin(t * 7) * 60, t, 0.05);

    // Clickety-clack every rail joint, front bogie then back bogie.
    const joint = Math.floor(odometer / 18);
    let hit = false;
    if (joint !== this.lastJoint) {
      this.lastJoint = joint;
      if (speed > 0.8) {
        const vol = Math.min(1, speed / 14) * 0.5 * (1 + tunnel * 0.5);
        const gap = Math.min(0.5, 2.4 / speed);
        const bogie = Math.min(1.5, 13 / speed);
        for (const dtt of [0, gap, bogie, bogie + gap]) this.thump(t + dtt, vol);
        hit = true;
      }
    }
    return hit;
  }

  noise(start, dur, { type = 'bandpass', freq = 1000, q = 1, gain = 0.3, attack = 0.005 } = {}) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(gain, start + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(start, Math.random() * 1.5);
    src.stop(start + dur + 0.05);
  }

  tone(start, freq, dur, { type = 'sine', gain = 0.2, attack = 0.005, endFreq = null } = {}) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, start);
    if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, start + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(gain, start + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    o.connect(g).connect(this.master);
    o.start(start);
    o.stop(start + dur + 0.05);
  }

  thump(t, vol) {
    this.noise(t, 0.07, { freq: 1500, q: 0.8, gain: 0.35 * vol });
    this.tone(t, 110, 0.09, { gain: 0.45 * vol, endFreq: 60 });
  }

  // Two-tone train horn for as long as the button is held.
  hornOn() {
    if (!this.ready || this.horn) return;
    const ctx = this.ctx;
    const t = this.now;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, t);
    out.gain.exponentialRampToValueAtTime(0.32, t + 0.06);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 2200;
    const peak = ctx.createBiquadFilter();
    peak.type = 'peaking';
    peak.frequency.value = 700;
    peak.gain.value = 6;
    f.connect(peak).connect(out).connect(this.master);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 5.5;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 2.5;
    lfo.connect(lfoGain);
    const oscs = [311.1, 370, 466.2].map((freq, i) => {
      const o = ctx.createOscillator();
      o.type = i === 2 ? 'square' : 'sawtooth';
      o.frequency.value = freq;
      lfoGain.connect(o.frequency);
      const g = ctx.createGain();
      g.gain.value = i === 2 ? 0.08 : 0.3;
      o.connect(g).connect(f);
      o.start(t);
      return o;
    });
    lfo.start(t);
    this.horn = { out, oscs: [...oscs, lfo] };
  }

  hornOff() {
    if (!this.horn) return;
    const t = this.now;
    const { out, oscs } = this.horn;
    out.gain.cancelScheduledValues(t);
    out.gain.setValueAtTime(out.gain.value, t);
    out.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    for (const o of oscs) o.stop(t + 0.25);
    this.horn = null;
  }

  // ---------- Steam sounds ----------

  // One "chuff" from the chimney. Four per turn of the driving wheels.
  chuff(power, speed) {
    if (!this.ready) return;
    const t = this.now;
    const vol = (0.12 + power * 0.6) * (1 + (this.tunnel || 0) * 0.4);
    const dur = Math.max(0.07, Math.min(0.32, 0.32 - speed * 0.012));
    this.noise(t, dur, { type: 'bandpass', freq: 360 + power * 320 + speed * 6, q: 0.7, gain: 0.55 * vol, attack: 0.008 });
    this.noise(t, dur * 0.6, { type: 'highpass', freq: 2600, q: 0.5, gain: 0.1 * vol, attack: 0.004 });
    this.tone(t, 82, Math.min(0.12, dur), { gain: 0.22 * vol, endFreq: 45 });
  }

  // A three-note chime whistle for as long as the cord is pulled.
  whistleOn() {
    if (!this.ready || this.whistle) return;
    const ctx = this.ctx;
    const t = this.now;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, t);
    out.gain.exponentialRampToValueAtTime(0.3, t + 0.09);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 3800;
    lp.connect(out).connect(this.master);
    const nodes = [];
    const notes = [349.2, 440, 523.3];
    for (const f of notes) {
      for (const [type, detune, gain] of [
        ['triangle', 0, 0.16],
        ['sine', 3, 0.1],
        ['sawtooth', -2, 0.018],
      ]) {
        const o = ctx.createOscillator();
        o.type = type;
        o.detune.value = detune;
        o.frequency.setValueAtTime(f * 0.9, t);
        o.frequency.exponentialRampToValueAtTime(f, t + 0.16);
        const g = ctx.createGain();
        g.gain.value = gain;
        o.connect(g).connect(lp);
        o.start(t);
        nodes.push({ o, f });
      }
    }
    // Breathy steam in the whistle.
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1300;
    bp.Q.value = 0.8;
    const ng = ctx.createGain();
    ng.gain.value = 0.06;
    src.connect(bp).connect(ng).connect(lp);
    src.start(t);
    this.whistle = { out, nodes, src };
  }

  whistleOff() {
    if (!this.whistle) return;
    const t = this.now;
    const { out, nodes, src } = this.whistle;
    out.gain.cancelScheduledValues(t);
    out.gain.setValueAtTime(out.gain.value, t);
    out.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    for (const { o, f } of nodes) {
      o.frequency.cancelScheduledValues(t);
      o.frequency.setValueAtTime(o.frequency.value, t);
      o.frequency.exponentialRampToValueAtTime(f * 0.92, t + 0.3);
      o.stop(t + 0.35);
    }
    src.stop(t + 0.35);
    this.whistle = null;
  }

  // A big brass engine bell: clang, clang.
  steamBell() {
    if (!this.ready) return;
    const t = this.now;
    for (const dt of [0, 0.55]) {
      for (const [f, g, d] of [
        [520, 0.22, 1.8],
        [1295, 0.1, 1.1],
        [2110, 0.05, 0.6],
        [3080, 0.02, 0.3],
      ])
        this.tone(t + dt, f, d, { gain: g, attack: 0.002 });
    }
  }

  shovel() {
    if (!this.ready) return;
    const t = this.now;
    this.noise(t, 0.18, { type: 'bandpass', freq: 2400, q: 1.5, gain: 0.22 });
    this.noise(t + 0.45, 0.25, { type: 'bandpass', freq: 900, q: 0.8, gain: 0.25 });
    this.noise(t + 0.5, 0.7, { type: 'lowpass', freq: 500, q: 0.5, gain: 0.35, attack: 0.08 });
  }

  fireDoor() {
    if (!this.ready) return;
    const t = this.now;
    this.tone(t, 170, 0.14, { gain: 0.3, endFreq: 85 });
    this.noise(t, 0.06, { type: 'bandpass', freq: 1900, gain: 0.3 });
    this.tone(t + 0.02, 1240, 0.25, { gain: 0.03 });
  }

  // The guard's trilling pea whistle before the doors close.
  guardWhistle() {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = this.now;
    for (const [start, len] of [
      [0, 0.18],
      [0.26, 0.5],
    ]) {
      const o = ctx.createOscillator();
      o.frequency.value = 2900;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 26;
      const depth = ctx.createGain();
      depth.gain.value = 160;
      lfo.connect(depth).connect(o.frequency);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + start);
      g.gain.linearRampToValueAtTime(0.07, t + start + 0.02);
      g.gain.setValueAtTime(0.07, t + start + len - 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, t + start + len);
      o.connect(g).connect(this.master);
      o.start(t + start);
      lfo.start(t + start);
      o.stop(t + start + len + 0.05);
      lfo.stop(t + start + len + 0.05);
    }
  }

  cocks() {
    if (!this.ready) return;
    this.noise(this.now, 0.9, { type: 'highpass', freq: 1700, q: 0.5, gain: 0.2, attack: 0.03 });
  }

  bell() {
    if (!this.ready) return;
    const t = this.now;
    for (const dt of [0, 0.32]) {
      for (const [f, g, d] of [
        [1180, 0.22, 1.2],
        [2950, 0.08, 0.7],
        [4300, 0.04, 0.4],
      ])
        this.tone(t + dt, f, d, { gain: g });
    }
  }

  // "Ding-dong" when the doors open.
  doorChime() {
    if (!this.ready) return;
    const t = this.now;
    this.tone(t, 659.3, 1.0, { gain: 0.22 });
    this.tone(t, 1318.5, 0.5, { gain: 0.05 });
    this.tone(t + 0.42, 523.3, 1.3, { gain: 0.22 });
    this.tone(t + 0.42, 1046.5, 0.6, { gain: 0.05 });
  }

  announceChime() {
    if (!this.ready) return;
    const t = this.now;
    [784, 659.3, 523.3].forEach((f, i) => this.tone(t + i * 0.32, f, 0.9, { gain: 0.18 }));
  }

  beeps(n = 3) {
    if (!this.ready) return;
    const t = this.now;
    for (let i = 0; i < n; i++) this.tone(t + i * 0.3, 1050, 0.16, { type: 'square', gain: 0.05, attack: 0.01 });
  }

  pssh(delay = 0) {
    if (!this.ready) return;
    this.noise(this.now + delay, 0.8, { type: 'highpass', freq: 1800, q: 0.5, gain: 0.22, attack: 0.03 });
  }

  buzz() {
    if (!this.ready) return;
    this.tone(this.now, 180, 0.3, { type: 'square', gain: 0.06 });
  }

  click() {
    if (!this.ready) return;
    this.noise(this.now, 0.03, { type: 'highpass', freq: 2500, gain: 0.3 });
  }

  clunk() {
    if (!this.ready) return;
    const t = this.now;
    this.tone(t, 220, 0.08, { gain: 0.25, endFreq: 90 });
    this.noise(t, 0.04, { type: 'bandpass', freq: 3000, gain: 0.25 });
  }

  jingle() {
    if (!this.ready) return;
    const t = this.now;
    [523.3, 659.3, 784, 1046.5, 1318.5].forEach((f, i) => {
      this.tone(t + i * 0.11, f, 0.5, { type: 'triangle', gain: 0.2 });
    });
    this.tone(t + 0.6, 2093, 0.8, { gain: 0.06 });
  }

  // Water splashing (0..1) and the turntable motor (0..1).
  setYard(pour, motor) {
    if (!this.ready) return;
    const t = this.now;
    this.pour.g.gain.setTargetAtTime(pour * 0.16, t, 0.12);
    this.pour.f.frequency.setTargetAtTime(700 + Math.random() * 500, t, 0.05);
    this.motorGain.gain.setTargetAtTime(motor * 0.05, t, 0.15);
    this.motor.frequency.setTargetAtTime(48 + motor * 14, t, 0.2);
  }

  // The points moving over: a clack and a little whirr.
  points() {
    if (!this.ready) return;
    const t = this.now;
    this.noise(t, 0.25, { type: 'bandpass', freq: 600, q: 2, gain: 0.12, attack: 0.05 });
    this.tone(t + 0.22, 330, 0.09, { type: 'square', gain: 0.08, endFreq: 160 });
    this.noise(t + 0.22, 0.05, { type: 'bandpass', freq: 2600, gain: 0.3 });
  }

  // Running into the buffers or the coaches.
  bump(k = 1) {
    if (!this.ready) return;
    const t = this.now;
    k = Math.min(1, 0.3 + k);
    this.tone(t, 120, 0.25, { gain: 0.5 * k, endFreq: 45 });
    this.noise(t, 0.12, { type: 'lowpass', freq: 900, gain: 0.45 * k });
    this.noise(t + 0.01, 0.05, { type: 'bandpass', freq: 3200, gain: 0.25 * k });
  }

  // Couplings going on or off: a metal clank.
  couple() {
    if (!this.ready) return;
    const t = this.now;
    this.tone(t, 520, 0.18, { type: 'triangle', gain: 0.18, endFreq: 380 });
    this.tone(t, 1240, 0.12, { gain: 0.06 });
    this.noise(t, 0.06, { type: 'bandpass', freq: 2400, gain: 0.3 });
    this.tone(t + 0.12, 200, 0.12, { gain: 0.25, endFreq: 90 });
  }

  // ---------- London mission ----------

  // A train going past on the other line: a roar (0..1) for how close it is.
  setPassing(vol) {
    if (!this.ready) return;
    const t = this.now;
    this.passing.g.gain.setTargetAtTime(vol * 0.55, t, 0.08);
    this.passHiss.g.gain.setTargetAtTime(vol * 0.12, t, 0.08);
  }

  // The other train's horn: two notes, high then low.
  otherHorn(vol) {
    if (!this.ready || vol < 0.02) return;
    const t = this.now;
    for (const [at, f] of [
      [0, 392],
      [0.45, 311.1],
    ]) {
      this.tone(t + at, f, 0.42, { type: 'sawtooth', gain: 0.09 * vol, attack: 0.03 });
      this.tone(t + at, f * 1.5, 0.42, { type: 'square', gain: 0.025 * vol, attack: 0.03 });
    }
  }

  // Emergency stop: a big hiss of air and the brakes squealing.
  emergencyBrake() {
    if (!this.ready) return;
    const t = this.now;
    this.noise(t, 1.4, { type: 'highpass', freq: 1500, gain: 0.35, attack: 0.02 });
    this.noise(t + 0.1, 3.5, { type: 'bandpass', freq: 3100, q: 12, gain: 0.22, attack: 0.4 });
    this.tone(t + 0.2, 2650, 3.2, { type: 'triangle', gain: 0.05, attack: 0.5, endFreq: 2300 });
    this.tone(t, 150, 0.4, { gain: 0.3, endFreq: 70 });
  }

  // A sheep saying "baa".
  baa(vol = 1) {
    if (!this.ready || vol < 0.02) return;
    const t = this.now;
    const f0 = 260 + Math.random() * 120;
    const o = this.ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(f0, t);
    o.frequency.linearRampToValueAtTime(f0 * 0.92, t + 0.6);
    // Bleating wobble.
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 22;
    const lg = this.ctx.createGain();
    lg.gain.value = 18;
    lfo.connect(lg).connect(o.frequency);
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 1100;
    f.Q.value = 2;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.2 * vol, t + 0.06);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.65);
    o.connect(f).connect(g).connect(this.master);
    o.start(t);
    lfo.start(t);
    o.stop(t + 0.7);
    lfo.stop(t + 0.7);
  }

  // The sheepdog: woof!
  woof(vol = 1) {
    if (!this.ready || vol < 0.02) return;
    const t = this.now;
    this.tone(t, 420, 0.12, { type: 'sawtooth', gain: 0.14 * vol, endFreq: 260 });
    this.noise(t, 0.1, { type: 'bandpass', freq: 900, q: 1.5, gain: 0.2 * vol });
  }

  // The tractor's engine: 0 = off, 1 = idling, 2 = revving hard.
  setTractor(level) {
    if (!this.ready) return;
    const t = this.now;
    this.tractorGain.gain.setTargetAtTime(Math.min(1, level) * 0.06 + Math.max(0, level - 1) * 0.04, t, 0.15);
    this.tractorChug.gain.setTargetAtTime(level > 0 ? 0.03 : 0, t, 0.15);
    this.tractorOsc.frequency.setTargetAtTime(34 + level * 14, t, 0.2);
  }

  // Mission complete!
  fanfare() {
    if (!this.ready) return;
    const t = this.now;
    const notes = [
      [0, 523.3, 0.18],
      [0.18, 523.3, 0.18],
      [0.36, 523.3, 0.18],
      [0.54, 659.3, 0.5],
      [1.0, 587.3, 0.18],
      [1.18, 659.3, 0.18],
      [1.36, 784, 0.9],
    ];
    for (const [at, f, d] of notes) {
      this.tone(t + at, f, d + 0.1, { type: 'triangle', gain: 0.2 });
      this.tone(t + at, f / 2, d + 0.1, { type: 'sine', gain: 0.1 });
    }
    this.tone(t + 1.36, 1046.5, 1.2, { type: 'triangle', gain: 0.1 });
  }

  // The level crossing bell. vol 0..1; pitch > 1 when coming towards it (the Doppler effect).
  crossingDing(vol, pitch = 1) {
    if (!this.ready || vol <= 0.005) return;
    const t = this.now;
    this.tone(t, 960 * pitch, 0.35, { gain: 0.18 * vol });
    this.tone(t, 1920 * pitch, 0.2, { gain: 0.055 * vol });
  }
}
