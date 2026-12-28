// Correction d'une partition lue (ou de tout morceau MIDI) note par note : hauteur, durée, main,
// suppression, ajout. Travaille sur les pistes du fichier (notes en secondes) et sa carte des temps.
// Les doigtés suivent les notes (propriété finger).

import { beatAt, secAt, buildBars } from './score.js';
import { tr } from './i18n.js';

const SAME = 0.02; // écart (s) en dessous duquel deux débuts sont confondus

// Valeurs proposées, en noires
export const DURATIONS = [
  { beats: 4, label: tr('Ronde') },
  { beats: 2, label: tr('Blanche') },
  { beats: 1, label: tr('Noire') },
  { beats: 0.5, label: tr('Croche') },
  { beats: 0.25, label: tr('Double') },
  { beats: 0.125, label: tr('Triple') },
];

const clone = (parts) => parts.map((p) => ({ ...p, notes: p.notes.map((n) => ({ ...n })) }));
const sameStart = (a, b) => Math.abs(a - b) < SAME;

export function findNote(parts, ref) {
  return parts[ref.part]?.notes.find((n) => n.midi === ref.midi && sameStart(n.start, ref.start)) || null;
}

// Durée écrite d'une note : { beats (jouée), dotted, base (valeur du tableau, ou null), written (noires) }.
// Une note jouée un peu détachée (raccourcie) garde sa valeur écrite.
export function noteValue(meta, note) {
  const beats = beatAt(meta, note.end) - beatAt(meta, note.start);
  let best = null;
  for (const d of DURATIONS) {
    for (const dotted of [false, true]) {
      const r = beats / (d.beats * (dotted ? 1.5 : 1));
      if (r < 0.7 || r > 1.04) continue;
      const score = Math.abs(r - 0.97);
      if (!best || score < best.score) best = { score, dotted, base: d.beats };
    }
  }
  if (!best) return { beats, dotted: false, base: null, written: beats };
  return { beats, dotted: best.dotted, base: best.base, written: best.base * (best.dotted ? 1.5 : 1) };
}

/**
 * Applique une correction. Renvoie { parts, ref } : nouvelles pistes et note à garder sélectionnée.
 * op : { type: 'pitch', midi } | { type: 'duration', beats } | { type: 'delete' } | { type: 'add', midi } | { type: 'part', to }
 */
export function fixNote(partsIn, meta, ref, op) {
  const parts = clone(partsIn);
  const part = parts[ref.part];
  const note = part && findNote(parts, ref);
  if (!note) throw new Error(tr('Note introuvable : touchez-la de nouveau.'));
  const exists = (p, midi, start) => p.notes.some((n) => n !== note && n.midi === midi && sameStart(n.start, start));
  const sort = (p) => p.notes.sort((a, b) => a.start - b.start || a.midi - b.midi);

  if (op.type === 'pitch') {
    const midi = Math.max(21, Math.min(108, op.midi));
    if (midi === note.midi) return { parts, ref };
    if (exists(part, midi, note.start)) throw new Error(tr('Cette note existe déjà dans l’accord.'));
    note.midi = midi;
    sort(part);
    return { parts, ref: { ...ref, midi } };
  }

  if (op.type === 'add') {
    const midi = Math.max(21, Math.min(108, op.midi));
    if (midi === note.midi || exists(part, midi, note.start)) throw new Error(tr('Cette note est déjà dans l’accord.'));
    const added = { midi, start: note.start, end: note.end, velocity: note.velocity };
    part.notes.push(added);
    sort(part);
    return { parts, ref: { ...ref, midi } };
  }

  if (op.type === 'delete') {
    if (part.notes.length <= 1) throw new Error(tr('C’est la dernière note de cette piste : elle ne peut pas être supprimée.'));
    part.notes.splice(part.notes.indexOf(note), 1);
    // Sélection suivante : une autre note du même accord, sinon la suivante de la piste
    const next = part.notes.find((n) => sameStart(n.start, note.start)) || part.notes.find((n) => n.start > note.start) || part.notes[part.notes.length - 1];
    return { parts, ref: { part: ref.part, midi: next.midi, start: next.start } };
  }

  if (op.type === 'part') {
    const to = parts[op.to];
    if (!to || op.to === ref.part) return { parts, ref };
    if (part.notes.length <= 1) throw new Error(tr('C’est la dernière note de cette piste : elle ne peut pas changer de main.'));
    if (exists(to, note.midi, note.start)) throw new Error(tr('Cette note existe déjà dans l’autre main.'));
    part.notes.splice(part.notes.indexOf(note), 1);
    to.notes.push(note);
    sort(to);
    return { parts, ref: { part: op.to, midi: note.midi, start: note.start } };
  }

  if (op.type === 'duration') {
    if (!meta?.tempo?.length) throw new Error(tr('Ce morceau n’a pas de mesures : la durée ne peut pas être changée ici.'));
    const b0 = beatAt(meta, note.start);
    const oldEnd = beatAt(meta, note.end);
    const v = noteValue(meta, note);
    const ratio = Math.min(1, v.beats / v.written); // détaché du jeu conservé
    const delta = op.beats - v.written; // la suite se décale de la différence de valeur écrite
    const newEnd = b0 + op.beats * ratio;
    if (Math.abs(delta) < 1e-6) return { parts, ref };
    const last = Math.max(...parts.flatMap((p) => p.notes.map((n) => beatAt(meta, n.end))));
    const bars = buildBars(meta, last + 16, meta.pickup || 0);
    let bar = bars[0];
    for (const b of bars) if (b.beat <= b0 + 1e-6) bar = b;
    const barEnd = bar.beat + bar.len;
    // Notes du même accord : même nouvelle durée
    const chord = part.notes.filter((n) => sameStart(n.start, note.start) && Math.abs(beatAt(meta, n.end) - oldEnd) < 0.05);
    // La suite de la mesure (même main) suit le changement, comme sur la partition
    const later = part.notes.filter((n) => {
      const b = beatAt(meta, n.start);
      return !chord.includes(n) && b >= b0 + v.written - 0.05 && b < barEnd - 1e-3;
    });
    for (const n of later) {
      const s = beatAt(meta, n.start) + delta;
      const e = beatAt(meta, n.end) + delta;
      n.start = secAt(meta, s);
      n.end = secAt(meta, Math.max(s + 0.05, e));
    }
    for (const n of chord) n.end = secAt(meta, newEnd);
    sort(part);
    return { parts, ref };
  }
  throw new Error(tr`Correction inconnue : ${op.type}`);
}

// Doigtés après réécriture du fichier : rattachés aux notes relues (débuts arrondis au tick près)
export function carryFingers(partsBefore, partsAfter, keyOf) {
  const fingers = {};
  partsBefore.forEach((p, k) => {
    for (const n of p.notes) {
      if (!n.finger) continue;
      const m = partsAfter[k]?.notes.find((x) => x.midi === n.midi && sameStart(x.start, n.start));
      if (m) fingers[keyOf({ ...m, part: k })] = n.finger;
    }
  });
  return fingers;
}

// --- Carte des erreurs ---
// Les erreurs de chaque séance s'ajoutent à celles des séances précédentes, qui s'estompent peu à peu.
export const ERROR_FADE = 0.7;

export function mergeErrors(saved, session) {
  const out = {};
  for (const [k, v] of Object.entries(saved || {})) {
    const x = v * ERROR_FADE;
    if (x >= 0.25) out[k] = Math.round(x * 100) / 100;
  }
  for (const [k, v] of Object.entries(session || {})) out[k] = Math.round(((out[k] || 0) + v) * 100) / 100;
  return out;
}

// Erreurs par mesure : [{ bar (index), num (numéro affiché), errors }] triées de la plus difficile à la plus facile
export function hardestBars(notes, errors, keyOf, bars, meta) {
  const per = new Map();
  for (const n of notes) {
    const v = errors[keyOf(n)];
    if (!v) continue;
    const b = beatAt(meta, n.start);
    let idx = 0;
    for (let i = 0; i < bars.length; i++) if (bars[i].beat <= b + 1e-6) idx = i;
    per.set(idx, (per.get(idx) || 0) + v);
  }
  const offset = bars[0]?.pickup ? 0 : 1;
  return [...per.entries()]
    .map(([bar, errs]) => ({ bar, num: bar + offset, errors: Math.round(errs * 10) / 10 }))
    .sort((a, b) => b.errors - a.errors || a.bar - b.bar);
}
