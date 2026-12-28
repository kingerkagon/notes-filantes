// Modèle de partition lu dans un PDF (voir omr.js), puis conversion en morceau jouable.
//
// Modèle : { title, bpm, staves, pickup, measures: [{ num, den, fifths, len,
//            staves: [[{ t, d, rest, notes: [{ midi, finger?, tieStart? }] }]] }] }
// t et d en noires depuis le début de la mesure.
import { tr } from './i18n.js';

const STAFF_NAMES = [tr('Main droite'), tr('Main gauche')];

/**
 * Notes (en secondes) par portée, carte des tempos, mesures et armures.
 * Les notes liées sont réunies en une seule.
 */
export function modelToSong(model, { bpm: forced } = {}) {
  const bpm = Math.max(20, Math.min(400, forced || model.bpm || 100));
  const spb = 60 / bpm;
  const nStaves = Math.max(1, model.staves || Math.max(...model.measures.map((m) => m.staves.length)));
  const parts = Array.from({ length: nStaves }, (_, k) => ({
    name: nStaves === 2 ? STAFF_NAMES[k] : nStaves === 1 ? 'Piano' : tr`Portée ${k + 1}`,
    program: 0,
    instrument: 'Piano',
    notes: [],
  }));
  const time = [];
  const key = [];
  let beat = 0;
  const open = parts.map(() => new Map()); // notes liées en attente : midi → note
  model.measures.forEach((m, i) => {
    const last = time[time.length - 1];
    if (!last || last.num !== m.num || last.den !== m.den) time.push({ beat, num: m.num, den: m.den });
    const lk = key[key.length - 1];
    if (!lk || lk.sf !== m.fifths) key.push({ beat, sf: m.fifths || 0, minor: false });
    m.staves.forEach((evs, k) => {
      if (k >= nStaves) return;
      for (const e of [...evs].sort((a, b) => a.t - b.t)) {
        if (e.rest) continue;
        const b0 = beat + e.t;
        for (const n of e.notes) {
          if (!(n.midi >= 21 && n.midi <= 108)) continue;
          const prev = open[k].get(n.midi);
          if (prev && Math.abs(prev.endBeat - b0) < 1e-3) {
            // suite d'une note liée : on la prolonge
            prev.endBeat = b0 + e.d;
            prev.end = prev.endBeat * spb - Math.min(0.04, e.d * spb * 0.15);
            if (!n.tieStart) open[k].delete(n.midi);
            continue;
          }
          const len = e.d * spb;
          const note = { midi: n.midi, velocity: 80, start: b0 * spb, end: b0 * spb + len - Math.min(0.04, len * 0.15), endBeat: b0 + e.d };
          if (n.finger >= 1 && n.finger <= 5) note.finger = n.finger;
          parts[k].notes.push(note);
          if (n.tieStart) open[k].set(n.midi, note);
          else open[k].delete(n.midi);
        }
      }
    });
    beat += i === 0 && model.pickup ? model.pickup : m.len;
  });
  for (const p of parts) {
    p.notes.sort((a, b) => a.start - b.start || a.midi - b.midi);
    for (const n of p.notes) delete n.endBeat;
  }
  const used = parts.filter((p) => p.notes.length);
  if (!used.length) throw new Error(tr('Aucune note n’a été trouvée sur cette partition.'));
  return {
    parts: used,
    meta: { tempo: [{ beat: 0, sec: 0, spb }], time, key, pickup: model.pickup || 0 },
    bpm,
    measures: model.measures.length,
    noteCount: used.reduce((s, p) => s + p.notes.length, 0),
  };
}
