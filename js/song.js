// Modèle de morceau : notes avec attribution de main.
// Valeurs d'attribution d'une partie :
//   R = main droite, L = main gauche, S = séparer à Do3 (droite au-dessus),
//   A = accompagnement (joué automatiquement), M = muet (ignoré)

export const ASSIGN_LABELS = {
  R: 'Main droite',
  L: 'Main gauche',
  S: 'Les deux mains (séparer à Do3)',
  A: 'Accompagnement (joué par l’appli)',
  M: 'Ignorer',
};

const avgPitch = (part) => part.notes.reduce((s, n) => s + n.midi, 0) / part.notes.length;

export function guessAssignment(parts) {
  // Partition MusicXML : chaque portée du piano indique déjà sa main
  if (parts.length && parts.every((p) => p.hint)) return parts.map((p) => p.hint);
  const assign = parts.map(() => 'A');
  if (parts.length === 1) {
    assign[0] = 'S';
    return assign;
  }
  const bySize = parts.map((_, i) => i).sort((a, b) => parts[b].notes.length - parts[a].notes.length);
  const pianos = bySize.filter((i) => parts[i].program < 8);

  if (pianos.length === 1) {
    assign[pianos[0]] = 'S';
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
  parts.forEach((part, i) => {
    const a = assign[i];
    if (a === 'M') return;
    for (const n of part.notes) {
      const hand = a === 'S' ? (n.midi >= 60 ? 'R' : 'L') : a;
      notes.push({ ...n, hand, hit: false, missed: false });
    }
  });
  notes.sort((x, y) => x.start - y.start || x.midi - y.midi);
  if (!notes.length) throw new Error('Aucune note à jouer avec cette attribution des pistes.');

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
    { name: 'Mélodie', program: 0, instrument: 'Piano', notes: right },
    { name: 'Basse', program: 0, instrument: 'Piano', notes: left },
  ];
}
