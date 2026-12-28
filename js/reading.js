// Entraînement à la lecture de notes : une note s'affiche sur la portée, on la joue (ou on donne son nom).
import { LETTERS } from './score.js';
import { tr } from './i18n.js';

const NATURAL = [0, 2, 4, 5, 7, 9, 11];

export const READING_LEVELS = {
  1: tr('Notes dans la portée'),
  2: tr('Avec lignes supplémentaires'),
  3: tr('Avec dièses et bémols'),
};

// Étendue (positions diatoniques) par clé et niveau. Do central = 28.
const RANGES = {
  treble: { 1: [30, 38], 2: [26, 42] }, // Mi4–Fa5, puis La3–Do6
  bass: { 1: [18, 26], 2: [14, 30] }, // Sol2–La3, puis Do2–Mi4
};

export const midiOf = (step, alter = 0) => 12 * (Math.floor(step / 7) + 1) + NATURAL[step % 7] + alter;
export const readingKey = (n) => `${n.clef}:${n.step}:${n.alter}`;
export const readingName = (n) => `${LETTERS[n.step % 7]}${n.alter > 0 ? '♯' : n.alter < 0 ? '♭' : ''}`;

export function notePool(clef, level) {
  const clefs = clef === 'both' ? ['treble', 'bass'] : [clef];
  const pool = [];
  for (const c of clefs) {
    const [lo, hi] = RANGES[c][Math.min(2, level)];
    for (let step = lo; step <= hi; step++) {
      const letter = step % 7;
      const alters = level >= 3 ? [0, 1, -1] : [0];
      for (const alter of alters) {
        // Pas de mi♯, si♯, fa♭, do♭ : trop rares pour débuter
        if ((alter === 1 && (letter === 2 || letter === 6)) || (alter === -1 && (letter === 3 || letter === 0))) continue;
        pool.push({ clef: c, step, alter, midi: midiOf(step, alter) });
      }
    }
  }
  return pool;
}

export class ReadingTrainer {
  /**
   * @param {{ clef: 'treble'|'bass'|'both', level: 1|2|3, length?: number, stats?: object, random?: () => number,
   *           now?: () => number }} opts
   * stats : { [readingKey]: { seen, wrong, time } } conservé d'une séance à l'autre
   */
  constructor({ clef = 'treble', level = 1, length = 20, stats = {}, random = Math.random, now = () => performance.now() / 1000 }) {
    this.clef = clef;
    this.level = level;
    this.length = length;
    this.stats = stats;
    this.random = random;
    this.now = now;
    this.pool = notePool(clef, level);
    this.start();
  }

  start() {
    this.count = 0; // notes réussies
    this.firstTry = 0; // réussies du premier coup
    this.errors = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.times = [];
    this.missedKeys = new Map();
    this.done = false;
    this.current = null;
    this.next();
  }

  // Tirage pondéré : les notes souvent ratées ou lentes reviennent plus souvent
  weight(n) {
    const st = this.stats[readingKey(n)];
    if (!st) return 2;
    const errRate = (st.wrong + 1) / (st.seen + 2);
    const slow = st.seen ? Math.min(2, st.time / st.seen / 3) : 0.5;
    return 0.5 + errRate * 5 + slow;
  }

  next() {
    const prev = this.current;
    const candidates = this.pool.filter((n) => !prev || n.midi !== prev.midi || n.clef !== prev.clef);
    const weights = candidates.map((n) => this.weight(n));
    let r = this.random() * weights.reduce((a, b) => a + b, 0);
    let pick = candidates[candidates.length - 1];
    for (let i = 0; i < candidates.length; i++) {
      r -= weights[i];
      if (r <= 0) {
        pick = candidates[i];
        break;
      }
    }
    this.current = pick;
    this.shownAt = this.now();
    this.mistakesOnCurrent = 0;
    return pick;
  }

  /**
   * Réponse au piano ({ midi }) ou par le nom ({ letter, alter }).
   * @returns {{ correct, sameName?, expected, time? }} ; après une bonne réponse, la note suivante est tirée.
   */
  answer(a) {
    if (this.done || !this.current) return null;
    const n = this.current;
    const letter = n.step % 7;
    let correct;
    let sameName = false;
    if (a.midi !== undefined) {
      correct = a.midi === n.midi;
      sameName = !correct && ((a.midi - n.midi) % 12 === 0); // bonne note, mauvaise octave
    } else {
      correct = a.letter === letter && (a.alter ?? 0) === n.alter;
    }
    const key = readingKey(n);
    const st = (this.stats[key] = this.stats[key] || { seen: 0, wrong: 0, time: 0 });
    if (!correct) {
      this.errors++;
      this.streak = 0;
      if (this.mistakesOnCurrent === 0) {
        st.wrong++;
        this.missedKeys.set(key, n);
      }
      this.mistakesOnCurrent++;
      return { correct: false, sameName, expected: n };
    }
    const time = this.now() - this.shownAt;
    const firstTry = this.mistakesOnCurrent === 0;
    st.seen++;
    st.time += Math.min(time, 10);
    if (firstTry) {
      this.firstTry++;
      this.streak++;
      this.bestStreak = Math.max(this.bestStreak, this.streak);
      this.times.push(time);
    }
    this.count++;
    if (this.count >= this.length) {
      this.done = true;
      this.current = null;
    } else this.next();
    return { correct: true, expected: n, time, firstTry };
  }

  get results() {
    const avg = this.times.length ? this.times.reduce((a, b) => a + b, 0) / this.times.length : 0;
    return {
      total: this.length,
      firstTry: this.firstTry,
      accuracy: Math.round((this.firstTry / Math.max(1, this.count)) * 100),
      avgTime: avg,
      bestStreak: this.bestStreak,
      toReview: [...this.missedKeys.values()],
    };
  }
}
