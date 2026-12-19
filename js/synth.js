// Petit synthétiseur intégré (Web Audio) pour entendre l'accompagnement
// et les notes jouées sans le piano (clavier d'ordinateur, écran tactile).

export class Synth {
  constructor() {
    this.ctx = null;
    this.voices = new Map();
    this.volume = 0.7;
  }

  ensure() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC({ latencyHint: 'interactive' });
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 4;
      this.master.connect(comp).connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.value = v;
  }

  noteOn(midi, velocity = 90) {
    const ctx = this.ensure();
    this.noteOff(midi, true);
    const t = ctx.currentTime;
    const f = 440 * 2 ** ((midi - 69) / 12);
    const v = Math.max(0.15, velocity / 127);

    const out = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(14000, f * (3 + v * 9)), t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(f * 1.5, 400), t + 1.2);

    const oscs = [];
    const partial = (type, mult, gain, detune = 0) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = f * mult;
      o.detune.value = detune;
      const g = ctx.createGain();
      g.gain.value = gain;
      o.connect(g).connect(filter);
      oscs.push(o);
    };
    partial('triangle', 1, 0.8);
    partial('sine', 2, 0.25);
    partial('sawtooth', 1, 0.06, 4);
    filter.connect(out).connect(this.master);

    const peak = 0.12 + 0.2 * v;
    const decay = 4.5 - ((midi - 21) / 87) * 3.5;
    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime(peak, t + 0.006);
    out.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    for (const o of oscs) {
      o.start(t);
      o.stop(t + decay + 0.05);
    }
    this.voices.set(midi, { out, oscs });
  }

  noteOff(midi, fast = false) {
    const voice = this.voices.get(midi);
    if (!voice || !this.ctx) return;
    this.voices.delete(midi);
    const t = this.ctx.currentTime;
    const g = voice.out.gain;
    if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(t);
    else {
      g.cancelScheduledValues(t);
      g.setValueAtTime(g.value, t);
    }
    g.setTargetAtTime(0, t, fast ? 0.008 : 0.07);
    for (const o of voice.oscs) {
      try {
        o.stop(t + 0.5);
      } catch {
        /* déjà arrêté */
      }
    }
  }

  // Clic de métronome programmé à l'instant `when` (horloge audio) ; plus aigu sur le premier temps
  click(when, accent = false, volume = 0.6) {
    const ctx = this.ensure();
    if (volume <= 0) return;
    const t = Math.max(ctx.currentTime, when);
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.value = accent ? 1760 : 1175;
    const peak = (accent ? 0.5 : 0.32) * volume;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    o.connect(g).connect(this.ctx.destination);
    o.start(t);
    o.stop(t + 0.08);
  }

  allOff() {
    for (const midi of [...this.voices.keys()]) this.noteOff(midi, true);
  }
}
