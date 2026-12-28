// Petit synthétiseur intégré (Web Audio) pour entendre l'accompagnement
// et les notes jouées sans le piano (clavier d'ordinateur, écran tactile).
import { tr } from './i18n.js';

const voiceKey = (midi, instrument) => `${instrument}|${midi}`;
const pianoDecay = (midi) => 4.5 - ((midi - 21) / 87) * 3.5;

// Timbres : harmoniques [forme, multiple, gain, désaccord], attaque, tenue (sustain) ou extinction (decay)
const TONES = {
  piano: { partials: [['triangle', 1, 0.8], ['sine', 2, 0.25], ['sawtooth', 1, 0.06, 4]], attack: 0.006, decay: pianoDecay, bright: (v) => 3 + v * 9, filterTime: 1.2, velocity: true, level: 1 },
  epiano: { partials: [['sine', 1, 0.9], ['sine', 2, 0.18], ['sine', 7, 0.04]], attack: 0.004, decay: (m) => pianoDecay(m) * 1.1, bright: (v) => 4 + v * 6, filterTime: 0.8, velocity: true, level: 1.1 },
  harpsi: { partials: [['sawtooth', 1, 0.35], ['square', 2, 0.12]], attack: 0.002, decay: () => 1.4, bright: () => 10, filterTime: 0.6, velocity: false, level: 0.75 },
  organ: { partials: [['sine', 1, 0.6], ['sine', 2, 0.35], ['sine', 3, 0.2], ['sine', 4, 0.12]], attack: 0.02, sustain: 0.85, release: 0.04, bright: () => 8, velocity: false, level: 0.75 },
  strings: { partials: [['sawtooth', 1, 0.3, -7], ['sawtooth', 1, 0.3, 7]], attack: 0.18, sustain: 0.9, release: 0.25, bright: () => 4, velocity: true, level: 0.8 },
  guitar: { partials: [['triangle', 1, 0.7], ['sawtooth', 1, 0.15], ['sine', 2, 0.2]], attack: 0.003, decay: () => 2.2, bright: (v) => 4 + v * 6, filterTime: 0.35, velocity: true, level: 1 },
  bass: { partials: [['triangle', 1, 0.9], ['sine', 1, 0.4], ['sawtooth', 1, 0.05]], attack: 0.006, decay: () => 2.5, bright: () => 6, filterTime: 0.5, velocity: true, level: 1.2 },
  flute: { partials: [['sine', 1, 0.85], ['triangle', 2, 0.08]], attack: 0.06, sustain: 0.8, release: 0.08, bright: () => 6, velocity: true, level: 0.9 },
};

// Grand piano enregistré (Salamander Grand Piano, Alexander Holm, CC BY 3.0) :
// une note toutes les tierces mineures, les autres sont transposées depuis la plus proche.
const SAMPLE_NAMES = ['A0', 'C1', 'Ds1', 'Fs1', 'A1', 'C2', 'Ds2', 'Fs2', 'A2', 'C3', 'Ds3', 'Fs3', 'A3', 'C4', 'Ds4', 'Fs4', 'A4', 'C5', 'Ds5', 'Fs5', 'A5', 'C6', 'Ds6', 'Fs6', 'A6', 'C7', 'Ds7', 'Fs7', 'A7', 'C8'];
const SAMPLE_PC = { C: 0, Ds: 3, Fs: 6, A: 9 };
export const SAMPLE_FILES = SAMPLE_NAMES.map((n) => `sounds/piano/${n}.mp3`);
const sampleMidi = (name) => {
  const [, letter, oct] = /^([A-Z]s?)(\d)$/.exec(name);
  return 12 * (Number(oct) + 1) + SAMPLE_PC[letter];
};

export class Synth {
  constructor() {
    this.ctx = null;
    this.voices = new Map();
    this.volume = 0.7;
    this.pianoSound = 'grand'; // 'grand' (enregistré) ou 'synth' (synthèse)
    this.samples = null; // [{ midi, buffer }] une fois chargés
    this.samplesLoading = null;
  }

  // Charge les enregistrements du grand piano (une seule fois ; mis en cache hors ligne)
  loadSamples() {
    if (this.samples || this.samplesLoading) return this.samplesLoading;
    const ctx = this.ensure();
    this.samplesLoading = Promise.all(
      SAMPLE_NAMES.map(async (name, i) => {
        const res = await fetch(SAMPLE_FILES[i]);
        if (!res.ok) throw new Error(tr`Son introuvable : ${name}`);
        const data = await res.arrayBuffer();
        const buffer = await new Promise((ok, ko) => ctx.decodeAudioData(data, ok, ko));
        return { midi: sampleMidi(name), buffer };
      })
    )
      .then((list) => {
        this.samples = list;
        return true;
      })
      .catch((e) => {
        console.warn(e);
        this.samplesLoading = null;
        return false;
      });
    return this.samplesLoading;
  }

  // Note du grand piano enregistré : échantillon le plus proche, transposé
  sampledNoteOn(midi, velocity, gain, key) {
    const ctx = this.ctx;
    const t = ctx.currentTime;
    let best = this.samples[0];
    for (const s of this.samples) if (Math.abs(s.midi - midi) < Math.abs(best.midi - midi)) best = s;
    const v = Math.max(0.05, velocity / 127);
    const src = ctx.createBufferSource();
    src.buffer = best.buffer;
    src.playbackRate.value = 2 ** ((midi - best.midi) / 12);
    // Jouer doucement assourdit aussi le timbre, comme sur un vrai piano
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 900 + 17000 * v * v;
    const out = ctx.createGain();
    out.gain.value = (0.15 + 0.85 * v ** 1.6) * 0.9 * gain;
    src.connect(filter).connect(out).connect(this.master);
    src.start(t);
    this.voices.set(key, { out, oscs: [src], release: 0.11 });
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

  // Instrument de l'accompagnement : piano par défaut, ou timbre choisi pour la piste.
  // gain : volume de la piste (0 à 1).
  noteOn(midi, velocity = 90, instrument = 'piano', gain = 1) {
    const ctx = this.ensure();
    const tone = TONES[instrument] || TONES.piano;
    const key = voiceKey(midi, instrument);
    this.noteOff(midi, true, instrument);
    if (instrument === 'piano' && this.pianoSound === 'grand') {
      if (this.samples) return this.sampledNoteOn(midi, velocity, gain, key);
      this.loadSamples(); // en attendant le chargement : piano de synthèse
    }
    const t = ctx.currentTime;
    const f = 440 * 2 ** ((midi - 69) / 12);
    const v = Math.max(0.15, velocity / 127);

    const out = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(14000, f * tone.bright(v)), t);
    if (!tone.sustain) filter.frequency.exponentialRampToValueAtTime(Math.max(f * 1.5, 400), t + tone.filterTime);

    const oscs = [];
    for (const [type, mult, g, detune = 0] of tone.partials) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = f * mult;
      o.detune.value = detune;
      const pg = ctx.createGain();
      pg.gain.value = g;
      o.connect(pg).connect(filter);
      oscs.push(o);
    }
    filter.connect(out).connect(this.master);

    const peak = (0.12 + 0.2 * (tone.velocity ? v : 0.7)) * tone.level * gain;
    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime(peak, t + tone.attack);
    if (tone.sustain) {
      out.gain.setTargetAtTime(peak * tone.sustain, t + tone.attack, 0.3);
      for (const o of oscs) o.start(t);
    } else {
      const decay = tone.decay(midi);
      out.gain.exponentialRampToValueAtTime(0.0001, t + decay);
      for (const o of oscs) {
        o.start(t);
        o.stop(t + decay + 0.05);
      }
    }
    this.voices.set(key, { out, oscs, release: tone.release });
  }

  noteOff(midi, fast = false, instrument = 'piano') {
    const key = voiceKey(midi, instrument);
    const voice = this.voices.get(key);
    if (!voice || !this.ctx) return;
    this.voices.delete(key);
    const t = this.ctx.currentTime;
    const g = voice.out.gain;
    if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(t);
    else {
      g.cancelScheduledValues(t);
      g.setValueAtTime(g.value, t);
    }
    const tau = fast ? 0.008 : voice.release || 0.07;
    g.setTargetAtTime(0, t, tau);
    for (const o of voice.oscs) {
      try {
        o.stop(t + Math.max(0.5, tau * 6));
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
    for (const key of [...this.voices.keys()]) {
      const [instrument, midi] = String(key).split('|');
      this.noteOff(Number(midi), true, instrument);
    }
  }
}
