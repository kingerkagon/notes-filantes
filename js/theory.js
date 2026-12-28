// Accords et gammes : noms, orthographe des notes, et exercices au piano.
import { LETTERS, spell, spelledName } from './score.js';
import { tr } from './i18n.js';

const NATURAL = [0, 2, 4, 5, 7, 9, 11];
const accidental = (a) => (a > 0 ? '♯'.repeat(a) : a < 0 ? '♭'.repeat(-a) : '');
export const pcOf = (m) => ((m % 12) + 12) % 12;
export const noteLabel = (letter, alter) => `${LETTERS[letter]}${accidental(alter)}`;

// Nom simple d'une touche jouée (dièse par défaut)
export const midiLabel = (midi, sf = 0) => spelledName(spell(midi, sf));

export const QUALITIES = {
  maj: { name: tr('majeur'), semis: [0, 4, 7], letters: [0, 2, 4], sym: '' },
  min: { name: tr('mineur'), semis: [0, 3, 7], letters: [0, 2, 4], sym: 'm' },
  dim: { name: tr('diminué'), semis: [0, 3, 6], letters: [0, 2, 4], sym: 'dim' },
  aug: { name: tr('augmenté'), semis: [0, 4, 8], letters: [0, 2, 4], sym: 'aug' },
  dom7: { name: tr('7 (septième de dominante)'), short: '7', semis: [0, 4, 7, 10], letters: [0, 2, 4, 6], sym: '7' },
  maj7: { name: tr('majeur 7'), semis: [0, 4, 7, 11], letters: [0, 2, 4, 6], sym: 'maj7' },
  min7: { name: tr('mineur 7'), semis: [0, 3, 7, 10], letters: [0, 2, 4, 6], sym: 'm7' },
};

// Fondamentales usuelles (lettre, altération) selon le type d'accord
const MAJOR_ROOTS = [[0, 0], [1, -1], [1, 0], [2, -1], [2, 0], [3, 0], [3, 1], [4, 0], [5, -1], [5, 0], [6, -1], [6, 0]];
const MINOR_ROOTS = [[0, 0], [0, 1], [1, 0], [2, -1], [2, 0], [3, 0], [3, 1], [4, 0], [4, 1], [5, 0], [6, -1], [6, 0]];
const rootsFor = (q) => (['min', 'dim', 'min7'].includes(q) ? MINOR_ROOTS : MAJOR_ROOTS);
const ENGLISH = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];

// Notes d'un accord ou d'une gamme, bien orthographiées à partir de la fondamentale
export function spellFrom(rootLetter, rootAlter, semis, letterSteps) {
  const rootPc = pcOf(NATURAL[rootLetter] + rootAlter);
  return semis.map((s, i) => {
    const letter = (rootLetter + letterSteps[i]) % 7;
    let alter = pcOf(rootPc + s) - NATURAL[letter];
    if (alter > 6) alter -= 12;
    if (alter < -6) alter += 12;
    return { letter, alter, pc: pcOf(rootPc + s), label: noteLabel(letter, alter) };
  });
}

export function chordInfo(rootLetter, rootAlter, quality) {
  const q = QUALITIES[quality];
  const tones = spellFrom(rootLetter, rootAlter, q.semis, q.letters);
  const root = noteLabel(rootLetter, rootAlter);
  return {
    name: `${root} ${q.name}`,
    symbol: `${ENGLISH[rootLetter]}${rootAlter > 0 ? '♯' : rootAlter < 0 ? '♭' : ''}${q.sym}`,
    tones,
    pcs: new Set(tones.map((t) => t.pc)),
    rootPc: tones[0].pc,
  };
}

const MAJOR_STEPS = [0, 2, 4, 5, 7, 9, 11, 12];
const HARMONIC_MINOR = [0, 2, 3, 5, 7, 8, 11, 12];
// Gammes : tonique (lettre, altération) par nombre d'altérations à la clé
const MAJOR_KEYS = { 0: [0, 0], 1: [4, 0], 2: [1, 0], 3: [5, 0], 4: [2, 0], '-1': [3, 0], '-2': [6, -1], '-3': [2, -1], '-4': [5, -1] };
const MINOR_KEYS = { 0: [5, 0], 1: [2, 0], 2: [6, 0], 3: [3, 1], '-1': [1, 0], '-2': [4, 0], '-3': [0, 0] };

export function scaleInfo(rootLetter, rootAlter, minor = false) {
  const steps = minor ? HARMONIC_MINOR : MAJOR_STEPS;
  const tones = spellFrom(rootLetter, rootAlter, steps, [0, 1, 2, 3, 4, 5, 6, 7]);
  return { name: `${noteLabel(rootLetter, rootAlter)} ${minor ? tr('mineur (harmonique)') : tr('majeur')}`, tones, steps, rootPc: tones[0].pc };
}

export const THEORY_LEVELS = {
  chords: {
    1: tr('Accords majeurs et mineurs sur Do, Ré, Mi, Fa, Sol et La'),
    2: tr('Majeurs, mineurs, diminués et augmentés, sur toutes les notes'),
    3: tr('Accords de septième : 7, majeur 7 et mineur 7'),
  },
  scales: {
    1: tr('Do, Sol, Fa et Ré majeur, une octave en montant'),
    2: tr('Toutes les gammes majeures jusqu’à 4 altérations, en montant'),
    3: tr('Majeures et mineures harmoniques, en montant puis en redescendant'),
  },
};

export class TheoryTrainer {
  constructor({ mode = 'chords', level = 1, length = 10, random = Math.random } = {}) {
    Object.assign(this, { mode, level, length, random });
    this.start();
  }

  pick(list) {
    return list[Math.floor(this.random() * list.length)];
  }

  start() {
    this.index = 0;
    this.firstTry = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.misses = new Map();
    this.done = false;
    this.q = null;
    this.next();
  }

  next() {
    const prev = this.q?.name;
    let q;
    for (let guard = 0; guard < 20; guard++) {
      q = this.mode === 'chords' ? this.makeChord() : this.makeScale();
      if (q.name !== prev) break;
    }
    this.q = q;
    this.mistakes = 0;
    this.held = new Set();
    this.base = null;
    this.pos = 0;
  }

  makeChord() {
    const qualities = this.level === 1 ? ['maj', 'min'] : this.level === 2 ? ['maj', 'min', 'dim', 'aug'] : ['dom7', 'maj7', 'min7'];
    const quality = this.pick(qualities);
    let roots = rootsFor(quality);
    if (this.level === 1) roots = roots.filter(([l, a]) => a === 0 && l <= 5);
    const [letter, alter] = this.pick(roots);
    const c = chordInfo(letter, alter, quality);
    // Position fondamentale autour du do central, pour l'aide
    let base = 48 + c.rootPc;
    if (base < 53) base += 12;
    const hint = QUALITIES[quality].semis.map((s) => base + s);
    return {
      kind: 'chord',
      name: c.name,
      prompt: c.name,
      symbol: c.symbol,
      sub: tr('Jouez cet accord : toutes ses notes ensemble, dans l’ordre et à l’octave de votre choix.'),
      input: 'piano',
      pcs: c.pcs,
      tones: c.tones,
      hint,
      steps: null,
    };
  }

  makeScale() {
    let letter;
    let alter;
    let minor = false;
    if (this.level === 1) [letter, alter] = this.pick([[0, 0], [4, 0], [3, 0], [1, 0]]);
    else if (this.level === 2) [letter, alter] = MAJOR_KEYS[this.pick(Object.keys(MAJOR_KEYS))];
    else {
      minor = this.random() < 0.5;
      const table = minor ? MINOR_KEYS : MAJOR_KEYS;
      [letter, alter] = table[this.pick(Object.keys(table))];
    }
    const s = scaleInfo(letter, alter, minor);
    const both = this.level === 3;
    const offsets = both ? [...s.steps, ...s.steps.slice(0, -1).reverse()] : s.steps;
    const labels = both ? [...s.tones, ...s.tones.slice(0, -1).reverse()].map((t) => t.label) : s.tones.map((t) => t.label);
    let tonic = 60 + s.rootPc;
    if (tonic > 66) tonic -= 12;
    return {
      kind: 'scale',
      name: s.name,
      prompt: tr`Gamme de ${s.name}`,
      sub: both ? tr('Main droite, une octave en montant puis en redescendant.') : tr('Main droite, une octave en montant, en commençant par la tonique.'),
      input: 'piano',
      rootPc: s.rootPc,
      offsets,
      steps: labels,
      tonic,
      hint: [tonic],
    };
  }

  // Note de l'aide : la prochaine note de la gamme, ou toutes les notes de l'accord
  hintKeys() {
    if (this.q.kind === 'chord') return this.q.hint;
    return [this.base === null ? this.q.tonic : this.base + this.q.offsets[this.pos]];
  }

  finish() {
    const first = this.mistakes === 0;
    if (first) {
      this.firstTry++;
      this.streak++;
      this.bestStreak = Math.max(this.bestStreak, this.streak);
    } else {
      this.streak = 0;
      this.misses.set(this.q.name, (this.misses.get(this.q.name) || 0) + 1);
    }
    this.index++;
    if (this.index >= this.length) this.done = true;
    return first;
  }

  noteOn(midi) {
    if (this.done) return { state: 'ignore' };
    const q = this.q;
    if (q.kind === 'chord') {
      this.held.add(midi);
      const pcs = new Set([...this.held].map(pcOf));
      const extra = [...pcs].find((pc) => !q.pcs.has(pc));
      if (extra !== undefined) {
        this.mistakes++;
        return { state: 'wrong', message: tr`${midiLabel(midi)} ne fait pas partie de l’accord de ${q.name}.` };
      }
      if (pcs.size === q.pcs.size) {
        const correct = this.finish();
        return { state: 'good', final: true, correct, message: tr`Oui ! ${q.tones.map((t) => t.label).join(' – ')}` };
      }
      return { state: 'progress' };
    }
    // Gamme
    if (this.base === null) {
      if (pcOf(midi) !== q.rootPc) {
        this.mistakes++;
        return { state: 'wrong', message: tr`La gamme commence par ${q.steps[0]}.` };
      }
      this.base = midi;
      this.pos = 1;
      return { state: 'progress', step: 0 };
    }
    const expected = this.base + q.offsets[this.pos];
    if (midi !== expected) {
      this.mistakes++;
      return { state: 'wrong', message: tr`Après ${q.steps[this.pos - 1]}, c’est ${q.steps[this.pos]}.` };
    }
    this.pos++;
    if (this.pos >= q.offsets.length) {
      const correct = this.finish();
      return { state: 'good', final: true, correct, step: this.pos - 1, message: correct ? tr('Gamme parfaite !') : tr('Gamme terminée.') };
    }
    return { state: 'progress', step: this.pos - 1 };
  }

  noteOff(midi) {
    this.held?.delete(midi);
  }

  results() {
    return {
      total: this.length,
      firstTry: this.firstTry,
      accuracy: Math.round((this.firstTry / this.length) * 100),
      bestStreak: this.bestStreak,
      review: [...this.misses].map(([name, n]) => (n > 1 ? `${name} (${n})` : name)),
    };
  }
}
