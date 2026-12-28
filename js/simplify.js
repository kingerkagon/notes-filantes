// Version simplifiée d'un morceau : on garde les notes essentielles et on retire les autres.
//
// Règle : aucune note n'est inventée, déplacée ni transposée. Chaque note gardée est une vraie note du morceau, à
// son instant d'origine ; seule sa durée peut s'allonger pour combler la place des notes retirées.
//   1 = allégée : deux notes au plus par main et par accord, ornements retirés
//   2 = simple : la mélodie seule à droite, une note par temps à gauche
//   3 = très simple : mélodie sans les notes rapides, une ou deux basses par mesure

import { buildBars, beatAt } from './score.js';
import { tr } from './i18n.js';

export const SIMPLE_LEVELS = [
  { name: 'Original', hint: tr('Toutes les notes') },
  { name: tr('Allégée'), hint: tr('Deux notes au plus par main, sans les ornements') },
  { name: 'Simple', hint: tr('La mélodie seule à droite, une note par temps à gauche') },
  { name: tr('Très simple'), hint: tr('Mélodie sans les notes rapides, quelques basses à gauche') },
];

const CHORD_GAP = 0.04;
const RULES = {
  1: { keep: 2, gap: { R: 0.1, L: 0.1 }, left: 0 },
  2: { keep: 1, gap: { R: 0.14, L: 0.25 }, left: 2 },
  3: { keep: 1, gap: { R: 0.3, L: 0.6 }, left: 3 },
};
const OCTAVE = 12;

// Importance d'un instant dans la mesure : 4 = premier temps, 3 = milieu, 2 = temps, 1 = demi-temps, 0 = ailleurs
function weightAt(bars, meta, time) {
  const beat = beatAt(meta, time);
  let i = 0;
  let hi = bars.length - 1;
  while (i < hi) {
    const mid = (i + hi + 1) >> 1;
    if (bars[mid].beat <= beat + 0.1) i = mid;
    else hi = mid - 1;
  }
  const bar = bars[i] || { beat: 0, len: 4, num: 4, den: 4 };
  const pos = beat - bar.beat;
  // Mesures composées (6/8, 9/8, 12/8) : le temps vaut une noire pointée
  const compound = bar.den === 8 && bar.num % 3 === 0;
  const unit = compound ? 1.5 : 4 / bar.den;
  const on = (step) => Math.abs(pos - Math.round(pos / step) * step) < 0.1;
  let w = 0;
  if (Math.abs(pos) <= 0.1) w = 4;
  else if (!bar.pickup && Math.round(bar.len / unit) % 2 === 0 && on(bar.len / 2)) w = 3;
  else if (on(unit)) w = 2;
  else if (on(unit / (compound ? 3 : 2))) w = 1;
  return { bar: i, w };
}

function chordsOf(notes) {
  const chords = [];
  for (const n of notes) {
    const c = chords[chords.length - 1];
    if (c && n.start - c.start <= CHORD_GAP) c.notes.push(n);
    else chords.push({ start: n.start, notes: [n] });
  }
  for (const c of chords) c.notes.sort((a, b) => a.midi - b.midi);
  return chords;
}

// Mélodie : la voix du dessus. Une note plus grave qu'une note de mélodie encore tenue est un remplissage.
function melodyOf(chords) {
  const out = [];
  let top = null;
  for (const c of chords) {
    const n = c.notes[c.notes.length - 1];
    const inner = top && n.midi < top.midi && top.end - c.start > 0.15 && top.end - c.start > (n.end - n.start) * 0.5;
    if (inner) continue;
    out.push({ ...c, notes: [n] });
    top = n;
  }
  return out;
}

// Retire les appuis trop rapprochés, les moins importants d'abord ; chaque mesure jouée garde au moins un appui
function thin(chords, gap, minWeight) {
  const best = new Map();
  for (const c of chords) {
    c.rank = c.w * 10 + Math.min(5, (c.notes[c.notes.length - 1].end - c.start) * 4);
    const b = best.get(c.bar);
    if (!b || c.rank > b.rank) best.set(c.bar, c);
  }
  const order = [...chords].sort((a, b) => (best.get(b.bar) === b) - (best.get(a.bar) === a) || b.rank - a.rank || a.start - b.start);
  const kept = [];
  for (const c of order) {
    const first = best.get(c.bar) === c;
    if (!first && c.w < minWeight) continue;
    if (!first && kept.some((k) => Math.abs(k.start - c.start) < gap)) continue;
    kept.push(c);
  }
  return kept.sort((a, b) => a.start - b.start);
}

// Notes gardées dans un accord
function reduce(c, hand, level, prev) {
  const ns = c.notes;
  if (RULES[level].keep === 2) {
    if (ns.length < 2) return ns;
    // Note extrême (mélodie ou basse) et la plus éloignée qui reste à portée d'une octave
    const main = hand === 'R' ? ns[ns.length - 1] : ns[0];
    const rest = ns.filter((n) => n !== main && Math.abs(n.midi - main.midi) <= OCTAVE);
    const other = hand === 'R' ? rest[0] : rest[rest.length - 1];
    return other ? [main, other] : [main];
  }
  if (hand === 'R') return [ns[ns.length - 1]];
  // Main gauche : la basse sur les temps forts, sinon la note la plus proche de la précédente
  if (c.w >= 3 || !prev) return [ns[0]];
  return [ns.reduce((a, b) => (Math.abs(b.midi - prev.midi) < Math.abs(a.midi - prev.midi) ? b : a))];
}

/**
 * @param song morceau (buildSong) avec ses mains
 * @param meta mesures et tempo
 * @param level 0 à 3
 * @returns nouveau morceau ; song.full = nombre de notes à jouer dans l'original
 */
export function simplifySong(song, meta, level) {
  const mine = song.notes.filter((n) => (n.hand === 'R' || n.hand === 'L') && !n.hidden);
  const rule = RULES[level];
  if (!rule || !mine.length) return { ...song, full: mine.length, kept: mine.length };
  const m = meta?.tempo?.length ? meta : { tempo: [{ beat: 0, sec: 0, spb: 0.5 }], time: [], key: [] };
  const bars = buildBars({ ...m, time: m.time || [] }, beatAt(m, song.duration) + 0.01, m.pickup || 0);

  const out = song.notes.filter((n) => !mine.includes(n));
  let count = 0;
  for (const hand of ['R', 'L']) {
    const notes = mine.filter((n) => n.hand === hand);
    let chords = chordsOf(notes);
    for (const c of chords) Object.assign(c, weightAt(bars, m, c.start));
    // Une main gauche seule, ou une main droite d'accords : la « mélodie » reste la voix du dessus
    if (hand === 'R' && level > 1) chords = melodyOf(chords);
    chords = thin(chords, rule.gap[hand], hand === 'L' ? rule.left : 0);
    const picked = [];
    let prev = null;
    for (const c of chords) {
      const ns = reduce(c, hand, level, prev);
      prev = ns[0];
      picked.push({ start: c.start, notes: ns });
    }
    // Durées : une note gardée tient jusqu'à la suivante si les notes retirées occupaient la place
    let k = 0;
    picked.forEach((c, i) => {
      const next = picked[i + 1]?.start ?? Infinity;
      let until = 0;
      while (k < notes.length && notes[k].start < next - 0.001) until = Math.max(until, notes[k++].end);
      for (const n of c.notes) {
        const copy = { ...n, hit: false, missed: false };
        copy.end = Math.max(Math.min(n.end, level > 1 ? next : Infinity), Math.min(until, next - 0.02));
        copy.end = Math.max(copy.end, n.start + 0.05);
        // Les doigtés écrits valaient pour toutes les notes : ils sont recalculés pour la version simplifiée
        delete copy.finger;
        out.push(copy);
        count++;
      }
    });
  }
  // Une même touche ne peut pas être tenue pendant qu'elle est rejouée
  out.sort((a, b) => a.start - b.start || a.midi - b.midi);
  const last = new Map();
  for (const n of out) {
    if (n.hand !== 'R' && n.hand !== 'L') continue;
    const p = last.get(n.midi);
    if (p && p.end > n.start - 0.02 && n.start > p.start + 0.05) p.end = Math.max(p.start + 0.05, n.start - 0.02);
    last.set(n.midi, n);
  }
  return { ...song, notes: out, minMidi: Math.min(...out.map((n) => n.midi)), maxMidi: Math.max(...out.map((n) => n.midi)), full: mine.length, kept: count };
}
