// Nuances : de pianissimo à fortissimo, d'après la force de frappe (vélocité MIDI 1–127).
import { tr } from './i18n.js';

export const DYN = [
  { mark: 'pp', name: 'pianissimo', label: tr('très doux'), min: 1, vel: 33 },
  { mark: 'p', name: 'piano', label: tr('doux'), min: 40, vel: 48 },
  { mark: 'mp', name: 'mezzo piano', label: tr('moyennement doux'), min: 55, vel: 62 },
  { mark: 'mf', name: 'mezzo forte', label: tr('moyennement fort'), min: 70, vel: 77 },
  { mark: 'f', name: 'forte', label: tr('fort'), min: 85, vel: 92 },
  { mark: 'ff', name: 'fortissimo', label: tr('très fort'), min: 100, vel: 110 },
];

export function velocityLevel(v) {
  let i = 0;
  while (i + 1 < DYN.length && v >= DYN[i + 1].min) i++;
  return i;
}

const EXTRA = { pppp: 20, ppp: 26, fff: 120, ffff: 126, sf: 100, sfz: 104, fz: 100, rf: 96, rfz: 100, fp: 92, sfp: 100 };
export function markVelocity(mark) {
  return DYN.find((d) => d.mark === mark)?.vel ?? EXTRA[mark] ?? 80;
}

// Le morceau a-t-il de vraies nuances ? (indications de partition ou vélocités variées)
export function songHasDynamics(notes, meta) {
  if (meta?.dynamics?.length) return true;
  const levels = new Set();
  let sum = 0;
  let sq = 0;
  let n = 0;
  for (const x of notes) {
    if (x.hand !== 'R' && x.hand !== 'L') continue;
    levels.add(velocityLevel(x.velocity));
    sum += x.velocity;
    sq += x.velocity * x.velocity;
    n++;
  }
  if (n < 8) return false;
  const sd = Math.sqrt(Math.max(0, sq / n - (sum / n) ** 2));
  return levels.size >= 2 && sd >= 7;
}

// Jugement d'une note jouée par rapport à la nuance attendue
export function judgeDynamic(target, played) {
  const t = velocityLevel(target);
  const p = velocityLevel(played);
  const diff = p - t;
  return { target: t, played: p, diff, ok: Math.abs(diff) <= 1, verdict: Math.abs(diff) <= 1 ? tr('juste') : diff > 0 ? tr('trop fort') : tr('trop doux') };
}

export const DYN_LEVELS = {
  1: tr('Trois nuances : piano, mezzo forte, forte'),
  2: tr('Les six nuances, de pianissimo à fortissimo'),
};

// Exercice : jouer une note à la nuance demandée
export class DynamicsTrainer {
  constructor({ level = 1, length = 12, random = Math.random } = {}) {
    Object.assign(this, { level, length, random });
    // Niveau 1 : trois zones larges (p = pp ou p, mf = mp ou mf, f = f ou ff)
    this.targets = level === 1 ? [{ mark: 'p', levels: [0, 1] }, { mark: 'mf', levels: [2, 3] }, { mark: 'f', levels: [4, 5] }] : DYN.map((d, i) => ({ mark: d.mark, levels: [i] }));
    this.start();
  }

  start() {
    this.index = 0;
    this.firstTry = 0;
    this.mistakes = 0;
    this.done = false;
    this.streak = 0;
    this.bestStreak = 0;
    this.misses = new Map();
    this.next();
  }

  next() {
    let t;
    do t = this.targets[Math.floor(this.random() * this.targets.length)];
    while (this.q && t.mark === this.q.mark && this.targets.length > 1 && this.random() < 0.7);
    const d = DYN.find((x) => x.mark === t.mark);
    this.q = {
      mark: t.mark,
      levels: t.levels,
      prompt: t.mark,
      promptClass: 'dyn',
      sub: tr`${d.name[0].toUpperCase()}${d.name.slice(1)} : jouez une note ${d.label}`,
      input: 'piano',
      meter: true,
      choices: null,
    };
    this.mistakes = 0;
  }

  noteOn(midi, velocity) {
    if (this.done) return { state: 'ignore' };
    const level = velocityLevel(velocity);
    const ok = this.q.levels.includes(level);
    const played = DYN[level];
    if (!ok) {
      this.mistakes++;
      const lo = Math.min(...this.q.levels);
      return { state: 'wrong', level, velocity, message: tr`${level > lo ? tr('Trop fort') : tr('Trop doux')} : c’était ${played.mark} (${played.name}). Réessayez.` };
    }
    const first = this.mistakes === 0;
    if (first) {
      this.firstTry++;
      this.streak++;
      this.bestStreak = Math.max(this.bestStreak, this.streak);
    } else {
      this.streak = 0;
      this.misses.set(this.q.mark, (this.misses.get(this.q.mark) || 0) + 1);
    }
    this.index++;
    if (this.index >= this.length) this.done = true;
    return { state: 'good', final: true, correct: first, level, velocity, message: tr`Bravo : ${played.mark} (vélocité ${velocity}).` };
  }

  results() {
    return {
      total: this.length,
      firstTry: this.firstTry,
      accuracy: Math.round((this.firstTry / this.length) * 100),
      bestStreak: this.bestStreak,
      review: [...this.misses].map(([mark, n]) => `${mark} (${n})`),
    };
  }
}
