// Lecture à vue : génération de courts morceaux à déchiffrer, adaptés au niveau.
// Harmonie simple (I, IV, V, vi…), mélodie sur les notes de l'accord aux temps forts et par degrés conjoints
// ailleurs, cadence finale sur la tonique. Résultat au même format que les autres morceaux (parties + meta).
import { tr } from './i18n.js';

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const HARMONIC_MINOR = [0, 2, 3, 5, 7, 8, 11];
const PC_NAMES = [tr('Do'), tr('Do♯'), tr('Ré'), tr('Mi♭'), tr('Mi'), tr('Fa'), tr('Fa♯'), tr('Sol'), tr('La♭'), tr('La'), tr('Si♭'), tr('Si')];
const SHARP_NAMES = { 1: tr('Do♯'), 6: tr('Fa♯'), 8: tr('Sol♯'), 3: tr('Ré♯'), 10: tr('La♯') };

export const SIGHT_LEVELS = {
  1: tr('Main droite, 5 notes, do majeur'),
  2: tr('Main droite, croches, sol et fa majeur'),
  3: tr('Deux mains, basse simple'),
  4: tr('Deux mains, accompagnement, tonalités mineures'),
  5: tr('Altérations, doubles croches, 6/8'),
};

const LEVELS = {
  1: {
    hands: 1, bars: 4, bpm: 66, meters: [[4, 4]],
    keys: [[0, false]], rh: [60, 67], maxLeap: 1,
    rhythms: { 4: [[4], [2, 2], [2, 1, 1], [1, 1, 2], [1, 1, 1, 1]] },
  },
  2: {
    hands: 1, bars: 4, bpm: 72, meters: [[4, 4], [3, 4]],
    keys: [[0, false], [1, false], [-1, false]], rh: [60, 74], maxLeap: 2,
    rhythms: {
      4: [[2, 2], [2, 1, 1], [1, 1, 2], [1, 1, 1, 1], [3, 1], [1, 0.5, 0.5, 1, 1], [0.5, 0.5, 1, 2], [2, 1, -1]],
      3: [[3], [2, 1], [1, 1, 1], [1, 2], [1, 0.5, 0.5, 1], [0.5, 0.5, 1, 1]],
    },
  },
  3: {
    hands: 2, bars: 8, bpm: 72, meters: [[4, 4], [3, 4]],
    keys: [[0, false], [1, false], [-1, false]], rh: [60, 76], lh: [43, 57], maxLeap: 3, bass: 'roots',
    rhythms: {
      4: [[2, 2], [2, 1, 1], [1, 1, 2], [1, 1, 1, 1], [3, 1], [1, 0.5, 0.5, 1, 1], [0.5, 0.5, 1, 2], [2, 1, -1], [1, 1, 1, -1]],
      3: [[3], [2, 1], [1, 1, 1], [1, 2], [1, 0.5, 0.5, 1], [0.5, 0.5, 1, 1], [2, -1]],
    },
  },
  4: {
    hands: 2, bars: 8, bpm: 80, meters: [[4, 4], [3, 4]],
    keys: [[0, false], [1, false], [-1, false], [2, false], [-2, false], [0, true], [1, true], [-1, true]],
    rh: [59, 79], lh: [40, 60], maxLeap: 4, bass: 'broken',
    rhythms: {
      4: [[2, 1, 1], [1, 1, 2], [1, 1, 1, 1], [1.5, 0.5, 1, 1], [1, 1.5, 0.5, 1], [0.5, 0.5, 0.5, 0.5, 2], [1, 0.5, 0.5, 1, 1], [2, 1, -1], [3, 1]],
      3: [[2, 1], [1, 1, 1], [1.5, 0.5, 1], [1, 0.5, 0.5, 1], [0.5, 0.5, 1, 1], [2, -1]],
    },
  },
  5: {
    hands: 2, bars: 8, bpm: 84, meters: [[4, 4], [3, 4], [6, 8]],
    keys: [[0, false], [1, false], [-1, false], [2, false], [-2, false], [3, false], [-3, false], [0, true], [1, true], [-1, true], [2, true], [-2, true]],
    rh: [57, 81], lh: [36, 62], maxLeap: 5, bass: 'alberti', chromatic: true,
    rhythms: {
      4: [[1.5, 0.5, 1, 1], [0.75, 0.25, 1, 1, 1], [0.5, 0.25, 0.25, 1, 2], [0.25, 0.25, 0.5, 1, 2], [1, 0.5, 0.5, 0.5, 0.5, 1], [0.5, 0.5, 0.5, 0.5, 1, 1], [2, 1, -1]],
      3: [[1.5, 0.5, 1], [0.75, 0.25, 1, 1], [0.5, 0.5, 0.5, 0.5, 1], [1, 0.25, 0.25, 0.5, 1], [2, -1]],
      6: [[1.5, 1.5], [1, 0.5, 1, 0.5], [0.5, 0.5, 0.5, 1.5], [1.5, 0.5, 0.5, 0.5], [1, 0.5, 1.5], [0.5, 0.5, 0.5, 1, 0.5]],
    },
  },
};

// Enchaînements d'accords (degrés 0 = I … 6 = VII)
const PROGRESSIONS = {
  4: [[0, 3, 4, 0], [0, 4, 4, 0], [0, 5, 4, 0], [0, 3, 0, 4]],
  8: [[0, 3, 4, 0, 5, 3, 4, 0], [0, 4, 5, 3, 0, 3, 4, 0], [0, 0, 3, 3, 4, 4, 0, 0], [0, 5, 3, 4, 0, 5, 4, 0], [0, 3, 0, 4, 5, 3, 4, 0]],
};

// Générateur pseudo-aléatoire reproductible (mulberry32)
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function keyInfo(sf, minor) {
  const majorTonic = (((sf * 7) % 12) + 12) % 12;
  const tonic = minor ? (majorTonic + 9) % 12 : majorTonic;
  const name = sf > 0 && SHARP_NAMES[tonic] ? SHARP_NAMES[tonic] : PC_NAMES[tonic];
  return { tonic, scale: minor ? HARMONIC_MINOR : MAJOR, name: `${name} ${minor ? tr('mineur') : tr('majeur')}` };
}

/**
 * @returns {{ title, parts, meta, info: { level, key, meter, bars, seed } }}
 */
export function generateSight(level, seed = Date.now()) {
  const cfg = LEVELS[level] || LEVELS[1];
  const rand = rng(seed);
  const pick = (list) => list[Math.floor(rand() * list.length)];

  const [num, den] = pick(cfg.meters);
  const barLen = (num * 4) / den;
  const [sf, minor] = pick(cfg.keys);
  const key = keyInfo(sf, minor);
  const pcs = key.scale.map((s) => (s + key.tonic) % 12);
  const inScale = (m) => pcs.includes(((m % 12) + 12) % 12);

  // Notes de la gamme dans la tessiture de la main droite
  const rhNotes = [];
  for (let m = cfg.rh[0]; m <= cfg.rh[1]; m++) if (inScale(m)) rhNotes.push(m);
  const chordPcs = (deg) => [0, 2, 4].map((k) => pcs[(deg + k) % 7]);

  const progression = pick(PROGRESSIONS[cfg.bars]);
  const strongBeats = num === 6 ? [0, 1.5] : num === 4 ? [0, 2] : [0];
  const patterns = cfg.rhythms[num];
  const spb = 60 / cfg.bpm * (num === 6 ? 1.5 / 1.5 : 1);

  // --- Main droite ---
  const rhEvents = []; // { beat, len, midi | null }
  let idx = Math.floor(rhNotes.length / 2);
  // Départ sur une note de l'accord de tonique, au milieu de la tessiture
  const startCandidates = rhNotes.map((m, i) => ({ m, i })).filter(({ m }) => chordPcs(0).includes(m % 12));
  idx = startCandidates.reduce((best, c) => (Math.abs(c.i - rhNotes.length / 2) < Math.abs(best.i - rhNotes.length / 2) ? c : best), startCandidates[0]).i;
  let first = true;
  for (let bar = 0; bar < cfg.bars; bar++) {
    const last = bar === cfg.bars - 1;
    const pattern = last ? (num === 6 ? [3] : [barLen]) : pick(patterns);
    const chord = chordPcs(progression[bar]);
    let pos = 0;
    for (const v of pattern) {
      const len = Math.abs(v);
      const beat = bar * barLen + pos;
      if (v < 0) {
        rhEvents.push({ beat, len, midi: null });
        pos += len;
        continue;
      }
      if (!first) {
        const strong = strongBeats.some((s) => Math.abs(pos - s) < 1e-6);
        if (last) {
          // Fin sur la tonique la plus proche
          const tonicIdx = rhNotes.map((m, i) => ({ m, i })).filter(({ m }) => m % 12 === key.tonic);
          idx = tonicIdx.reduce((b, c) => (Math.abs(c.i - idx) < Math.abs(b.i - idx) ? c : b), tonicIdx[0]).i;
        } else if (strong) {
          const options = rhNotes.map((m, i) => ({ m, i })).filter(({ m, i }) => chord.includes(m % 12) && Math.abs(i - idx) <= cfg.maxLeap);
          if (options.length) {
            // Préférence pour les mouvements courts
            const weights = options.map((o) => 1 / (1 + Math.abs(o.i - idx)));
            let r = rand() * weights.reduce((a, b) => a + b, 0);
            let chosen = options[0];
            for (let k = 0; k < options.length; k++) {
              r -= weights[k];
              if (r <= 0) {
                chosen = options[k];
                break;
              }
            }
            idx = chosen.i;
          }
        } else {
          // Temps faible : degré voisin (parfois une tierce à partir du niveau 2), en évitant les bords
          const step = level >= 2 && rand() < 0.2 ? 2 : 1;
          let dir = rand() < 0.5 ? -1 : 1;
          if (idx - step < 0) dir = 1;
          if (idx + step >= rhNotes.length) dir = -1;
          if (level === 1 && rand() < 0.15) dir = 0; // note répétée
          idx = Math.max(0, Math.min(rhNotes.length - 1, idx + dir * step));
        }
      }
      first = false;
      rhEvents.push({ beat, len, midi: rhNotes[idx] });
      pos += len;
    }
  }
  // Niveau 5 : broderies chromatiques (note de passage un demi-ton sous la note suivante)
  if (cfg.chromatic) {
    for (let i = 0; i + 1 < rhEvents.length; i++) {
      const a = rhEvents[i];
      const b = rhEvents[i + 1];
      if (a.midi === null || b.midi === null || a.len > 1) continue;
      if (b.midi - a.midi === 2 && !inScale(b.midi - 1) && rand() < 0.6) a.midi = b.midi - 1;
    }
  }

  // --- Main gauche ---
  const lhEvents = [];
  if (cfg.hands === 2) {
    let prevRoot = null;
    const rootNear = (pc) => {
      const cands = [];
      for (let m = cfg.lh[0]; m <= cfg.lh[1] - 7; m++) if (m % 12 === pc) cands.push(m);
      if (!cands.length) for (let m = cfg.lh[0]; m <= cfg.lh[1]; m++) if (m % 12 === pc) cands.push(m);
      if (prevRoot === null) return cands[Math.floor(cands.length / 2)];
      return cands.reduce((b, c) => (Math.abs(c - prevRoot) < Math.abs(b - prevRoot) ? c : b), cands[0]);
    };
    for (let bar = 0; bar < cfg.bars; bar++) {
      const last = bar === cfg.bars - 1;
      const deg = progression[bar];
      const [r, t, f] = chordPcs(deg);
      const root = rootNear(r);
      prevRoot = root;
      const third = root + ((t - r + 12) % 12);
      const fifth = root + ((f - r + 12) % 12);
      const b0 = bar * barLen;
      // Tierce placée au-dessus de la quinte si la tessiture le permet (accompagnement brisé)
      const upper = third + 12 <= cfg.lh[1] ? third + 12 : third;
      const add = (beat, len, midis) => lhEvents.push({ beat: b0 + beat, len, midis });
      if (last || cfg.bass === 'roots') {
        if (!last && num === 4 && rand() < 0.4) {
          add(0, 2, [root]);
          add(2, 2, [fifth - 12 >= cfg.lh[0] ? fifth - 12 : fifth]);
        } else add(0, barLen, last && level >= 4 ? [root, fifth] : [root]);
      } else if (cfg.bass === 'broken') {
        if (num === 3) {
          add(0, 1, [root]);
          add(1, 1, [third, fifth]);
          add(2, 1, [third, fifth]);
        } else if (rand() < 0.5) {
          [root, fifth, upper, fifth].forEach((m, k) => add(k, 1, [m]));
        } else {
          add(0, 2, [root, fifth]);
          add(2, 2, [root, fifth]);
        }
      } else if (cfg.bass === 'alberti') {
        if (num === 6) {
          [root, fifth, upper, fifth, upper, fifth].forEach((m, k) => add(k * 0.5, 0.5, [m]));
        } else if (num === 3) {
          add(0, 1, [root]);
          add(1, 1, [third, fifth]);
          add(2, 1, [third, fifth]);
        } else {
          [root, fifth, upper, fifth, root, fifth, upper, fifth].forEach((m, k) => add(k * 0.5, 0.5, [m]));
        }
      }
    }
  }

  // --- Conversion en notes (secondes) ---
  const toNotes = (events, velocity) => {
    const out = [];
    for (const e of events) {
      const ms = e.midis || (e.midi !== null ? [e.midi] : []);
      for (const midi of ms) {
        const start = e.beat * spb;
        out.push({ midi, velocity, start, end: start + e.len * spb * 0.94 });
      }
    }
    return out;
  };
  const parts = [{ name: tr('Main droite'), program: 0, instrument: 'Piano', notes: toNotes(rhEvents, 84) }];
  if (cfg.hands === 2) parts.push({ name: tr('Main gauche'), program: 0, instrument: 'Piano', notes: toNotes(lhEvents, 66) });

  const meta = {
    tempo: [{ beat: 0, sec: 0, spb }],
    time: [{ beat: 0, num, den }],
    key: [{ beat: 0, sf, minor }],
    pickup: 0,
  };
  const meter = `${num}/${den}`;
  return {
    title: tr`Lecture à vue · niveau ${level} · ${key.name}`,
    parts,
    meta,
    info: { level, key: key.name, meter, bars: cfg.bars, seed, barLen, tonic: key.tonic, rhRange: cfg.rh, lhRange: cfg.lh, inScale },
  };
}
