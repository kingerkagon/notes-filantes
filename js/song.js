import { splitHands, SPLIT_WEIGHTS } from './hand-split.js';
import { tr } from './i18n.js';

// Modèle de morceau : notes avec attribution de main.
// Valeurs d'attribution d'une partie :
//   R = main droite, L = main gauche, D = deux mains réparties par le calcul (hand-split.js),
//   S = séparer à Do3 (droite au-dessus),
//   A = accompagnement (joué automatiquement), H = accompagnement joué mais caché, M = muet (ignoré)

export const ASSIGN_LABELS = {
  R: tr('Main droite'),
  L: tr('Main gauche'),
  D: tr('Les deux mains (calcul automatique)'),
  S: tr('Les deux mains (séparer à Do3)'),
  A: tr('Accompagnement (joué par l’appli)'),
  H: tr('Accompagnement caché (entendu, pas affiché)'),
  M: tr('Ignorer'),
};

const avgPitch = (part) => part.notes.reduce((s, n) => s + n.midi, 0) / part.notes.length;

// both : attribution d'une piste qui contient les deux mains (D ou S, au choix de l'utilisateur)
export function guessAssignment(parts, both = 'D') {
  // Partition MusicXML : chaque portée du piano indique déjà sa main
  if (parts.length && parts.every((p) => p.hint)) return parts.map((p) => p.hint);
  const assign = parts.map(() => 'A');
  if (parts.length === 1) {
    assign[0] = both;
    return assign;
  }
  const bySize = parts.map((_, i) => i).sort((a, b) => parts[b].notes.length - parts[a].notes.length);
  const pianos = bySize.filter((i) => parts[i].program < 8);

  if (pianos.length === 1) {
    assign[pianos[0]] = both;
    return assign;
  }
  const [a, b] = (pianos.length >= 2 ? pianos : bySize).slice(0, 2);
  if (avgPitch(parts[a]) >= avgPitch(parts[b])) {
    assign[a] = 'R';
    assign[b] = 'L';
  } else {
    assign[a] = 'L';
    assign[b] = 'R';
  }
  return assign;
}

export function buildSong(name, parts, assign) {
  const notes = [];
  // Pistes à deux mains : réparties ensemble, en tenant compte des pistes dont la main est déjà connue
  let split = null;
  if (assign.includes('D')) {
    const all = [];
    parts.forEach((part, i) => {
      if ('DRL'.includes(assign[i])) for (const n of part.notes) all.push({ midi: n.midi, start: n.start, end: n.end, hand: assign[i] === 'D' ? null : assign[i], from: n });
    });
    const doubts = new Set();
    split = new Map([...splitHands(all, SPLIT_WEIGHTS, doubts)].map(([n, hand]) => [n.from, { hand, doubt: doubts.has(n) }]));
  }
  parts.forEach((part, i) => {
    const a = assign[i];
    if (a === 'M') return;
    for (const n of part.notes) {
      const hand = a === 'D' ? split.get(n).hand : a === 'S' ? (n.midi >= 60 ? 'R' : 'L') : a === 'H' ? 'A' : a;
      const note = { ...n, hand, part: i, hit: false, missed: false };
      if (a === 'H') note.hidden = true;
      if (a === 'D' && split.get(n).doubt) note.doubt = true; // main à vérifier
      notes.push(note);
    }
  });
  notes.sort((x, y) => x.start - y.start || x.midi - y.midi);
  if (!notes.length) throw new Error(tr('Aucune note à jouer avec cette attribution des pistes.'));

  let minMidi = 127;
  let maxMidi = 0;
  let duration = 0;
  for (const n of notes) {
    minMidi = Math.min(minMidi, n.midi);
    maxMidi = Math.max(maxMidi, n.midi);
    duration = Math.max(duration, n.end);
  }
  return { name, notes, minMidi, maxMidi, duration, firstStart: notes[0].start };
}

// --- Doigtés ajoutés par l'utilisateur ---
// Clé d'une note, stable d'une ouverture à l'autre : piste, début (ms) et hauteur
export const fingerKey = (n) => `${n.part ?? 0}:${Math.round(n.start * 1000)}:${n.midi}`;

// Applique les doigtés enregistrés (0 = doigté du fichier effacé)
export function applyFingers(song, fingers) {
  if (!fingers) return;
  for (const n of song.notes) {
    const f = fingers[fingerKey(n)];
    if (f === undefined) continue;
    if (f) n.finger = f;
    else delete n.finger;
  }
}

// --- Réglages des pistes (instrument, volume) ---
export const INSTRUMENTS = {
  piano: { label: 'Piano', program: 0 },
  epiano: { label: tr('Piano électrique'), program: 4 },
  harpsi: { label: tr('Clavecin'), program: 6 },
  organ: { label: tr('Orgue'), program: 19 },
  strings: { label: tr('Cordes'), program: 48 },
  guitar: { label: tr('Guitare'), program: 24 },
  bass: { label: tr('Basse'), program: 32 },
  flute: { label: tr('Flûte'), program: 73 },
};

// Instrument par défaut d'une piste MIDI d'après son programme General MIDI
export function defaultInstrument(program = 0) {
  if (program < 4) return 'piano';
  if (program < 6) return 'epiano';
  if (program < 8) return 'harpsi';
  if (program >= 16 && program < 24) return 'organ';
  if (program >= 24 && program < 32) return 'guitar';
  if (program >= 32 && program < 40) return 'bass';
  if (program >= 40 && program < 56) return 'strings';
  if (program >= 56 && program < 80) return 'flute';
  return 'piano';
}

// Partition de la démo : 100 BPM, 4/4, do majeur
export const demoMeta = () => ({ tempo: [{ beat: 0, sec: 0, spb: 0.6 }], time: [{ beat: 0, num: 4, den: 4 }], key: [{ beat: 0, sf: 0, minor: false }], pickup: 0 });

// Morceau de démonstration : « Ode à la joie » (Beethoven, domaine public).
export function demoParts() {
  const beat = 0.6; // 100 BPM
  const C4 = 60, D4 = 62, E4 = 64, F4 = 65, G4 = 67;
  const melody = [
    [E4, 1], [E4, 1], [F4, 1], [G4, 1], [G4, 1], [F4, 1], [E4, 1], [D4, 1],
    [C4, 1], [C4, 1], [D4, 1], [E4, 1], [E4, 1.5], [D4, 0.5], [D4, 2],
    [E4, 1], [E4, 1], [F4, 1], [G4, 1], [G4, 1], [F4, 1], [E4, 1], [D4, 1],
    [C4, 1], [C4, 1], [D4, 1], [E4, 1], [D4, 1.5], [C4, 0.5], [C4, 2],
  ];
  const right = [];
  let t = 0;
  for (const [midi, beats] of melody) {
    right.push({ midi, velocity: 90, start: t * beat, end: (t + beats) * beat - 0.04 });
    t += beats;
  }
  const C3 = 48, G2 = 43;
  const bass = [C3, G2, C3, G2, C3, G2, C3, C3];
  const left = bass.map((midi, bar) => ({
    midi, velocity: 70, start: bar * 4 * beat, end: (bar * 4 + 4) * beat - 0.04,
  }));
  return [
    { name: tr('Mélodie'), program: 0, instrument: 'Piano', notes: right },
    { name: tr('Basse'), program: 0, instrument: 'Piano', notes: left },
  ];
}
