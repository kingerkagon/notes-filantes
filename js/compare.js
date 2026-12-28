// Comparaison de votre jeu avec le modèle : notes à temps, en avance, en retard, oubliées, fausses,
// tendance générale et mesures à retravailler.
import { tr } from './i18n.js';

export const ON_TIME = 0.08; // écart toléré (s) pour une note « à temps »
const MATCH_WINDOW = 0.35; // au-delà, une note jouée ne correspond plus à la note attendue

/**
 * @param model  notes attendues [{ midi, start, end, hand }] (déjà limitées à la partie jouée)
 * @param played notes jouées [{ midi, t, end?, velocity }] (t en temps du morceau)
 * @param options timing : évaluer le rythme (mode « En rythme ») ; barOf(sec) → numéro de mesure
 */
export function compareTake(model, played, { timing = true, barOf = null } = {}) {
  const items = model.map((note) => ({ note, status: 'missed', dt: null, played: null }));
  const used = new Set();
  // Appariement glouton par écart croissant : chaque note jouée sert au plus une fois
  const pairs = [];
  items.forEach((it, i) => {
    played.forEach((p, j) => {
      if (p.midi !== it.note.midi) return;
      const dt = p.t - it.note.start;
      if (Math.abs(dt) <= MATCH_WINDOW) pairs.push({ i, j, dt });
    });
  });
  pairs.sort((a, b) => Math.abs(a.dt) - Math.abs(b.dt));
  const done = new Set();
  for (const { i, j, dt } of pairs) {
    if (done.has(i) || used.has(j)) continue;
    done.add(i);
    used.add(j);
    const it = items[i];
    it.dt = dt;
    it.played = played[j];
    it.status = !timing || Math.abs(dt) <= ON_TIME ? 'ok' : dt < 0 ? 'early' : 'late';
  }
  const extras = played.filter((_, j) => !used.has(j));

  const count = (s) => items.filter((x) => x.status === s).length;
  const summary = {
    total: items.length,
    ok: count('ok'),
    early: count('early'),
    late: count('late'),
    missed: count('missed'),
    wrong: extras.length,
  };
  // Tendance : écart médian des notes jouées (positif = en retard)
  const dts = items.filter((x) => x.dt !== null).map((x) => x.dt).sort((a, b) => a - b);
  summary.medianDt = dts.length ? dts[Math.floor(dts.length / 2)] : 0;
  summary.spread = dts.length ? Math.sqrt(dts.reduce((s, d) => s + (d - summary.medianDt) ** 2, 0) / dts.length) : 0;
  summary.pct = items.length ? Math.round((summary.ok / (items.length + extras.length)) * 100) : 0;

  // Mesures où les erreurs se concentrent
  let bars = [];
  if (barOf) {
    const by = new Map();
    const add = (bar, k) => {
      if (!by.has(bar)) by.set(bar, { bar, notes: 0, errors: 0, start: Infinity });
      const b = by.get(bar);
      if (k === 'note') b.notes++;
      else b.errors++;
    };
    for (const it of items) {
      const bar = barOf(it.note.start);
      add(bar, 'note');
      if (it.status !== 'ok') add(bar, 'err');
      const b = by.get(bar);
      b.start = Math.min(b.start, it.note.start);
    }
    for (const p of extras) {
      const bar = barOf(p.t);
      add(bar, 'err');
      const b = by.get(bar);
      b.start = Math.min(b.start, p.t);
    }
    bars = [...by.values()]
      .filter((b) => b.errors > 0)
      .sort((a, b) => b.errors - a.errors || a.bar - b.bar);
  }
  return { items, extras, summary, bars };
}

// Phrase de bilan sur le rythme
export function timingAdvice(summary) {
  const ms = Math.round(Math.abs(summary.medianDt) * 1000);
  const played = summary.ok + summary.early + summary.late;
  if (played < 4) return '';
  if (summary.early + summary.late <= played * 0.15) return tr('Rythme régulier : la grande majorité des notes tombent à temps.');
  if (summary.medianDt > 0.05) return tr`Vous avez tendance à jouer en retard (${ms} ms en moyenne) : anticipez un peu, en écoutant le métronome.`;
  if (summary.medianDt < -0.05) return tr`Vous avez tendance à jouer en avance (${ms} ms en moyenne) : ne précipitez pas, laissez venir les notes.`;
  if (summary.spread > 0.09) return tr('Pas de retard ni d’avance en moyenne, mais un rythme irrégulier : travaillez au métronome, plus lentement.');
  return tr('Quelques notes décalées, mais pas de tendance générale.');
}

// Morceau « révision » : vos notes jouées, colorées selon le résultat, et le modèle en contour
export function reviewNotes(result) {
  const notes = [];
  for (const it of result.items) {
    if (!it.played) continue;
    const p = it.played;
    notes.push({ midi: p.midi, start: p.t, end: Math.max(p.t + 0.08, p.end ?? p.t + 0.3), velocity: p.velocity ?? 80, hand: it.status === 'ok' ? 'P' : 'E' });
  }
  for (const p of result.extras) {
    notes.push({ midi: p.midi, start: p.t, end: Math.max(p.t + 0.08, p.end ?? p.t + 0.3), velocity: p.velocity ?? 80, hand: 'X' });
  }
  notes.sort((a, b) => a.start - b.start || a.midi - b.midi);
  const ghosts = result.items.map((it) => ({ midi: it.note.midi, start: it.note.start, end: it.note.end, status: it.status }));
  return { notes, ghosts };
}
