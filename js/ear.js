// Oreille musicale : reconnaître des intervalles et des accords, rejouer une courte mélodie.
import { QUALITIES, midiLabel, pcOf } from './theory.js';
import { tr } from './i18n.js';

export const INTERVALS = [
  { semi: 1, name: tr('Seconde mineure'), short: tr('2de m'), song: tr('le thème des Dents de la mer') },
  { semi: 2, name: tr('Seconde majeure'), short: tr('2de M'), song: tr('Frère Jacques (« Frè-re »)') },
  { semi: 3, name: tr('Tierce mineure'), short: tr('3ce m'), song: 'Smoke on the Water' },
  { semi: 4, name: tr('Tierce majeure'), short: tr('3ce M'), song: 'Oh When the Saints' },
  { semi: 5, name: tr('Quarte juste'), short: tr('4te'), song: tr('La Marseillaise (« Allons »)') },
  { semi: 6, name: tr('Triton'), short: tr('Triton'), song: tr('Maria de West Side Story (« Ma-ri- »)') },
  { semi: 7, name: tr('Quinte juste'), short: tr('5te'), song: tr('Ah ! vous dirai-je, maman (« vous di- »)') },
  { semi: 8, name: tr('Sixte mineure'), short: tr('6te m'), song: null },
  { semi: 9, name: tr('Sixte majeure'), short: tr('6te M'), song: tr('My Bonnie (« My Bon- »)') },
  { semi: 10, name: tr('Septième mineure'), short: tr('7e m'), song: tr('le thème de Star Trek') },
  { semi: 11, name: tr('Septième majeure'), short: tr('7e M'), song: null },
  { semi: 12, name: 'Octave', short: 'Octave', song: tr('Over the Rainbow (« Some-where »)') },
];

export const EAR_MODES = { intervals: tr('Intervalles'), chords: tr('Accords'), melody: tr('Mélodies') };
export const EAR_LEVELS = {
  intervals: {
    1: tr('Seconde, tierce majeure, quarte, quinte et octave, en montant'),
    2: tr('Tous les intervalles, en montant'),
    3: tr('Tous les intervalles, en montant, en descendant ou joués ensemble'),
  },
  chords: {
    1: tr('Majeur ou mineur ?'),
    2: tr('Majeur, mineur, diminué ou augmenté'),
    3: tr('Avec les accords de septième'),
  },
  melody: {
    1: tr('3 notes en do majeur, par notes voisines'),
    2: tr('4 notes en do majeur, avec de petits sauts'),
    3: tr('5 notes, en majeur ou en mineur, avec des sauts'),
  },
};

const LEVEL_INTERVALS = { 1: [2, 4, 5, 7, 12], 2: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 3: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] };
const LEVEL_CHORDS = { 1: ['maj', 'min'], 2: ['maj', 'min', 'dim', 'aug'], 3: ['maj', 'min', 'dim', 'aug', 'dom7', 'maj7', 'min7'] };
const CHORD_LABEL = { maj: tr('Majeur'), min: tr('Mineur'), dim: tr('Diminué'), aug: tr('Augmenté'), dom7: '7', maj7: tr('Majeur 7'), min7: tr('Mineur 7') };
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 11];

export class EarTrainer {
  constructor({ mode = 'intervals', level = 1, length = 10, random = Math.random } = {}) {
    Object.assign(this, { mode, level, length, random });
    this.start();
  }

  rand(a, b) {
    return a + Math.floor(this.random() * (b - a + 1));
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
    const prev = this.q?.answer;
    let q;
    for (let guard = 0; guard < 10; guard++) {
      q = this.mode === 'intervals' ? this.makeInterval() : this.mode === 'chords' ? this.makeChord() : this.makeMelody();
      if (q.answer !== prev || this.mode === 'melody') break;
    }
    this.q = q;
    this.mistakes = 0;
    this.pos = 0;
  }

  makeInterval() {
    const semi = this.pick(LEVEL_INTERVALS[this.level]);
    const dir = this.level === 3 ? this.pick(['up', 'down', 'together']) : 'up';
    const low = this.rand(53, 67 - Math.min(semi, 7));
    const a = dir === 'down' ? low + semi : low;
    const b = dir === 'down' ? low : low + semi;
    const play = dir === 'together'
      ? [{ midi: low, t: 0, d: 1.6 }, { midi: low + semi, t: 0, d: 1.6 }]
      : [{ midi: a, t: 0, d: 0.75 }, { midi: b, t: 0.8, d: 1.1 }];
    return {
      kind: 'interval',
      answer: semi,
      prompt: tr('Quel intervalle ?'),
      sub: dir === 'up' ? tr('Deux notes, en montant') : dir === 'down' ? tr('Deux notes, en descendant') : tr('Deux notes jouées ensemble'),
      input: 'choice',
      choices: LEVEL_INTERVALS[this.level].map((s) => ({ id: s, label: INTERVALS[s - 1].short, title: INTERVALS[s - 1].name })),
      play,
      notes: [a, b],
    };
  }

  makeChord() {
    const quality = this.pick(LEVEL_CHORDS[this.level]);
    const root = this.rand(52, 62);
    const midis = QUALITIES[quality].semis.map((s) => root + s);
    const arp = midis.map((m, i) => ({ midi: m, t: i * 0.38, d: 0.36 }));
    const blockAt = midis.length * 0.38 + 0.35;
    return {
      kind: 'chord',
      answer: quality,
      prompt: tr('Quel accord ?'),
      sub: tr('Joué note par note, puis plaqué'),
      input: 'choice',
      choices: LEVEL_CHORDS[this.level].map((k) => ({ id: k, label: CHORD_LABEL[k] })),
      play: [...arp, ...midis.map((m) => ({ midi: m, t: blockAt, d: 1.6 }))],
      notes: midis,
    };
  }

  makeMelody() {
    const n = this.level + 2;
    const minor = this.level === 3 && this.random() < 0.5;
    const scale = minor ? MINOR : MAJOR;
    const tonic = this.level === 3 ? this.pick(minor ? [57, 62, 64] : [60, 55, 62, 65]) : 60;
    const maxStep = this.level === 1 ? 1 : this.level === 2 ? 2 : 4;
    const [lo, hi] = this.level === 1 ? [0, 4] : this.level === 2 ? [0, 7] : [-3, 9];
    const midiOfDegree = (d) => tonic + Math.floor(d / 7) * 12 + scale[((d % 7) + 7) % 7];
    const degrees = [0];
    while (degrees.length < n) {
      const last = degrees[degrees.length - 1];
      const options = [];
      for (let s = -maxStep; s <= maxStep; s++) if (s !== 0 && last + s >= lo && last + s <= hi) options.push(last + s);
      degrees.push(this.pick(options));
    }
    const notes = degrees.map(midiOfDegree);
    const sf = minor ? { 57: 0, 62: -1, 64: 1 }[tonic] : { 60: 0, 55: 1, 62: 2, 65: -1 }[tonic];
    return {
      kind: 'melody',
      answer: notes.join(','),
      prompt: tr('Rejouez la mélodie'),
      sub: tr`${n} notes · la première est ${midiLabel(notes[0], sf)}`,
      input: 'piano',
      choices: null,
      play: notes.map((m, i) => ({ midi: m, t: i * 0.62, d: 0.58 })),
      notes,
      steps: notes.map((m, i) => (i === 0 ? midiLabel(m, sf) : '?')),
      labels: notes.map((m) => midiLabel(m, sf)),
    };
  }

  record(first) {
    if (first) {
      this.firstTry++;
      this.streak++;
      this.bestStreak = Math.max(this.bestStreak, this.streak);
    } else {
      this.streak = 0;
      const key = this.q.kind === 'interval' ? INTERVALS[this.q.answer - 1].name : this.q.kind === 'chord' ? CHORD_LABEL[this.q.answer] : tr('Mélodies');
      this.misses.set(key, (this.misses.get(key) || 0) + 1);
    }
    this.index++;
    if (this.index >= this.length) this.done = true;
  }

  // Réponse par bouton (intervalles, accords) : une seule tentative
  choose(id) {
    if (this.done || this.q.input !== 'choice') return null;
    const correct = String(id) === String(this.q.answer);
    this.record(correct);
    let message;
    if (this.q.kind === 'interval') {
      const it = INTERVALS[this.q.answer - 1];
      message = correct ? tr`Oui : ${it.name.toLowerCase()}.` : tr`Non, c’était une ${it.name.toLowerCase()}.${it.song ? tr` Pensez à ${it.song}.` : ''}`;
    } else {
      message = correct ? tr`Oui : accord ${CHORD_LABEL[this.q.answer].toLowerCase()}.` : tr`Non, c’était un accord ${CHORD_LABEL[this.q.answer].toLowerCase()}.`;
    }
    return { state: correct ? 'good' : 'wrong', final: true, correct, message };
  }

  // Mélodie rejouée au piano, note par note
  noteOn(midi) {
    if (this.done || this.q.kind !== 'melody') return { state: 'ignore' };
    const expected = this.q.notes[this.pos];
    if (midi !== expected) {
      this.mistakes++;
      const sameName = pcOf(midi) === pcOf(expected);
      return { state: 'wrong', message: sameName ? tr('Bonne note, mais pas à la bonne octave.') : midi > expected ? tr('Trop haut.') : tr('Trop bas.') };
    }
    this.q.steps[this.pos] = this.q.labels[this.pos];
    this.pos++;
    if (this.pos >= this.q.notes.length) {
      const correct = this.mistakes === 0;
      this.record(correct);
      return { state: 'good', final: true, correct, step: this.pos - 1, message: correct ? tr('Parfait, du premier coup !') : tr('Mélodie retrouvée.') };
    }
    return { state: 'progress', step: this.pos - 1 };
  }

  hintKeys() {
    return this.q.kind === 'melody' ? [this.q.notes[this.pos]] : this.q.notes;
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
