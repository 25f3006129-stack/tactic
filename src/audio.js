// Procedural warm & organic Web Audio synthesizer for ROOFTOP POST.
// Zero external audio files. All sounds synthesized in real time.

const PENTATONIC_HZ = [
  523.25, // C5
  587.33, // D5
  659.25, // E5
  783.99, // G5
  880.0,  // A5
  1046.5, // C6
  1174.66,// D6
  1318.51,// E6
  1567.98,// G6
];

export class SoundEngine {
  constructor(initialMuted = false) {
    this.ctx = null;
    this.masterGain = null;
    this.windGain = null;
    this.windFilter = null;
    this.windWhistleGain = null;
    this.windWhistleFilter = null;
    this.noiseBuffer = null;
    this.brownBuffer = null;

    this.muted = Boolean(initialMuted);
    this.adMuted = false;
    this.unlocked = false;

    this.lastCreakRatio = 0;
    this.lastCreakTime = 0;
    this.lastScrapeTime = 0;
    this.lastUpdraftTime = 0;
    this.windActive = false;
  }

  unlock() {
    if (this.unlocked && this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    try {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.isEffectivelyMuted() ? 0 : 0.72;
      this.masterGain.connect(this.ctx.destination);

      this.noiseBuffer = this.createWhiteNoiseBuffer(2.0);
      this.brownBuffer = this.createBrownNoiseBuffer(3.0);

      this.setupWindBed();
      this.unlocked = true;
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    } catch {
      // Audio unavailable
    }
  }

  createWhiteNoiseBuffer(seconds) {
    const length = Math.floor(this.ctx.sampleRate * seconds);
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  createBrownNoiseBuffer(seconds) {
    const length = Math.floor(this.ctx.sampleRate * seconds);
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.04 * white) / 1.04;
      data[i] = last * 3.2;
    }
    return buffer;
  }

  setupWindBed() {
    // Soft rushing wind bed modulated by airspeed
    const src = this.ctx.createBufferSource();
    src.buffer = this.brownBuffer;
    src.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 260;
    filter.Q.value = 0.85;

    const gain = this.ctx.createGain();
    gain.gain.value = 0.0001;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start();

    this.windFilter = filter;
    this.windGain = gain;

    // Gentle airy whistle layer for fast dives/swoops
    const wSrc = this.ctx.createBufferSource();
    wSrc.buffer = this.noiseBuffer;
    wSrc.loop = true;

    const wFilter = this.ctx.createBiquadFilter();
    wFilter.type = 'bandpass';
    wFilter.frequency.value = 880;
    wFilter.Q.value = 6.0;

    const wGain = this.ctx.createGain();
    wGain.gain.value = 0.0001;

    wSrc.connect(wFilter);
    wFilter.connect(wGain);
    wGain.connect(this.masterGain);
    wSrc.start();

    this.windWhistleFilter = wFilter;
    this.windWhistleGain = wGain;
    this.windActive = true;
  }

  isEffectivelyMuted() {
    return this.muted || this.adMuted;
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    this.applyGain();
  }

  setAdMuted(adMuted) {
    this.adMuted = Boolean(adMuted);
    this.applyGain();
  }

  applyGain() {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const target = this.isEffectivelyMuted() ? 0 : 0.72;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(target, now, 0.03);
  }

  updateWind(speed, diving, active) {
    if (!this.ctx || !this.windActive) return;
    const now = this.ctx.currentTime;
    if (!active || this.isEffectivelyMuted()) {
      this.windGain.gain.setTargetAtTime(0.0001, now, 0.12);
      this.windWhistleGain.gain.setTargetAtTime(0.0001, now, 0.1);
      return;
    }

    const norm = Math.max(0, Math.min(1, (speed - 140) / 920));
    const freq = 190 + norm * 620 + (diving ? 180 : 0);
    const amp = 0.02 + norm * 0.24 + (diving ? 0.05 : 0);

    this.windFilter.frequency.setTargetAtTime(freq, now, 0.06);
    this.windGain.gain.setTargetAtTime(amp, now, 0.06);

    const whistleNorm = Math.max(0, Math.min(1, (speed - 520) / 600));
    this.windWhistleFilter.frequency.setTargetAtTime(760 + whistleNorm * 680 + (diving ? 240 : 0), now, 0.06);
    this.windWhistleGain.gain.setTargetAtTime(whistleNorm * (diving ? 0.055 : 0.028), now, 0.08);
  }

  resetStretch() {
    this.lastCreakRatio = 0;
  }

  // Wooden slingshot stretch creak — triggers short organic wooden grains as pull changes
  playStretchCreak(pullRatio) {
    if (!this.ctx || this.isEffectivelyMuted()) return;
    const now = this.ctx.currentTime;
    const delta = Math.abs(pullRatio - this.lastCreakRatio);
    if (delta < 0.085 || now - this.lastCreakTime < 0.058) return;

    this.lastCreakRatio = pullRatio;
    this.lastCreakTime = now;

    // Warm resonant wood tick + pitch rising with tension
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    const baseFreq = 115 + pullRatio * 145;
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.32, now + 0.045);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 340 + pullRatio * 480;
    filter.Q.value = 4.2;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.055 + pullRatio * 0.05, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.06);

    // Subtle taut fiber rasp
    const nSrc = this.ctx.createBufferSource();
    nSrc.buffer = this.noiseBuffer;
    const nFilter = this.ctx.createBiquadFilter();
    nFilter.type = 'bandpass';
    nFilter.frequency.value = 900 + pullRatio * 900;
    nFilter.Q.value = 5.5;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, now);
    nGain.gain.linearRampToValueAtTime(0.025 + pullRatio * 0.03, now + 0.006);
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.036);

    nSrc.connect(nFilter);
    nFilter.connect(nGain);
    nGain.connect(this.masterGain);
    nSrc.start(now);
    nSrc.stop(now + 0.04);
  }

  // Snappy elastic twang + warm wooden fork knock + paper whoosh
  playLaunch(power = 0.8) {
    if (!this.ctx || this.isEffectivelyMuted()) return;
    const now = this.ctx.currentTime;
    const p = Math.max(0.25, Math.min(1.2, power));

    // Elastic rubber twang
    const twang = this.ctx.createOscillator();
    twang.type = 'triangle';
    twang.frequency.setValueAtTime(220 + p * 110, now);
    twang.frequency.exponentialRampToValueAtTime(92, now + 0.14);
    twang.frequency.exponentialRampToValueAtTime(118, now + 0.24);

    const tGain = this.ctx.createGain();
    tGain.gain.setValueAtTime(0.0001, now);
    tGain.gain.linearRampToValueAtTime(0.26 * p, now + 0.008);
    tGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);

    twang.connect(tGain);
    tGain.connect(this.masterGain);
    twang.start(now);
    twang.stop(now + 0.3);

    // Warm harmonic snap
    const snap = this.ctx.createOscillator();
    snap.type = 'sine';
    snap.frequency.setValueAtTime(390 + p * 140, now);
    snap.frequency.exponentialRampToValueAtTime(150, now + 0.09);
    const sGain = this.ctx.createGain();
    sGain.gain.setValueAtTime(0.12 * p, now);
    sGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);
    snap.connect(sGain);
    sGain.connect(this.masterGain);
    snap.start(now);
    snap.stop(now + 0.11);

    // Paper wing flutter burst
    const nSrc = this.ctx.createBufferSource();
    nSrc.buffer = this.noiseBuffer;
    const nFilter = this.ctx.createBiquadFilter();
    nFilter.type = 'bandpass';
    nFilter.frequency.setValueAtTime(600, now);
    nFilter.frequency.exponentialRampToValueAtTime(1800, now + 0.12);
    nFilter.Q.value = 1.4;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, now);
    nGain.gain.linearRampToValueAtTime(0.18 * p, now + 0.02);
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);

    nSrc.connect(nFilter);
    nFilter.connect(nGain);
    nGain.connect(this.masterGain);
    nSrc.start(now);
    nSrc.stop(now + 0.24);
  }

  // Subtle paper tuck on dive press
  playDiveTuck() {
    if (!this.ctx || this.isEffectivelyMuted()) return;
    const now = this.ctx.currentTime;
    const nSrc = this.ctx.createBufferSource();
    nSrc.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1500, now);
    filter.frequency.exponentialRampToValueAtTime(520, now + 0.08);
    filter.Q.value = 1.6;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.09, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);

    nSrc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    nSrc.start(now);
    nSrc.stop(now + 0.1);
  }

  // Silky paper swoop rush when releasing dive energy
  playSwoop(energyRatio = 0.5) {
    if (!this.ctx || this.isEffectivelyMuted() || energyRatio < 0.16) return;
    const now = this.ctx.currentTime;
    const nSrc = this.ctx.createBufferSource();
    nSrc.buffer = this.brownBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(360, now);
    filter.frequency.exponentialRampToValueAtTime(1180 + energyRatio * 520, now + 0.22);
    filter.Q.value = 1.3;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.16 * energyRatio + 0.05, now + 0.06);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);

    nSrc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    nSrc.start(now);
    nSrc.stop(now + 0.36);

    // Subtle warm marimba lift note on strong swoop
    if (energyRatio > 0.42) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(330 + energyRatio * 180, now);
      osc.frequency.exponentialRampToValueAtTime(490 + energyRatio * 220, now + 0.16);
      const oGain = this.ctx.createGain();
      oGain.gain.setValueAtTime(0.0001, now);
      oGain.gain.linearRampToValueAtTime(0.065 * energyRatio, now + 0.02);
      oGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      osc.connect(oGain);
      oGain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.24);
    }
  }

  // Bouncy canvas "thump-boing" on striped café awnings
  playAwningBounce(combo = 1, superBounce = false) {
    if (!this.ctx || this.isEffectivelyMuted()) return;
    const now = this.ctx.currentTime;
    const boost = Math.min(combo, 8) * 0.055;

    // Warm fabric thump
    const thump = this.ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(superBounce ? 175 : 150, now);
    thump.frequency.exponentialRampToValueAtTime(58, now + 0.12);
    const tGain = this.ctx.createGain();
    tGain.gain.setValueAtTime(0.0001, now);
    tGain.gain.linearRampToValueAtTime(superBounce ? 0.36 : 0.28, now + 0.006);
    tGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    thump.connect(tGain);
    tGain.connect(this.masterGain);
    thump.start(now);
    thump.stop(now + 0.18);

    // Taut spring boing
    const boing = this.ctx.createOscillator();
    boing.type = 'triangle';
    const pitchMul = 1 + boost;
    boing.frequency.setValueAtTime(165 * pitchMul, now + 0.01);
    boing.frequency.exponentialRampToValueAtTime((superBounce ? 390 : 320) * pitchMul, now + 0.14);
    boing.frequency.exponentialRampToValueAtTime(240 * pitchMul, now + 0.3);
    const bGain = this.ctx.createGain();
    bGain.gain.setValueAtTime(0.0001, now);
    bGain.gain.linearRampToValueAtTime(superBounce ? 0.22 : 0.17, now + 0.025);
    bGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);
    boing.connect(bGain);
    bGain.connect(this.masterGain);
    boing.start(now);
    boing.stop(now + 0.34);

    // Canvas slap burst
    const nSrc = this.ctx.createBufferSource();
    nSrc.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1100;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, now);
    nGain.gain.linearRampToValueAtTime(0.14, now + 0.005);
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);
    nSrc.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.masterGain);
    nSrc.start(now);
    nSrc.stop(now + 0.09);

    if (superBounce) {
      // Bonus cheerful marimba harmonic
      this.playNote(PENTATONIC_HZ[Math.min(PENTATONIC_HZ.length - 1, combo + 1)], 0.16, 'triangle', 0.26);
    }
  }

  // Warm brass bell / marimba chime ascending pentatonic scale with combo
  playBellChime(combo = 1) {
    if (!this.ctx || this.isEffectivelyMuted()) return;
    const now = this.ctx.currentTime;
    const idx = Math.max(0, Math.min(PENTATONIC_HZ.length - 1, combo - 1));
    const freq = PENTATONIC_HZ[idx];

    // Fundamental warm brass bell
    const osc1 = this.ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(freq, now);
    const g1 = this.ctx.createGain();
    g1.gain.setValueAtTime(0.0001, now);
    g1.gain.linearRampToValueAtTime(0.22, now + 0.006);
    g1.gain.exponentialRampToValueAtTime(0.0001, now + 0.65);
    osc1.connect(g1);
    g1.connect(this.masterGain);
    osc1.start(now);
    osc1.stop(now + 0.68);

    // Metallic overtone (gentle brass shimmer)
    const osc2 = this.ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * 2.0, now);
    const g2 = this.ctx.createGain();
    g2.gain.setValueAtTime(0.0001, now);
    g2.gain.linearRampToValueAtTime(0.09, now + 0.004);
    g2.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);
    osc2.connect(g2);
    g2.connect(this.masterGain);
    osc2.start(now);
    osc2.stop(now + 0.38);

    // Third bell partial
    const osc3 = this.ctx.createOscillator();
    osc3.type = 'triangle';
    osc3.frequency.setValueAtTime(freq * 2.99, now);
    const g3 = this.ctx.createGain();
    g3.gain.setValueAtTime(0.0001, now);
    g3.gain.linearRampToValueAtTime(0.04, now + 0.003);
    g3.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    osc3.connect(g3);
    g3.connect(this.masterGain);
    osc3.start(now);
    osc3.stop(now + 0.24);
  }

  // Gentle warm chimney updraft whoosh
  playUpdraftPulse() {
    if (!this.ctx || this.isEffectivelyMuted()) return;
    const now = this.ctx.currentTime;
    if (now - this.lastUpdraftTime < 0.35) return;
    this.lastUpdraftTime = now;

    const nSrc = this.ctx.createBufferSource();
    nSrc.buffer = this.brownBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(280, now);
    filter.frequency.exponentialRampToValueAtTime(720, now + 0.28);
    filter.Q.value = 1.8;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.09, now + 0.08);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);
    nSrc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    nSrc.start(now);
    nSrc.stop(now + 0.38);
  }

  // Postal mailbox checkpoint fanfare (warm sunlit brass arpeggio + stamp thud)
  playCheckpoint() {
    if (!this.ctx || this.isEffectivelyMuted()) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      const t = now + i * 0.075;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.16, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.52);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.55);
    });

    // Crisp wax-stamp thud
    const thud = this.ctx.createOscillator();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(140, now);
    thud.frequency.exponentialRampToValueAtTime(62, now + 0.1);
    const tg = this.ctx.createGain();
    tg.gain.setValueAtTime(0.22, now);
    tg.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
    thud.connect(tg);
    tg.connect(this.masterGain);
    thud.start(now);
    thud.stop(now + 0.13);
  }

  // Soft terracotta roof tile skitter
  playRoofSlide(speedRatio = 0.5) {
    if (!this.ctx || this.isEffectivelyMuted()) return;
    const now = this.ctx.currentTime;
    if (now - this.lastScrapeTime < 0.065) return;
    this.lastScrapeTime = now;

    const nSrc = this.ctx.createBufferSource();
    nSrc.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1100 + Math.random() * 550;
    filter.Q.value = 2.4;
    const gain = this.ctx.createGain();
    const vol = Math.max(0.01, Math.min(0.08, speedRatio * 0.08));
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
    nSrc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    nSrc.start(now);
    nSrc.stop(now + 0.06);
  }

  // Warm coastal splash into the sea
  playSplash() {
    if (!this.ctx || this.isEffectivelyMuted()) return;
    const now = this.ctx.currentTime;

    // Water plop
    const plop = this.ctx.createOscillator();
    plop.type = 'sine';
    plop.frequency.setValueAtTime(340, now);
    plop.frequency.exponentialRampToValueAtTime(110, now + 0.09);
    plop.frequency.exponentialRampToValueAtTime(220, now + 0.16);
    const pg = this.ctx.createGain();
    pg.gain.setValueAtTime(0.0001, now);
    pg.gain.linearRampToValueAtTime(0.24, now + 0.012);
    pg.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    plop.connect(pg);
    pg.connect(this.masterGain);
    plop.start(now);
    plop.stop(now + 0.24);

    // Foam surf wash
    const nSrc = this.ctx.createBufferSource();
    nSrc.buffer = this.brownBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1600, now);
    filter.frequency.exponentialRampToValueAtTime(380, now + 0.45);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.0001, now);
    ng.gain.linearRampToValueAtTime(0.24, now + 0.025);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.5);
    nSrc.connect(filter);
    filter.connect(ng);
    ng.connect(this.masterGain);
    nSrc.start(now);
    nSrc.stop(now + 0.52);
  }

  // Cozy stamp-and-chime upgrade feedback
  playUpgrade() {
    if (!this.ctx || this.isEffectivelyMuted()) return;
    this.playNote(523.25, 0.14, 'triangle', 0.2, 0);
    this.playNote(783.99, 0.18, 'triangle', 0.34, 0.065);
  }

  playTap() {
    if (!this.ctx || this.isEffectivelyMuted()) return;
    this.playNote(260, 0.08, 'sine', 0.055, 0);
  }

  playDelivered() {
    if (!this.ctx || this.isEffectivelyMuted()) return;
    this.playNote(587.33, 0.12, 'triangle', 0.28, 0);
    this.playNote(783.99, 0.14, 'triangle', 0.36, 0.08);
  }

  playNote(freq, volume = 0.12, type = 'sine', duration = 0.25, delay = 0) {
    if (!this.ctx || this.isEffectivelyMuted()) return;
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(volume, t + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + duration + 0.02);
  }
}
