// Accords : reconnaissance des accords joués (jeu libre) et mélodies à accompagner (grilles d'accords).
import { spellFrom } from './theory.js';
import { tr } from './i18n.js';

const pc = (m) => ((m % 12) + 12) % 12;
const ROOT_MAJ = [tr('Do'), tr('Ré♭'), tr('Ré'), tr('Mi♭'), tr('Mi'), tr('Fa'), tr('Fa♯'), tr('Sol'), tr('La♭'), tr('La'), tr('Si♭'), tr('Si')];
const ROOT_MIN = [tr('Do'), tr('Do♯'), tr('Ré'), tr('Mi♭'), tr('Mi'), tr('Fa'), tr('Fa♯'), tr('Sol'), tr('Sol♯'), tr('La'), tr('Si♭'), tr('Si')];
const NOTE = [tr('Do'), tr('Do♯'), tr('Ré'), tr('Mi♭'), tr('Mi'), tr('Fa'), tr('Fa♯'), tr('Sol'), tr('Sol♯'), tr('La'), tr('Si♭'), tr('Si')];

// Types d'accords, du plus courant au plus rare (ordre utilisé pour départager)
export const CHORD_TYPES = [
  { id: 'maj', iv: [0, 4, 7], name: tr('majeur'), sym: '', minorish: false },
  { id: 'min', iv: [0, 3, 7], name: tr('mineur'), sym: 'm', minorish: true },
  { id: '7', iv: [0, 4, 7, 10], name: tr('7 (septième de dominante)'), sym: '7', minorish: false },
  { id: 'm7', iv: [0, 3, 7, 10], name: tr('mineur 7'), sym: 'm7', minorish: true },
  { id: 'maj7', iv: [0, 4, 7, 11], name: tr('majeur 7'), sym: 'maj7', minorish: false },
  { id: 'dim', iv: [0, 3, 6], name: tr('diminué'), sym: '°', minorish: true },
  { id: 'aug', iv: [0, 4, 8], name: tr('augmenté'), sym: '+', minorish: false },
  { id: 'sus4', iv: [0, 5, 7], name: tr('sus4 (quarte suspendue)'), sym: 'sus4', minorish: false },
  { id: 'sus2', iv: [0, 2, 7], name: tr('sus2 (seconde suspendue)'), sym: 'sus2', minorish: false },
  { id: '6', iv: [0, 4, 7, 9], name: tr('sixte'), sym: '6', minorish: false },
  { id: 'm6', iv: [0, 3, 7, 9], name: tr('mineur sixte'), sym: 'm6', minorish: true },
  { id: 'm7b5', iv: [0, 3, 6, 10], name: tr('demi-diminué (m7♭5)'), sym: 'm7♭5', minorish: true },
  { id: 'dim7', iv: [0, 3, 6, 9], name: tr('septième diminuée'), sym: '°7', minorish: true },
  { id: '9', iv: [0, 2, 4, 7, 10], name: tr('9 (neuvième)'), sym: '9', minorish: false },
  { id: 'add9', iv: [0, 2, 4, 7], name: tr('add9 (neuvième ajoutée)'), sym: 'add9', minorish: false },
  { id: 'madd9', iv: [0, 2, 3, 7], name: tr('mineur add9'), sym: 'm(add9)', minorish: true },
  { id: '7no5', iv: [0, 4, 10], name: tr('7 (sans quinte)'), sym: '7', minorish: false },
  { id: '5', iv: [0, 7], name: tr('5 (quinte à vide)'), sym: '5', minorish: false },
];
const INTERVAL_NAMES = [tr('unisson'), tr('seconde mineure'), tr('seconde majeure'), tr('tierce mineure'), tr('tierce majeure'), tr('quarte juste'), tr('triton'), tr('quinte juste'), tr('sixte mineure'), tr('sixte majeure'), tr('septième mineure'), tr('septième majeure')];
const INVERSIONS = ['', tr('1er renversement'), tr('2e renversement'), tr('3e renversement')];

export const noteNameFr = (m) => NOTE[pc(m)];
export const rootName = (rootPc, minorish) => (minorish ? ROOT_MIN : ROOT_MAJ)[pc(rootPc)];

/**
 * Nomme ce qui est joué : null (rien), une note, un intervalle ou un accord.
 * Renvoie { kind: 'note'|'interval'|'chord'|'cluster', symbol, name, notes }.
 */
export function recognizeChord(midis) {
  const sorted = [...new Set(midis)].sort((a, b) => a - b);
  if (!sorted.length) return null;
  const notes = [...new Set(sorted.map(noteNameFr))];
  const pcs = [...new Set(sorted.map(pc))];
  const bass = pc(sorted[0]);
  if (pcs.length === 1) {
    return sorted.length === 1
      ? { kind: 'note', symbol: NOTE[bass], name: tr('Note seule'), notes }
      : { kind: 'interval', symbol: NOTE[bass], name: 'Octave', notes };
  }
  const set = new Set(pcs);
  let best = null;
  CHORD_TYPES.forEach((type, order) => {
    if (type.iv.length !== set.size) return;
    for (const root of pcs) {
      if (!type.iv.every((i) => set.has(pc(root + i)))) continue;
      // Préférence : la basse est la fondamentale, puis l'accord le plus courant
      const score = (root === bass ? 0 : 100) + order;
      if (!best || score < best.score) best = { type, root, score };
    }
  });
  if (best) {
    const { type, root } = best;
    const r = rootName(root, type.minorish);
    const inv = type.iv.findIndex((i) => pc(root + i) === bass);
    // Notes bien orthographiées d'après la fondamentale (Mi majeur : Mi, Sol♯, Si)
    const syll = [tr('Do'), tr('Ré'), tr('Mi'), tr('Fa'), tr('Sol'), tr('La'), tr('Si')];
    const letter = syll.indexOf(r.replace(/[♯♭]/g, ''));
    const alter = r.endsWith('♯') ? 1 : r.endsWith('♭') ? -1 : 0;
    const steps = type.iv.map((i) => (type.id === 'dim7' && i === 9 ? 6 : { 0: 0, 2: 1, 3: 2, 4: 2, 5: 3, 6: 4, 7: 4, 8: 4, 9: 5, 10: 6, 11: 6 }[i]));
    const tones = spellFrom(letter, alter, type.iv, steps);
    const label = (m) => tones.find((t) => t.pc === pc(m))?.label ?? NOTE[pc(m)];
    const spelled = [...new Set(sorted.map(label))];
    const slash = root !== bass ? `/${label(sorted[0])}` : '';
    // Deux notes seulement : on nomme l'intervalle (sauf la quinte, appelée « accord de puissance »)
    if (pcs.length === 2 && type.id !== '5') return intervalOf(sorted, notes);
    return {
      kind: 'chord',
      symbol: `${r}${type.sym}${slash}`,
      name: `${r} ${type.name}${inv > 0 && INVERSIONS[inv] ? `, ${INVERSIONS[inv]}` : ''}`,
      notes: spelled,
      rootPc: root,
      type: type.id,
    };
  }
  if (pcs.length === 2) return intervalOf(sorted, notes);
  return { kind: 'cluster', symbol: notes.join(' '), name: tr('Accord non reconnu'), notes };
}

function intervalOf(sorted, notes) {
  const lo = sorted[0];
  const hi = sorted.find((m) => pc(m) !== pc(lo));
  const iv = pc(hi - lo);
  return { kind: 'interval', symbol: `${NOTE[pc(lo)]}–${NOTE[pc(hi)]}`, name: tr`Intervalle : ${INTERVAL_NAMES[iv]}`, notes };
}

// --- Mélodies à accompagner (airs du domaine public) ---
// Notes : [midi, durée en noires] (0 = silence). Accords : un symbole par demi-mesure ou par mesure.
const C4 = 60, D4 = 62, E4 = 64, F4 = 65, G4 = 67, A4 = 69;
const G3 = 55, A3 = 57, B3 = 59;

export const ACCOMP_PIECES = [
  {
    id: 'clair-lune',
    title: 'Au clair de la lune',
    bpm: 92,
    num: 4,
    melody: [
      [C4, 1], [C4, 1], [C4, 1], [D4, 1], [E4, 2], [D4, 2], [C4, 1], [E4, 1], [D4, 1], [D4, 1], [C4, 4],
      [C4, 1], [C4, 1], [C4, 1], [D4, 1], [E4, 2], [D4, 2], [C4, 1], [E4, 1], [D4, 1], [D4, 1], [C4, 4],
      [D4, 1], [D4, 1], [D4, 1], [D4, 1], [A3, 2], [A3, 2], [D4, 1], [C4, 1], [B3, 1], [A3, 1], [G3, 4],
      [C4, 1], [C4, 1], [C4, 1], [D4, 1], [E4, 2], [D4, 2], [C4, 1], [E4, 1], [D4, 1], [D4, 1], [C4, 4],
    ],
    // [symbole, durée en noires]
    chords: [
      ['C', 4], ['C', 2], ['G', 2], ['C', 2], ['G', 2], ['C', 4],
      ['C', 4], ['C', 2], ['G', 2], ['C', 2], ['G', 2], ['C', 4],
      ['G', 4], ['Dm', 4], ['G7', 4], ['G', 4],
      ['C', 4], ['C', 2], ['G', 2], ['C', 2], ['G', 2], ['C', 4],
    ],
  },
  {
    id: 'frere-jacques',
    title: 'Frère Jacques',
    bpm: 100,
    num: 4,
    melody: [
      [C4, 1], [D4, 1], [E4, 1], [C4, 1], [C4, 1], [D4, 1], [E4, 1], [C4, 1],
      [E4, 1], [F4, 1], [G4, 2], [E4, 1], [F4, 1], [G4, 2],
      [G4, 0.5], [A4, 0.5], [G4, 0.5], [F4, 0.5], [E4, 1], [C4, 1], [G4, 0.5], [A4, 0.5], [G4, 0.5], [F4, 0.5], [E4, 1], [C4, 1],
      [C4, 1], [G3, 1], [C4, 2], [C4, 1], [G3, 1], [C4, 2],
    ],
    chords: [['C', 4], ['C', 4], ['C', 4], ['C', 4], ['G7', 2], ['C', 2], ['G7', 2], ['C', 2], ['C', 4], ['C', 4]],
  },
  {
    id: 'vous-dirai-je',
    title: tr('Ah ! vous dirai-je, maman'),
    bpm: 96,
    num: 4,
    melody: [
      [C4, 1], [C4, 1], [G4, 1], [G4, 1], [A4, 1], [A4, 1], [G4, 2],
      [F4, 1], [F4, 1], [E4, 1], [E4, 1], [D4, 1], [D4, 1], [C4, 2],
      [G4, 1], [G4, 1], [F4, 1], [F4, 1], [E4, 1], [E4, 1], [D4, 2],
      [G4, 1], [G4, 1], [F4, 1], [F4, 1], [E4, 1], [E4, 1], [D4, 2],
      [C4, 1], [C4, 1], [G4, 1], [G4, 1], [A4, 1], [A4, 1], [G4, 2],
      [F4, 1], [F4, 1], [E4, 1], [E4, 1], [D4, 1], [D4, 1], [C4, 2],
    ],
    chords: [
      ['C', 4], ['F', 2], ['C', 2], ['F', 2], ['C', 2], ['G', 2], ['C', 2],
      ['C', 2], ['F', 2], ['C', 2], ['G', 2], ['C', 2], ['F', 2], ['C', 2], ['G', 2],
      ['C', 4], ['F', 2], ['C', 2], ['F', 2], ['C', 2], ['G7', 2], ['C', 2],
    ],
  },
  {
    id: 'ode-joie',
    title: tr('Ode à la joie (Beethoven)'),
    bpm: 100,
    num: 4,
    melody: [
      [E4, 1], [E4, 1], [F4, 1], [G4, 1], [G4, 1], [F4, 1], [E4, 1], [D4, 1],
      [C4, 1], [C4, 1], [D4, 1], [E4, 1], [E4, 1.5], [D4, 0.5], [D4, 2],
      [E4, 1], [E4, 1], [F4, 1], [G4, 1], [G4, 1], [F4, 1], [E4, 1], [D4, 1],
      [C4, 1], [C4, 1], [D4, 1], [E4, 1], [D4, 1.5], [C4, 0.5], [C4, 2],
    ],
    chords: [['C', 4], ['G', 4], ['C', 4], ['C', 2], ['G', 2], ['C', 4], ['G', 4], ['C', 4], ['G', 2], ['C', 2]],
  },
  {
    id: 'jingle-bells',
    title: tr('Jingle Bells (refrain)'),
    bpm: 112,
    num: 4,
    melody: [
      [E4, 1], [E4, 1], [E4, 2], [E4, 1], [E4, 1], [E4, 2], [E4, 1], [G4, 1], [C4, 1.5], [D4, 0.5], [E4, 4],
      [F4, 1], [F4, 1], [F4, 1.5], [F4, 0.5], [F4, 1], [E4, 1], [E4, 1], [E4, 0.5], [E4, 0.5], [E4, 1], [D4, 1], [D4, 1], [E4, 1], [D4, 2], [G4, 2],
      [E4, 1], [E4, 1], [E4, 2], [E4, 1], [E4, 1], [E4, 2], [E4, 1], [G4, 1], [C4, 1.5], [D4, 0.5], [E4, 4],
      [F4, 1], [F4, 1], [F4, 1.5], [F4, 0.5], [F4, 1], [E4, 1], [E4, 1], [E4, 0.5], [E4, 0.5], [G4, 1], [G4, 1], [F4, 1], [D4, 1], [C4, 4],
    ],
    chords: [
      ['C', 4], ['C', 4], ['C', 4], ['C', 4], ['F', 4], ['C', 4], ['D7', 4], ['G7', 4],
      ['C', 4], ['C', 4], ['C', 4], ['C', 4], ['F', 4], ['C', 4], ['G7', 4], ['C', 4],
    ],
  },
];

export const ACCOMP_LEVELS = {
  1: tr('Basse seule : la fondamentale de chaque accord, main gauche'),
  2: tr('Accords plaqués : les trois notes de l’accord, en position fondamentale'),
  3: tr('Accords enchaînés : renversements au plus près, avec les septièmes'),
};

// Symbole anglais (C, Dm, G7…) → fondamentale et intervalles
const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
export function parseSymbol(sym) {
  const m = /^([A-G])([#b]?)(.*)$/.exec(sym);
  if (!m) throw new Error(tr`Accord inconnu : ${sym}`);
  const root = pc(LETTER_PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0));
  const q = m[3];
  const iv = q === 'm' ? [0, 3, 7] : q === '7' ? [0, 4, 7, 10] : q === 'm7' ? [0, 3, 7, 10] : q === 'maj7' ? [0, 4, 7, 11] : q === 'dim' ? [0, 3, 6] : [0, 4, 7];
  const minorish = q.startsWith('m') && !q.startsWith('maj');
  const type = CHORD_TYPES.find((t) => t.iv.join() === iv.join());
  return { root, iv, minorish, fr: `${rootName(root, minorish)}${type?.sym ?? ''}`, name: `${rootName(root, minorish)} ${type?.name ?? ''}`.trim() };
}

// Notes jouées pour un accord selon le niveau ; prev = accord précédent (pour enchaîner au plus près)
export function voiceChord(chord, level, prev = null) {
  const base = 48 + chord.root; // fondamentale entre Do2 et Si2 (notation française : Do3 = 60)
  const rootMidi = base > 55 ? base - 12 : base; // reste dans le grave : Fa♯2 → Si1 descendent d'une octave
  if (level === 1) return [rootMidi];
  const triad = chord.iv.slice(0, 3);
  if (level === 2) {
    const r = 48 + chord.root;
    return triad.map((i) => r + i);
  }
  // Niveau 3 : toutes les notes de l'accord, renversement le plus proche du précédent, entre Fa2 et Mi4
  const tones = chord.iv.length === 4 ? [chord.iv[0], chord.iv[1], chord.iv[3]] : triad; // septième sans la quinte
  const candidates = [];
  for (let inv = 0; inv < tones.length; inv++) {
    for (const octave of [41, 48, 53]) {
      const notes = [];
      let last = -Infinity;
      for (let k = 0; k < tones.length; k++) {
        let m = chord.root + tones[(inv + k) % tones.length];
        while (m <= last || m < octave) m += 12;
        while (m - 12 > last && m - 12 >= octave) m -= 12;
        notes.push(m);
        last = m;
      }
      if (notes[0] >= 45 && notes[notes.length - 1] <= 66) candidates.push(notes);
    }
  }
  const center = (ns) => ns.reduce((s, m) => s + m, 0) / ns.length;
  const cost = (ns) => (prev ? ns.reduce((s, m, i) => s + Math.abs(m - (prev[i] ?? prev[prev.length - 1])), 0) : Math.abs(center(ns) - 55));
  candidates.sort((a, b) => cost(a) - cost(b));
  return candidates[0] || triad.map((i) => 48 + chord.root + i);
}

/**
 * Morceau d'accompagnement : parts [mélodie, accords], meta de partition et grille d'accords.
 * role : 'chords' (vous jouez les accords) ou 'melody' (vous jouez la mélodie).
 */
export function buildAccompaniment(piece, level = 1) {
  const spb = 60 / piece.bpm;
  const melody = [];
  let beat = 0;
  for (const [midi, d] of piece.melody) {
    if (midi) melody.push({ midi, velocity: 88, start: beat * spb, end: (beat + d) * spb - 0.03 });
    beat += d;
  }
  const chordNotes = [];
  const grid = [];
  let b = 0;
  let prev = null;
  for (const [sym, d] of piece.chords) {
    const chord = parseSymbol(sym);
    const voiced = voiceChord(chord, level, prev);
    prev = voiced;
    for (const midi of voiced) chordNotes.push({ midi, velocity: 70, start: b * spb, end: (b + d) * spb - 0.05, pcMatch: true });
    grid.push({ start: b * spb, end: (b + d) * spb, symbol: chord.fr, name: chord.name });
    b += d;
  }
  return {
    title: piece.title,
    parts: [
      { name: tr('Mélodie'), program: 0, instrument: 'Piano', notes: melody },
      { name: tr('Accords'), program: 0, instrument: 'Piano', notes: chordNotes },
    ],
    meta: {
      tempo: [{ beat: 0, sec: 0, spb }],
      time: [{ beat: 0, num: piece.num, den: 4 }],
      key: [{ beat: 0, sf: 0, minor: false }],
      pickup: 0,
    },
    chords: grid,
  };
}
