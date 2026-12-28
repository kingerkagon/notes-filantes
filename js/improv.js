// Improvisation guidée : un accompagnement (batterie, basse, accords) tourne en boucle sur une grille,
// et les touches de la gamme conseillée sont marquées sur le clavier.
// Partie musicale (styles, grilles, gammes, motifs) puis lecteur Web Audio programmé à l'avance.
import { tr } from './i18n.js';

const pc = (m) => ((m % 12) + 12) % 12;
export const KEY_NAMES = [tr('Do'), tr('Ré♭'), tr('Ré'), tr('Mi♭'), tr('Mi'), tr('Fa'), tr('Fa♯'), tr('Sol'), tr('La♭'), tr('La'), tr('Si♭'), tr('Si')];

// Gammes : intervalles depuis la tonique ; blue = notes « bleues » (couleur particulière)
export const SCALES = {
  pentaMinor: { name: tr('Pentatonique mineure'), iv: [0, 3, 5, 7, 10] },
  blues: { name: tr('Gamme blues'), iv: [0, 3, 5, 6, 7, 10], blue: [6] },
  pentaMajor: { name: tr('Pentatonique majeure'), iv: [0, 2, 4, 7, 9] },
  major: { name: tr('Gamme majeure'), iv: [0, 2, 4, 5, 7, 9, 11] },
  minor: { name: tr('Gamme mineure naturelle'), iv: [0, 2, 3, 5, 7, 8, 10] },
  dorian: { name: tr('Mode dorien'), iv: [0, 2, 3, 5, 7, 9, 10] },
};

// Accords : degré (demi-tons depuis la tonique) et type
const CH = {
  maj: [0, 4, 7],
  min: [0, 3, 7],
  dom7: [0, 4, 7, 10],
  min7: [0, 3, 7, 10],
  maj7: [0, 4, 7, 11],
};
const SYM = { maj: '', min: 'm', dom7: '7', min7: 'm7', maj7: 'maj7' };

/**
 * Styles : tempo conseillé, tonalité par défaut, gammes (facile / complète), grille [degré, type] par mesure,
 * balancement (swing : 0 = croches égales, 1 = ternaire) et motifs de batterie / basse / accords.
 */
export const STYLES = {
  blues: {
    name: 'Blues',
    desc: tr('Le blues en 12 mesures, avec un rythme « shuffle » ternaire.'),
    bpm: 92,
    key: 9,
    swing: 1,
    scales: ['pentaMinor', 'blues'],
    grid: [[0, 'dom7'], [0, 'dom7'], [0, 'dom7'], [0, 'dom7'], [5, 'dom7'], [5, 'dom7'], [0, 'dom7'], [0, 'dom7'], [7, 'dom7'], [5, 'dom7'], [0, 'dom7'], [7, 'dom7']],
    drums: 'shuffle',
    bass: 'boogie',
    comp: 'offbeat',
  },
  pop: {
    name: 'Pop',
    desc: tr('La grille la plus courante de la pop : I – V – vi – IV.'),
    bpm: 100,
    key: 0,
    swing: 0,
    scales: ['pentaMajor', 'major'],
    grid: [[0, 'maj'], [7, 'maj'], [9, 'min'], [5, 'maj']],
    drums: 'pop',
    bass: 'eighths',
    comp: 'pad',
  },
  ballad: {
    name: tr('Ballade mineure'),
    desc: tr('Une grille lente et mélancolique : i – VI – III – VII.'),
    bpm: 72,
    key: 9,
    swing: 0,
    minor: true,
    scales: ['pentaMinor', 'minor'],
    grid: [[0, 'min'], [8, 'maj'], [3, 'maj'], [10, 'maj']],
    drums: 'ballad',
    bass: 'long',
    comp: 'arpeggio',
  },
  funk: {
    name: 'Funk',
    desc: tr('Deux accords qui alternent, un groove serré en doubles croches.'),
    bpm: 96,
    key: 2,
    swing: 0,
    minor: true,
    scales: ['pentaMinor', 'dorian'],
    grid: [[0, 'min7'], [0, 'min7'], [5, 'dom7'], [5, 'dom7']],
    drums: 'funk',
    bass: 'funk',
    comp: 'stabs',
  },
  jazz: {
    name: 'Jazz',
    desc: tr('L’enchaînement II – V – I, en swing avec une basse qui marche.'),
    bpm: 120,
    key: 0,
    swing: 1,
    scales: ['pentaMajor', 'major'],
    grid: [[2, 'min7'], [7, 'dom7'], [0, 'maj7'], [0, 'maj7']],
    drums: 'swing',
    bass: 'walking',
    comp: 'charleston',
  },
};

export const IMPROV_TIPS = [
  tr('Commencez avec trois ou quatre notes seulement : ce qui compte, c’est le rythme.'),
  tr('Jouez une courte phrase, puis laissez un silence : la musique respire.'),
  tr('Répétez la même petite phrase en changeant juste sa fin.'),
  tr('Terminez vos phrases sur une touche dorée : la tonique sonne toujours « posée ».'),
  tr('Les touches de l’accord en cours (contour lumineux) sonnent bien sur les temps forts.'),
  tr('Essayez une phrase qui monte, puis une qui descend : question, réponse.'),
  tr('Variez la force : une phrase douce, puis une plus forte.'),
  tr('Imitez une voix : chantez une phrase dans votre tête, puis jouez-la.'),
];

export function chordName(key, deg, type, minorKey = false) {
  const root = pc(key + deg);
  const flats = minorKey || [3, 5, 8, 10].includes(key);
  const names = flats ? KEY_NAMES : [tr('Do'), tr('Do♯'), tr('Ré'), tr('Ré♯'), tr('Mi'), tr('Fa'), tr('Fa♯'), tr('Sol'), tr('Sol♯'), tr('La'), tr('La♯'), tr('Si')];
  return `${names[root]}${SYM[type]}`;
}

// Touches à marquer : Map midi → 'root' | 'blue' | 'scale'
export function scaleMarks(key, scaleId, lo = 21, hi = 108) {
  const s = SCALES[scaleId];
  const marks = new Map();
  for (let m = lo; m <= hi; m++) {
    const iv = pc(m - key);
    if (!s.iv.includes(iv)) continue;
    marks.set(m, iv === 0 ? 'root' : s.blue?.includes(iv) ? 'blue' : 'scale');
  }
  return marks;
}

export const chordPcs = (key, deg, type) => new Set(CH[type].map((i) => pc(key + deg + i)));

/**
 * Événements d'une mesure, en temps (0 → 4) ; swing appliqué aux croches.
 * { t, kind: 'kick'|'snare'|'hat'|'openhat'|'ride'|'bass'|'chord', midi?, vel, dur }
 */
export function barEvents(style, key, barIndex) {
  const st = STYLES[style];
  const [deg, type] = st.grid[barIndex % st.grid.length];
  const nextDeg = st.grid[(barIndex + 1) % st.grid.length][0];
  const root = pc(key + deg);
  const bassRoot = 36 + root > 45 ? 24 + root : 36 + root; // fondamentale entre La1 et Sol♯2 (Do3 = 60)
  const tones = CH[type];
  const ev = [];
  const sw = (beat8) => {
    // croche n° beat8 (0..7) → temps, avec balancement ternaire
    const b = Math.floor(beat8 / 2);
    const off = beat8 % 2 ? (st.swing ? 2 / 3 : 0.5) : 0;
    return b + off;
  };
  const drum = (t, kind, vel = 0.8) => ev.push({ t, kind, vel });

  // Batterie
  switch (st.drums) {
    case 'shuffle':
      for (let i = 0; i < 8; i++) drum(sw(i), 'hat', i % 2 ? 0.35 : 0.6);
      drum(0, 'kick', 0.9);
      drum(2, 'kick', 0.8);
      drum(1, 'snare', 0.7);
      drum(3, 'snare', 0.75);
      break;
    case 'pop':
      for (let i = 0; i < 8; i++) drum(i / 2, 'hat', i % 2 ? 0.3 : 0.5);
      drum(0, 'kick', 0.95);
      drum(1.5, 'kick', 0.6);
      drum(2, 'kick', 0.85);
      drum(1, 'snare', 0.8);
      drum(3, 'snare', 0.85);
      break;
    case 'ballad':
      for (let i = 0; i < 4; i++) drum(i, 'hat', 0.35);
      drum(0, 'kick', 0.8);
      drum(2.5, 'kick', 0.5);
      drum(2, 'snare', 0.55);
      break;
    case 'funk':
      for (let i = 0; i < 16; i++) drum(i / 4, i === 14 ? 'openhat' : 'hat', i % 4 === 0 ? 0.5 : i % 2 ? 0.22 : 0.35);
      drum(0, 'kick', 0.95);
      drum(0.75, 'kick', 0.6);
      drum(2.5, 'kick', 0.75);
      drum(1, 'snare', 0.85);
      drum(3, 'snare', 0.85);
      drum(3.75, 'snare', 0.25);
      break;
    case 'swing':
      for (const t of [0, 1, 1 + 2 / 3, 2, 3, 3 + 2 / 3]) drum(t, 'ride', t % 1 ? 0.35 : 0.5);
      drum(1, 'hat', 0.3);
      drum(3, 'hat', 0.3);
      drum(0, 'kick', 0.35);
      drum(2, 'kick', 0.3);
      break;
  }

  // Basse
  const bass = (t, midi, dur, vel = 0.85) => ev.push({ t, kind: 'bass', midi, dur, vel });
  const b = bassRoot;
  switch (st.bass) {
    case 'boogie': {
      // Boogie-woogie : 1 – 3 – 5 – 6 – ♭7 – 6 – 5 – 3
      const line = [0, 4, 7, 9, 10, 9, 7, 4];
      line.forEach((iv, i) => bass(sw(i), b + iv, 0.4));
      break;
    }
    case 'eighths':
      for (let i = 0; i < 8; i++) bass(i / 2, i === 4 || i === 5 ? b + 12 : b, 0.42, i % 2 ? 0.6 : 0.85);
      break;
    case 'long':
      bass(0, b, 2.4);
      bass(2.5, b + 7, 1.4, 0.6);
      break;
    case 'funk':
      bass(0, b, 0.35);
      bass(0.75, b, 0.2, 0.6);
      bass(1.5, b + 12, 0.2, 0.7);
      bass(2, b + 10, 0.2, 0.6);
      bass(2.5, b, 0.35);
      bass(3.25, b + 7, 0.2, 0.55);
      bass(3.5, b + 12, 0.2, 0.65);
      break;
    case 'walking': {
      // Fondamentale, deux notes de l'accord, puis approche chromatique de la fondamentale suivante
      const next = 24 + pc(key + nextDeg) + (24 + pc(key + nextDeg) < b - 6 ? 12 : 0);
      const approach = next + (next > b ? -1 : 1);
      [b, b + tones[1], b + tones[2], approach].forEach((m, i) => bass(i, m, 0.9, i ? 0.7 : 0.85));
      break;
    }
  }

  // Accords (voix moyennes, autour du Do central)
  const voicing = tones.map((i) => {
    let m = 55 + pc(root + i - 55);
    if (m < 55) m += 12;
    return m;
  }).sort((x, y) => x - y);
  const chord = (t, dur, vel = 0.4) => ev.push({ t, kind: 'chord', notes: voicing, dur, vel });
  switch (st.comp) {
    case 'pad':
      chord(0, 3.9, 0.32);
      break;
    case 'offbeat':
      chord(sw(1), 0.3, 0.35);
      chord(sw(5), 0.3, 0.35);
      break;
    case 'arpeggio':
      [voicing[0], voicing[1], voicing[2], voicing[0] + 12, voicing[2], voicing[1], voicing[2], voicing[0] + 12].forEach((m, i) =>
        ev.push({ t: i / 2, kind: 'chord', notes: [m], dur: 1.2, vel: 0.28 }));
      break;
    case 'stabs':
      chord(0.5, 0.15, 0.4);
      chord(1.75, 0.15, 0.3);
      chord(2.5, 0.15, 0.4);
      break;
    case 'charleston':
      chord(0, 0.5, 0.33);
      chord(1 + 2 / 3, 0.4, 0.33);
      break;
  }
  return { events: ev.sort((x, y) => x.t - y.t), symbol: chordName(key, deg, type, st.minor), pcs: chordPcs(key, deg, type) };
}

// --- Lecteur : programme les sons quelques dixièmes de seconde à l'avance (précis malgré l'affichage) ---
export class Backing {
  constructor(getCtx, getOut) {
    this.getCtx = getCtx; // () => AudioContext
    this.getOut = getOut; // () => nœud de sortie
    this.playing = false;
    this.mute = { drums: false, bass: false, chords: false };
    this.volume = 0.8;
  }

  start({ style, key, bpm }) {
    const ctx = this.getCtx();
    this.style = style;
    this.key = key;
    this.bpm = bpm;
    this.out = ctx.createGain();
    this.out.gain.value = this.volume;
    this.out.connect(this.getOut());
    this.noise = this.noise || makeNoise(ctx);
    this.spb = 60 / bpm;
    this.countIn = 4; // une mesure de décompte (baguettes)
    this.t0 = ctx.currentTime + 0.15;
    this.nextBar = -1; // -1 = décompte
    this.nextBarTime = this.t0;
    this.bars = [];
    this.playing = true;
    this.schedule();
    this.timer = setInterval(() => this.schedule(), 40);
  }

  setTempo(bpm) {
    // Le changement s'applique à la mesure suivante
    this.bpm = bpm;
    this.pendingSpb = 60 / bpm;
  }

  stop() {
    if (!this.playing) return;
    this.playing = false;
    clearInterval(this.timer);
    const ctx = this.getCtx();
    const out = this.out;
    out.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
    setTimeout(() => out.disconnect(), 400);
  }

  // Position actuelle : { bar (0…), beat (0…4), symbol, pcs, countIn }
  position() {
    if (!this.playing) return null;
    const now = this.getCtx().currentTime;
    let cur = null;
    for (const b of this.bars) if (b.time <= now + 0.01) cur = b;
    if (!cur) return { countIn: true, beat: 0, bar: -1 };
    const beat = (now - cur.time) / cur.spb;
    return { ...cur, beat: Math.min(3.999, beat), countIn: cur.bar < 0 };
  }

  // Accord à venir (pour l'afficher en avance)
  nextChord(bar) {
    const st = STYLES[this.style];
    const [deg, type] = st.grid[(bar + 1) % st.grid.length];
    return chordName(this.key, deg, type, st.minor);
  }

  schedule() {
    const ctx = this.getCtx();
    while (this.playing && this.nextBarTime < ctx.currentTime + 0.35) {
      if (this.pendingSpb) {
        this.spb = this.pendingSpb;
        this.pendingSpb = null;
      }
      const time = this.nextBarTime;
      const spb = this.spb;
      if (this.nextBar < 0) {
        for (let i = 0; i < 4; i++) this.sticks(time + i * spb, i === 0);
        this.bars.push({ bar: -1, time, spb, symbol: '', pcs: new Set() });
      } else {
        const { events, symbol, pcs } = barEvents(this.style, this.key, this.nextBar);
        for (const e of events) this.play(e, time + e.t * spb, spb);
        this.bars.push({ bar: this.nextBar, time, spb, symbol, pcs, grid: STYLES[this.style].grid.length });
      }
      if (this.bars.length > 8) this.bars.shift();
      this.nextBar++;
      this.nextBarTime = time + 4 * spb;
    }
  }

  play(e, t, spb) {
    const group = e.kind === 'bass' ? 'bass' : e.kind === 'chord' ? 'chords' : 'drums';
    if (this.mute[group]) return;
    const ctx = this.getCtx();
    switch (e.kind) {
      case 'kick': return kick(ctx, this.out, t, e.vel);
      case 'snare': return snare(ctx, this.out, this.noise, t, e.vel);
      case 'hat': return hat(ctx, this.out, this.noise, t, e.vel, 0.05);
      case 'openhat': return hat(ctx, this.out, this.noise, t, e.vel, 0.25);
      case 'ride': return ride(ctx, this.out, this.noise, t, e.vel);
      case 'bass': return bassNote(ctx, this.out, e.midi, t, e.dur * spb, e.vel);
      case 'chord': for (const m of e.notes) keysNote(ctx, this.out, m, t, e.dur * spb, e.vel / Math.sqrt(e.notes.length));
    }
  }

  sticks(t, accent) {
    const ctx = this.getCtx();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'square';
    o.frequency.value = accent ? 1900 : 1500;
    g.gain.setValueAtTime(accent ? 0.18 : 0.12, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.03);
    o.connect(g).connect(this.out);
    o.start(t);
    o.stop(t + 0.04);
  }
}

// --- Sons de synthèse ---
function makeNoise(ctx) {
  const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}
function noiseSource(ctx, buf, t, dur) {
  const s = ctx.createBufferSource();
  s.buffer = buf;
  s.start(t, Math.random() * 0.5);
  s.stop(t + dur + 0.05);
  return s;
}
function kick(ctx, out, t, vel) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.frequency.setValueAtTime(140, t);
  o.frequency.exponentialRampToValueAtTime(42, t + 0.14);
  g.gain.setValueAtTime(0.9 * vel, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + 0.45);
}
function snare(ctx, out, buf, t, vel) {
  const n = noiseSource(ctx, buf, t, 0.2);
  const f = ctx.createBiquadFilter();
  f.type = 'highpass';
  f.frequency.value = 1200;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.45 * vel, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
  n.connect(f).connect(g).connect(out);
  const o = ctx.createOscillator();
  const og = ctx.createGain();
  o.frequency.value = 190;
  og.gain.setValueAtTime(0.3 * vel, t);
  og.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
  o.connect(og).connect(out);
  o.start(t);
  o.stop(t + 0.12);
}
function hat(ctx, out, buf, t, vel, dur) {
  const n = noiseSource(ctx, buf, t, dur);
  const f = ctx.createBiquadFilter();
  f.type = 'highpass';
  f.frequency.value = 7000;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.22 * vel, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  n.connect(f).connect(g).connect(out);
}
function ride(ctx, out, buf, t, vel) {
  const n = noiseSource(ctx, buf, t, 0.5);
  const f = ctx.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = 6000;
  f.Q.value = 1.5;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.25 * vel, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
  n.connect(f).connect(g).connect(out);
}
const freq = (m) => 440 * 2 ** ((m - 69) / 12);
function bassNote(ctx, out, midi, t, dur, vel) {
  const o = ctx.createOscillator();
  const o2 = ctx.createOscillator();
  const f = ctx.createBiquadFilter();
  const g = ctx.createGain();
  o.type = 'sawtooth';
  o2.type = 'sine';
  o.frequency.value = freq(midi);
  o2.frequency.value = freq(midi);
  f.type = 'lowpass';
  f.frequency.setValueAtTime(900, t);
  f.frequency.exponentialRampToValueAtTime(260, t + 0.25);
  const end = t + Math.max(0.08, dur);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0.32 * vel, t + 0.008);
  g.gain.setTargetAtTime(0.2 * vel, t + 0.05, 0.15);
  g.gain.setTargetAtTime(0, end - 0.02, 0.03);
  o.connect(f);
  o2.connect(f);
  f.connect(g).connect(out);
  for (const x of [o, o2]) {
    x.start(t);
    x.stop(end + 0.2);
  }
}
function keysNote(ctx, out, midi, t, dur, vel) {
  // Piano électrique doux : sinus + harmonique légère, attaque ronde
  const o = ctx.createOscillator();
  const o2 = ctx.createOscillator();
  const g = ctx.createGain();
  const g2 = ctx.createGain();
  o.type = 'sine';
  o2.type = 'triangle';
  o.frequency.value = freq(midi);
  o2.frequency.value = freq(midi) * 2;
  g2.gain.value = 0.15;
  const end = t + Math.max(0.1, dur);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0.28 * vel, t + 0.01);
  g.gain.setTargetAtTime(0.14 * vel, t + 0.05, 0.4);
  g.gain.setTargetAtTime(0, end, 0.08);
  o.connect(g);
  o2.connect(g2).connect(g);
  g.connect(out);
  for (const x of [o, o2]) {
    x.start(t);
    x.stop(end + 0.5);
  }
}
