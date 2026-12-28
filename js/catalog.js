// Catalogue de morceaux intégré : œuvres du domaine public, transcrites ici à la main.
//
// Notation d'une voix : suite de jetons séparés par des espaces.
//   NOTE:durée   ex. « C5:1 » (do, octave 5, 1 temps), « F#4:0.5 », « Bb3:2 »
//   N1+N2:durée  accord, ex. « G3+B3:3 »
//   R:durée      silence
//   |            barre de mesure (ignorée, pour la lisibilité)
//   NOTE_d       doigté facultatif (1 = pouce … 5 = auriculaire), ex. « E4_3:1 », « C3_5+G3_1:2 »
// La durée est facultative : sans « :durée », la note reprend la durée précédente.
// Octaves en notation internationale : C4 = do central (Do3 en notation française).

import { AIRS } from './catalog-airs.js';
import { tr } from './i18n.js';

const SEMITONES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function noteToMidi(token) {
  const m = /^([A-G])(#|b)?(-?\d)$/.exec(token);
  if (!m) throw new Error(tr`Note invalide : ${token}`);
  const acc = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  return 12 * (Number(m[3]) + 1) + SEMITONES[m[1]] + acc;
}

// Convertit une voix en notes (temps en secondes). Renvoie aussi la longueur en temps.
export function voice(text, beat, velocity = 80) {
  const notes = [];
  let t = 0;
  let dur = 1;
  for (const token of text.trim().split(/\s+/)) {
    if (!token || token === '|') continue;
    const [name, d] = token.split(':');
    if (d !== undefined) dur = parseFloat(d);
    if (!(dur > 0)) throw new Error(tr`Durée invalide : ${token}`);
    if (name !== 'R') {
      for (const n of name.split('+')) {
        const [pitch, f] = n.split('_');
        const start = t * beat;
        const length = dur * beat;
        const note = { midi: noteToMidi(pitch), velocity, start, end: start + length - Math.min(0.04, length * 0.15) };
        if (f !== undefined) {
          if (!/^[1-5]$/.test(f)) throw new Error(tr`Doigté invalide : ${token}`);
          note.finger = Number(f);
        }
        notes.push(note);
      }
    }
    t += dur;
  }
  return { notes, beats: t };
}

const rep = (s, n) => Array(n).fill(s).join(' | ');

// --- Morceaux ---

const PIECES = [
  {
    id: 'gamme-do', time: [4, 4], sf: 0,
    title: tr('Gamme de do majeur'),
    composer: tr('Exercice'),
    level: 1,
    beat: 0.6,
    meter: 8,
    right: 'C4:1 D4 E4 F4 G4 A4 B4 C5 | B4 A4 G4 F4 E4 D4 C4:2',
    left: 'C3:1 D3 E3 F3 G3 A3 B3 C4 | B3 A3 G3 F3 E3 D3 C3:2',
  },
  {
    id: 'clair-de-lune', time: [4, 4], sf: 0,
    title: 'Au clair de la lune',
    composer: tr('Traditionnel'),
    level: 1,
    beat: 0.55,
    meter: 4,
    right: [
      'C5:1 C5 C5 D5 | E5:2 D5:2 | C5:1 E5 D5 D5 | C5:4',
      'C5:1 C5 C5 D5 | E5:2 D5:2 | C5:1 E5 D5 D5 | C5:4',
      'D5:1 D5 D5 D5 | A4:2 A4:2 | D5:1 C5 B4 A4 | G4:4',
      'C5:1 C5 C5 D5 | E5:2 D5:2 | C5:1 E5 D5 D5 | C5:4',
    ].join(' | '),
    left: [
      'C3:4 | C3:2 G2:2 | C3:2 G2:2 | C3:4',
      'C3:4 | C3:2 G2:2 | C3:2 G2:2 | C3:4',
      'G2:4 | D3:4 | G2:2 D3:2 | G2:4',
      'C3:4 | C3:2 G2:2 | C3:2 G2:2 | C3:4',
    ].join(' | '),
  },
  {
    id: 'frere-jacques', time: [4, 4], sf: 0,
    title: 'Frère Jacques',
    composer: tr('Traditionnel'),
    level: 1,
    beat: 0.5,
    meter: 4,
    right: [
      'C5:1 D5 E5 C5 | C5 D5 E5 C5 | E5 F5 G5:2 | E5:1 F5 G5:2',
      'G5:0.5 A5 G5 F5 E5:1 C5 | G5:0.5 A5 G5 F5 E5:1 C5 | C5 G4 C5:2 | C5:1 G4 C5:2',
    ].join(' | '),
    left: `${rep('C3:2 G3:2', 6)} | C3:2 G2:2 | C3:4`,
  },
  {
    id: 'ah-vous-dirai-je', time: [4, 4], sf: 0,
    title: tr('Ah ! vous dirai-je, maman'),
    composer: tr('Traditionnel'),
    level: 1,
    beat: 0.5,
    meter: 4,
    right: [
      'C4:1 C4 G4 G4 | A4 A4 G4:2 | F4:1 F4 E4 E4 | D4 D4 C4:2',
      'G4:1 G4 F4 F4 | E4 E4 D4:2 | G4:1 G4 F4 F4 | E4 E4 D4:2',
      'C4:1 C4 G4 G4 | A4 A4 G4:2 | F4:1 F4 E4 E4 | D4 D4 C4:2',
    ].join(' | '),
    left: [
      'C3:4 | F3:2 C3:2 | F3:2 C3:2 | G2:2 C3:2',
      'C3:2 G2:2 | C3:2 G2:2 | C3:2 G2:2 | C3:2 G2:2',
      'C3:4 | F3:2 C3:2 | F3:2 C3:2 | G2:2 C3:2',
    ].join(' | '),
  },
  {
    id: 'menuet-sol', time: [3, 4], sf: 1,
    title: tr('Menuet en sol majeur'),
    composer: tr('C. Petzold (attribué à J.-S. Bach)'),
    note: tr('Première partie, main gauche simplifiée'),
    level: 2,
    beat: 0.45,
    meter: 3,
    right: [
      'D5:1 G4:0.5 A4 B4 C5 | D5:1 G4 G4 | E5:1 C5:0.5 D5 E5 F#5 | G5:1 G4 G4',
      'C5:1 D5:0.5 C5 B4 A4 | B4:1 C5:0.5 B4 A4 G4 | F#4:1 G4:0.5 A4 B4 G4 | A4:3',
      'D5:1 G4:0.5 A4 B4 C5 | D5:1 G4 G4 | E5:1 C5:0.5 D5 E5 F#5 | G5:1 G4 G4',
      'C5:1 D5:0.5 C5 B4 A4 | B4:1 C5:0.5 B4 A4 G4 | A4:1 B4:0.5 A4 G4 F#4 | G4:3',
    ].join(' | '),
    left: [
      'G3+B3:3 | B3:3 | C4:3 | B3:3 | A3:3 | G3:3 | D3:3 | D3+F#3:3',
      'G3+B3:3 | B3:3 | C4:3 | B3:3 | A3:3 | G3:3 | D3:3 | G2:3',
    ].join(' | '),
  },
  {
    id: 'lettre-a-elise', time: [3, 8], sf: 0,
    title: tr('Lettre à Élise'),
    composer: 'L. van Beethoven',
    note: tr('Thème principal'),
    level: 2,
    beat: 0.6,
    meter: 1.5,
    pickup: 0.5,
    right: (() => {
      const phrase = [
        'E5:0.25 D#5 E5 B4 D5 C5',
        'A4:0.5 R:0.25 C4:0.25 E4 A4',
        'B4:0.5 R:0.25 E4:0.25 G#4 B4',
        'C5:0.5 R:0.25 E4:0.25 E5 D#5',
        'E5:0.25 D#5 E5 B4 D5 C5',
        'A4:0.5 R:0.25 C4:0.25 E4 A4',
        'B4:0.5 R:0.25 E4:0.25 C5 B4',
      ].join(' | ');
      return `E5:0.25 D#5 | ${phrase} | A4:0.5 R:0.5 E5:0.25 D#5 | ${phrase} | A4:1.5`;
    })(),
    left: (() => {
      const phrase = [
        'R:1.5',
        'A2:0.25 E3 A3 R:0.75',
        'E2:0.25 E3 G#3 R:0.75',
        'A2:0.25 E3 A3 R:0.75',
        'R:1.5',
        'A2:0.25 E3 A3 R:0.75',
        'E2:0.25 E3 G#3 R:0.75',
      ].join(' | ');
      return `R:0.5 | ${phrase} | A2:0.25 E3 A3 R:0.75 | ${phrase} | A2:0.25 E3 A3:1`;
    })(),
  },
  {
    id: 'prelude-do', time: [4, 4], sf: 0,
    title: tr('Prélude en do majeur (BWV 846)'),
    composer: tr('J.-S. Bach'),
    note: tr('Mesures 1 à 19 et accord final'),
    level: 2,
    beat: 0.7,
    generate: preludeVoices,
  },
];

// Prélude BWV 846 : chaque mesure est un accord de 5 notes joué en arpège,
// deux fois par mesure. Main gauche : les 2 notes graves tenues. Main droite : les 3 aiguës.
const PRELUDE_BARS = [
  'C4 E4 G4 C5 E5', 'C4 D4 A4 D5 F5', 'B3 D4 G4 D5 F5', 'C4 E4 G4 C5 E5',
  'C4 E4 A4 E5 A5', 'C4 D4 F#4 A4 D5', 'B3 D4 G4 D5 G5', 'B3 C4 E4 G4 C5',
  'A3 C4 E4 G4 C5', 'D3 A3 D4 F#4 C5', 'G3 B3 D4 G4 B4', 'G3 Bb3 E4 G4 C#5',
  'F3 A3 D4 A4 D5', 'F3 Ab3 D4 F4 B4', 'E3 G3 C4 G4 C5', 'E3 F3 A3 C4 F4',
  'D3 F3 A3 C4 F4', 'G2 D3 G3 B3 F4', 'C3 E3 G3 C4 E4',
];

function preludeVoices(beat) {
  const right = [];
  const left = [];
  const add = (list, midi, startBeats, lenBeats, velocity) => {
    const start = startBeats * beat;
    const length = lenBeats * beat;
    list.push({ midi, velocity, start, end: start + length - Math.min(0.04, length * 0.15) });
  };
  PRELUDE_BARS.forEach((bar, i) => {
    const [n1, n2, n3, n4, n5] = bar.split(' ').map(noteToMidi);
    for (const half of [0, 1]) {
      const b = i * 4 + half * 2;
      add(left, n1, b, 2, 70);
      add(left, n2, b + 0.25, 1.75, 65);
      [n3, n4, n5, n3, n4, n5].forEach((n, k) => add(right, n, b + 0.5 + k * 0.25, 0.25, 75));
    }
  });
  const end = PRELUDE_BARS.length * 4;
  add(left, noteToMidi('C3'), end, 4, 70);
  for (const n of ['E4', 'G4', 'C5']) add(right, noteToMidi(n), end, 4, 70);
  return { right, left, beats: end + 4 };
}

// Morceaux avancés : fichiers MIDI du Mutopia Project (https://www.mutopiaproject.org),
// partitions du domaine public saisies par des bénévoles. Licence propre à chaque fichier.
const MUTOPIA = [
  { id: 'invention-1', title: tr('Invention n° 1 en do majeur (BWV 772)'), composer: tr('J.-S. Bach'), file: 'bach-invention-01.mid', mutopia: 40, license: 'CC BY-SA 3.0', by: 'Jeff Covey', duration: 66 },
  { id: 'gymnopedie-1', title: tr('Gymnopédie n° 1'), composer: 'E. Satie', file: 'gymnopedie_1.mid', mutopia: 37, license: tr('Domaine public'), by: 'Evin Robertson', duration: 141 },
  { id: 'prelude-op28-4', title: tr('Prélude en mi mineur (op. 28 n° 4)'), composer: 'F. Chopin', file: 'Chop-28-4.mid', mutopia: 468, license: tr('Domaine public'), by: 'Magnus Lewis-Smith', duration: 108 },
  { id: 'sonate-facile', title: tr('Sonate facile (K. 545), 1er mouvement'), composer: 'W. A. Mozart', file: 'K545-1.mid', mutopia: 998, license: 'CC BY-SA 3.0', by: 'Alejandro Sierra', duration: 132 },
  { id: 'clair-de-lune-beethoven', title: tr('Sonate « Clair de lune », 1er mouvement'), composer: 'L. van Beethoven', file: 'moonlight1.mid', mutopia: 276, license: 'CC BY-SA 2.5', by: 'Stewart Holmes', duration: 276 },
  { id: 'nocturne-op9-2', title: tr('Nocturne en mi bémol (op. 9 n° 2)'), composer: 'F. Chopin', file: 'chopin_nocturne_op9_n2.mid', mutopia: 1590, license: 'CC BY-SA 3.0', by: 'Renato Biolcati Rinaldi', duration: 202 },
  { id: 'marche-turque', title: tr('Marche turque (K. 331)'), composer: 'W. A. Mozart', file: 'KV331_3_RondoAllaTurca.mid', mutopia: 108, license: tr('Domaine public'), by: tr('Rune Zedeler et Chris Sawer'), duration: 255 },
  { id: 'menuet-la-mineur', title: tr('Menuet en la mineur (BWV Anh. 120)'), composer: tr('J.-S. Bach'), file: 'BWV-120.mid', mutopia: 1612, license: tr('Domaine public'), by: 'Allen Garvin', duration: 64, level: 2 },
  { id: 'petit-prelude-bwv924', title: tr('Petit prélude en do majeur (BWV 924)'), composer: tr('J.-S. Bach'), file: 'bwv924_prelude_c_major_mutopia.mid', mutopia: 978, license: 'CC BY-SA 3.0', by: 'JD Erickson', duration: 72, level: 2 },
  { id: 'schumann-melodie', title: tr('Mélodie (Album pour la jeunesse, op. 68 n° 1)'), composer: 'R. Schumann', file: 'schumann-op68-01-melodie.mid', mutopia: 647, license: 'CC BY-SA 2.5', by: 'Philippe Hézaine', duration: 96, level: 2 },
  { id: 'schumann-cavalier-sauvage', title: tr('Le Cavalier sauvage (op. 68 n° 8)'), composer: 'R. Schumann', file: 'schumann-op68-08-cavalier-sauvage.mid', mutopia: 655, license: 'CC BY-SA 2.5', by: 'Philippe Hézaine', duration: 38, level: 2 },
  { id: 'schumann-gai-laboureur', title: tr('Le Gai Laboureur (op. 68 n° 10)'), composer: 'R. Schumann', file: 'schumann-op68-10-gai-laboureur.mid', mutopia: 659, license: 'CC BY-SA 2.5', by: 'Philippe Hézaine', duration: 48, level: 2 },
  { id: 'burgmuller-candeur', title: tr('La Candeur (op. 100 n° 1)'), composer: 'F. Burgmüller', file: '25EF-01.mid', mutopia: 202, license: tr('Domaine public'), by: 'Bas Wassink', duration: 36, level: 2 },
  { id: 'burgmuller-arabesque', title: tr('L’Arabesque (op. 100 n° 2)'), composer: 'F. Burgmüller', file: '25EF-02.mid', mutopia: 203, license: tr('Domaine public'), by: 'Bas Wassink', duration: 26, level: 2 },
  { id: 'burgmuller-ballade', title: tr('Ballade (op. 100 n° 15)'), composer: 'F. Burgmüller', file: '25EF-15.mid', mutopia: 227, license: tr('Domaine public'), by: 'Bas Wassink', duration: 83, level: 2 },
  { id: 'tchaikovski-priere', title: tr('Prière du matin (Album pour enfants, op. 39 n° 1)'), composer: tr('P. I. Tchaïkovski'), file: '01MorningPrayer.mid', mutopia: 2032, license: tr('Domaine public'), by: 'Rem Zolotykh', duration: 70, level: 2 },
  { id: 'tchaikovski-soldats-de-bois', title: tr('Marche des soldats de bois (op. 39 n° 5)'), composer: tr('P. I. Tchaïkovski'), file: '05MarchOfTheWoodenSoldiers.mid', mutopia: 1806, license: tr('Domaine public'), by: tr('Anonyme'), duration: 40, level: 2 },
  { id: 'tchaikovski-chanson-francaise', title: tr('Vieille chanson française (op. 39 n° 16)'), composer: tr('P. I. Tchaïkovski'), file: '16OldFrenchSong.mid', mutopia: 2080, license: tr('Domaine public'), by: 'David McNamara', duration: 55, level: 2 },
  { id: 'czerny-op840-1', title: tr('Étude mélodique (op. 840 n° 1)'), composer: 'C. Czerny', file: 'op840-1.mid', mutopia: 2146, license: tr('Domaine public'), by: 'Manuela', duration: 55, level: 2 },
  { id: 'traumerei', title: tr('Rêverie (Scènes d’enfants, op. 15 n° 7)'), composer: 'R. Schumann', file: 'SchumannOp15No07.mid', mutopia: 504, license: tr('Domaine public'), by: 'Ying-Chun Liu', duration: 111 },
  { id: 'valse-minute', title: tr('Valse « Minute » (op. 64 n° 1)'), composer: 'F. Chopin', file: 'chopin_valse_op64_no1.mid', mutopia: 483, license: tr('Domaine public'), by: 'Magnus Lewis-Smith', duration: 90 },
  { id: 'valse-op69-2', title: tr('Valse en si mineur (op. 69 n° 2)'), composer: 'F. Chopin', file: 'w10-h-moll-cfi.mid', mutopia: 511, license: tr('Domaine public'), by: 'Roland Goretzki', duration: 172 },
  { id: 'prelude-op28-20', title: tr('Prélude en do mineur (op. 28 n° 20)'), composer: 'F. Chopin', file: 'Chop-28-20.mid', mutopia: 472, license: tr('Domaine public'), by: 'Magnus Lewis-Smith', duration: 74 },
  { id: 'clair-de-lune-debussy', title: 'Clair de lune (Suite bergamasque)', composer: 'C. Debussy', file: 'debussy_Ste_Bergamesq_Clair.mid', mutopia: 1778, license: tr('Domaine public'), by: 'Keith OHara', duration: 323 },
  { id: 'arabesque-1', title: tr('Première Arabesque'), composer: 'C. Debussy', file: 'debussy_Arabesque_1.mid', mutopia: 1777, license: tr('Domaine public'), by: 'Keith OHara', duration: 176 },
  { id: 'gnossienne-1', title: tr('Gnossienne n° 1'), composer: 'E. Satie', file: 'no_1.mid', mutopia: 2035, license: 'CC BY-SA 4.0', by: 'Knute Snortum', duration: 197 },
  { id: 'gondellied-op30-6', title: tr('Chant du gondolier vénitien (Romance sans paroles, op. 30 n° 6)'), composer: 'F. Mendelssohn', file: 'LiederOhneWorte_-_Op30_No6.mid', mutopia: 1741, license: tr('Domaine public'), by: 'Ryan Prince', duration: 166 },
  { id: 'antre-roi-montagne', title: tr('Dans l’antre du roi de la montagne (Peer Gynt)'), composer: 'E. Grieg', file: 'Dans_l_antre_du_roi_de_la_montagne.mid', mutopia: 1888, license: tr('Domaine public'), by: 'Coyau', duration: 145 },
  { id: 'the-entertainer', title: 'The Entertainer', composer: 'S. Joplin', file: 'entertainer.mid', mutopia: 263, license: tr('Domaine public'), by: 'Chris Sawer', duration: 253 },
  { id: 'maple-leaf-rag', title: 'Maple Leaf Rag', composer: 'S. Joplin', file: 'maple.mid', mutopia: 23, license: tr('Domaine public'), by: 'Chris Sawer', duration: 144 },
].map((p) => ({ ...p, level: p.level || 3, file: `songs/${p.file}`, url: `https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=${p.mutopia}` }));
PIECES.push(...AIRS, ...MUTOPIA);

export const _PIECES = PIECES; // pour les tests

export const LEVELS = { 1: tr('Débutant'), 2: tr('Intermédiaire'), 3: tr('Avancé') };

export const CATALOG = PIECES.map(({ id, title, composer, note, level, file, license, by, url, duration }) => ({ id, title, composer, note, level, file, license, by, url, duration }));

export function catalogPiece(id) {
  return PIECES.find((p) => p.id === id) || null;
}

// Parties (main droite / main gauche) prêtes pour buildSong()
export function catalogParts(id) {
  const p = catalogPiece(id);
  if (!p) throw new Error(tr('Morceau introuvable dans le catalogue.'));
  if (p.file) throw new Error(tr('Ce morceau est un fichier MIDI : chargez-le avec loadCatalogFile().'));
  let right;
  let left;
  if (p.generate) ({ right, left } = p.generate(p.beat));
  else {
    right = voice(p.right, p.beat, 85).notes;
    left = voice(p.left, p.beat, 68).notes;
  }
  return [
    { name: tr('Main droite'), program: 0, instrument: 'Piano', notes: right },
    { name: tr('Main gauche'), program: 0, instrument: 'Piano', notes: left },
  ];
}

// Longueur en temps des deux mains (pour les tests de cohérence des transcriptions)
export function catalogBeats(id) {
  const p = catalogPiece(id);
  if (p.file) return null;
  if (p.generate) {
    const g = p.generate(p.beat);
    return { right: g.beats, left: g.beats };
  }
  return { right: voice(p.right, 1).beats, left: voice(p.left, 1).beats };
}

// Télécharge le fichier MIDI d'un morceau du catalogue (mis en cache hors ligne par le service worker)
export async function loadCatalogFile(id) {
  const p = catalogPiece(id);
  const res = await fetch(p.file);
  if (!res.ok) throw new Error(tr('Téléchargement du morceau impossible. Vérifiez la connexion.'));
  return res.arrayBuffer();
}

// Informations de partition (mesure, armure, levée) des morceaux écrits ici
export function catalogMeta(id) {
  const p = catalogPiece(id);
  if (!p || p.file) return null;
  const [num, den] = p.time || [4, 4];
  return {
    tempo: [{ beat: 0, sec: 0, spb: p.beat }],
    time: [{ beat: 0, num, den }],
    key: [{ beat: 0, sf: p.sf || 0, minor: false }],
    pickup: p.pickup || 0,
  };
}
