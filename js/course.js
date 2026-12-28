// Parcours guidé : une suite de leçons classées par difficulté.
// Chaque leçon réussie (score ≥ seuil) débloque la suivante.
import { tr } from './i18n.js';

const KEY = 'notes-filantes-course';

const song = (id, piece, title, opts, pass = 80) => ({ id, type: 'song', title, piece, mode: 'wait', hands: 'RL', tempo: 100, ...opts, pass });
const reading = (id, title, clef, level, pass = 80, length = 20) => ({ id, type: 'reading', title, clef, level, length, pass });
const sight = (id, title, level, pass = 80, mode = 'wait') => ({ id, type: 'sight', title, level, mode, pass });
const ear = (id, title, mode, level, pass = 70, length = 10) => ({ id, type: 'ear', title, mode, level, length, pass });
const theory = (id, title, mode, level, pass = 70, length = 8) => ({ id, type: 'theory', title, mode, level, length, pass });
const dyn = (id, title, level, pass = 70, length = 10) => ({ id, type: 'dynamics', title, level, length, pass });

export const COURSE = [
  {
    title: tr('Premiers pas'),
    intro: tr('Trouver les notes, jouer une main, écouter.'),
    lessons: [
      song('c1-gamme', 'gamme-do', tr('La gamme de do, main droite'), { hands: 'R' }),
      reading('c1-lire', tr('Lire les notes en clé de sol'), 'treble', 1, 80, 10),
      song('c1-lune', 'clair-de-lune', tr('Au clair de la lune, main droite'), { hands: 'R' }),
      ear('c1-oreille', tr('Monter ou descendre ? Premiers intervalles'), 'intervals', 1, 60),
      song('c1-lune-2', 'clair-de-lune', tr('Au clair de la lune, les deux mains'), {}),
    ],
  },
  {
    title: tr('Les deux mains'),
    intro: tr('La clé de fa, la main gauche et les premières nuances.'),
    lessons: [
      reading('c2-fa', tr('Lire les notes en clé de fa'), 'bass', 1, 80, 10),
      song('c2-jacques-g', 'frere-jacques', tr('Frère Jacques, main gauche'), { hands: 'L' }),
      song('c2-jacques', 'frere-jacques', tr('Frère Jacques, les deux mains'), {}),
      dyn('c2-nuances', tr('Jouer doux, jouer fort'), 1, 60, 9),
      sight('c2-vue', tr('Première lecture à vue'), 1, 75),
    ],
  },
  {
    title: tr('Le rythme'),
    intro: tr('Jouer en mesure, sans que le morceau vous attende.'),
    lessons: [
      song('c3-lune-r', 'clair-de-lune', tr('Au clair de la lune, en rythme'), { mode: 'rhythm', tempo: 80 }, 75),
      theory('c3-gamme', tr('Gammes de do, sol, fa et ré'), 'scales', 1, 60, 6),
      song('c3-ah', 'ah-vous-dirai-je', tr('Ah ! vous dirai-je, maman'), {}),
      ear('c3-accords', tr('Majeur ou mineur ?'), 'chords', 1, 70),
      song('c3-ah-r', 'ah-vous-dirai-je', tr('Ah ! vous dirai-je, maman, en rythme'), { mode: 'rhythm', tempo: 80 }, 75),
      sight('c3-vue', tr('Lecture à vue, niveau 2'), 2, 75),
    ],
  },
  {
    title: tr('Premiers classiques'),
    intro: tr('Bach, Beethoven et les accords.'),
    lessons: [
      reading('c4-lire', tr('Notes avec lignes supplémentaires'), 'treble', 2, 80),
      song('c4-menuet-d', 'menuet-sol', tr('Menuet en sol, main droite'), { hands: 'R' }),
      theory('c4-accords', tr('Jouer les accords majeurs et mineurs'), 'chords', 1, 70),
      song('c4-menuet', 'menuet-sol', tr('Menuet en sol, les deux mains'), {}),
      ear('c4-melodie', tr('Rejouer une mélodie de 3 notes'), 'melody', 1, 60, 8),
      song('c4-elise-d', 'lettre-a-elise', tr('Lettre à Élise, main droite'), { hands: 'R' }),
      sight('c4-vue', tr('Lecture à vue à deux mains'), 3, 75),
    ],
  },
  {
    title: 'Expression',
    intro: tr('Nuances, intervalles et un prélude de Bach.'),
    lessons: [
      dyn('c5-nuances', tr('Les six nuances'), 2, 50, 12),
      song('c5-elise', 'lettre-a-elise', tr('Lettre à Élise, les deux mains'), {}),
      reading('c5-fa', tr('Clé de fa avec lignes supplémentaires'), 'bass', 2, 80),
      ear('c5-intervalles', tr('Tous les intervalles'), 'intervals', 2, 60),
      song('c5-prelude', 'prelude-do', tr('Prélude en do majeur (Bach)'), {}),
      theory('c5-gammes', tr('Gammes majeures jusqu’à 4 altérations'), 'scales', 2, 60, 6),
    ],
  },
  {
    title: tr('Vers les grandes œuvres'),
    intro: tr('Altérations, septièmes et morceaux avancés.'),
    lessons: [
      reading('c6-alter', tr('Lire les dièses et les bémols'), 'both', 3, 75),
      ear('c6-accords', tr('Reconnaître 4 types d’accords'), 'chords', 2, 60),
      song('c6-gymno', 'gymnopedie-1', tr('Gymnopédie n° 1, main droite'), { hands: 'R', tempo: 80 }, 75),
      theory('c6-septiemes', tr('Accords de septième'), 'chords', 3, 60),
      sight('c6-vue', tr('Lecture à vue, niveau 4'), 4, 70),
      ear('c6-melodie', tr('Mélodies de 4 notes'), 'melody', 2, 50, 8),
      song('c6-sonate', 'sonate-facile', tr('Sonate facile de Mozart, main droite'), { hands: 'R', tempo: 80 }, 75),
      theory('c6-mineures', tr('Gammes majeures et mineures'), 'scales', 3, 50, 6),
    ],
  },
];

export const ALL_LESSONS = COURSE.flatMap((ch, ci) => ch.lessons.map((l, li) => ({ ...l, chapter: ci, number: li + 1 })));

export class CourseState {
  constructor(storage = globalThis.localStorage) {
    this.storage = storage;
    this.best = {};
    try {
      Object.assign(this.best, JSON.parse(storage?.getItem(KEY) || '{}').best || {});
    } catch {
      /* illisible : on repart de zéro */
    }
  }

  save() {
    try {
      this.storage?.setItem(KEY, JSON.stringify({ best: this.best }));
    } catch {
      /* stockage indisponible */
    }
  }

  passed(lesson) {
    return (this.best[lesson.id] ?? -1) >= lesson.pass;
  }

  // Une leçon est ouverte quand toutes les précédentes sont réussies
  unlocked(lesson) {
    const i = ALL_LESSONS.findIndex((l) => l.id === lesson.id);
    return ALL_LESSONS.slice(0, i).every((l) => this.passed(l));
  }

  current() {
    return ALL_LESSONS.find((l) => !this.passed(l)) || null;
  }

  next(lesson) {
    const i = ALL_LESSONS.findIndex((l) => l.id === lesson.id);
    return ALL_LESSONS[i + 1] || null;
  }

  // Enregistre un résultat ; renvoie { passed, firstPass, best }
  record(lesson, pct) {
    const was = this.passed(lesson);
    this.best[lesson.id] = Math.max(this.best[lesson.id] ?? 0, pct);
    this.save();
    const passed = pct >= lesson.pass;
    return { passed, firstPass: passed && !was, best: this.best[lesson.id] };
  }

  count() {
    return { done: ALL_LESSONS.filter((l) => this.passed(l)).length, total: ALL_LESSONS.length };
  }
}
