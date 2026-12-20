// Modèle de partition commun aux deux lectures (PDF numérique et IA), puis conversion en morceau jouable.
//
// Modèle : { title, bpm, staves, pickup, measures: [{ num, den, fifths, len,
//            staves: [[{ t, d, rest, notes: [{ midi, finger?, tieStart? }] }]] }] }
// t et d en noires depuis le début de la mesure.

const STAFF_NAMES = ['Main droite', 'Main gauche'];

/**
 * Notes (en secondes) par portée, carte des tempos, mesures et armures.
 * Les notes liées sont réunies en une seule.
 */
export function modelToSong(model, { bpm: forced } = {}) {
  const bpm = Math.max(20, Math.min(400, forced || model.bpm || 100));
  const spb = 60 / bpm;
  const nStaves = Math.max(1, model.staves || Math.max(...model.measures.map((m) => m.staves.length)));
  const parts = Array.from({ length: nStaves }, (_, k) => ({
    name: nStaves === 2 ? STAFF_NAMES[k] : nStaves === 1 ? 'Piano' : `Portée ${k + 1}`,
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
  if (!used.length) throw new Error('Aucune note n’a été trouvée sur cette partition.');
  return {
    parts: used,
    meta: { tempo: [{ beat: 0, sec: 0, spb }], time, key, pickup: model.pickup || 0 },
    bpm,
    measures: model.measures.length,
    noteCount: used.reduce((s, p) => s + p.notes.length, 0),
  };
}

// --- Lecture par l'IA : texte compact par voix → modèle ---
// Jeton : HAUTEUR[+HAUTEUR…]:DURÉE  ex. « E4:4. », « C3+G3:2 », « R:8 », « F#4_3:8 » (doigté), « E4:2~ » (liée à la suivante),
//         « A#4:g » (petite note, jouée brièvement sur le temps de la note suivante)
// Durées : 1 ronde, 2 blanche, 4 noire, 8 croche, 16, 32 ; « . » pointée ; « t » triolet.
const LETTER = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function pitchToMidi(p) {
  const m = /^([A-Ga-g])(##|bb|#|b|x|♯|♭|n)?(-?\d)$/.exec(p.trim());
  if (!m) return null;
  const acc = { '#': 1, '♯': 1, '##': 2, x: 2, b: -1, '♭': -1, bb: -2, n: 0 }[m[2]] || 0;
  return 12 * (+m[3] + 1) + LETTER[m[1].toUpperCase()] + acc;
}

export function durationOf(code) {
  const m = /^(1|2|4|8|16|32|64)(\.{0,2})(t?)$/.exec(code.trim());
  if (!m) return null;
  let d = 4 / +m[1];
  if (m[2].length === 1) d *= 1.5;
  if (m[2].length === 2) d *= 1.75;
  if (m[3]) d *= 2 / 3;
  return d;
}

const readNotes = (head, tie, tok, errors) => {
  const notes = [];
  for (const n of head.split('+')) {
    const [p, f] = n.split('_');
    const midi = pitchToMidi(p);
    if (midi === null) {
      errors.push(tok);
      continue;
    }
    notes.push({ midi, finger: f && /^[1-5]$/.test(f) ? +f : undefined, tieStart: tie });
  }
  return notes;
};

export function parseVoice(text) {
  const events = [];
  const errors = [];
  let graces = [];
  let t = 0;
  for (const tok of String(text || '').trim().split(/\s+/)) {
    if (!tok || tok === '|') continue;
    const tie = tok.endsWith('~');
    const body = tie ? tok.slice(0, -1) : tok;
    const idx = body.lastIndexOf(':');
    const head = body.slice(0, Math.max(0, idx));
    // petite note : en attente de la note qu'elle précède
    if (idx > 0 && /^g$/i.test(body.slice(idx + 1)) && !/^[Rr]$/.test(head)) {
      const notes = readNotes(head, false, tok, errors);
      if (notes.length) graces.push(notes);
      continue;
    }
    const d = idx > 0 ? durationOf(body.slice(idx + 1)) : null;
    if (!d) {
      errors.push(tok);
      continue;
    }
    if (/^[Rr]$/.test(head)) {
      events.push({ t, d, rest: true, notes: [] });
    } else {
      const notes = readNotes(head, tie, tok, errors);
      if (notes.length) {
        // petites notes jouées brièvement sur le temps, la note principale part juste après
        let start = t;
        let len = d;
        if (graces.length) {
          const dg = Math.min(0.125, d / (2 * graces.length));
          graces.forEach((g, i) => events.push({ t: t + i * dg, d: dg, rest: false, grace: true, notes: g }));
          start += graces.length * dg;
          len -= graces.length * dg;
        }
        events.push({ t: start, d: len, rest: false, notes });
      }
    }
    graces = [];
    t += d;
  }
  return { events, length: t, errors };
}

// Réponse JSON de l'IA → modèle commun
export function aiToModel(json) {
  const errors = [];
  const measures = [];
  let num = json.time_num || 4;
  let den = json.time_den || 4;
  let fifths = json.key_fifths || 0;
  const nStaves = Math.max(1, Math.min(4, json.staves || 2));
  for (const [i, m] of (json.measures || []).entries()) {
    if (m.time_num > 0 && m.time_den > 0) {
      num = m.time_num;
      den = m.time_den;
    }
    if (Number.isInteger(m.key_fifths)) fifths = m.key_fifths;
    const full = (num * 4) / den;
    let len = 0;
    const staves = Array.from({ length: nStaves }, () => []);
    (m.staves || []).slice(0, nStaves).forEach((st, k) => {
      for (const v of st.voices || []) {
        const r = parseVoice(v);
        if (r.errors.length) errors.push(`mesure ${i + 1} : ${r.errors.slice(0, 3).join(' ')}`);
        staves[k].push(...r.events);
        len = Math.max(len, r.length);
      }
    });
    measures.push({ num, den, fifths, len: i === 0 && len > 0 && len < full ? len : Math.max(full, len), staves });
  }
  if (!measures.length) throw new Error('L’IA n’a trouvé aucune mesure sur cette partition.');
  const first = measures[0];
  const pickup = json.pickup_beats > 0 && json.pickup_beats < (first.num * 4) / first.den ? json.pickup_beats : first.len < (first.num * 4) / first.den ? first.len : 0;
  if (pickup) first.len = pickup;
  return { title: json.title || '', bpm: json.tempo > 0 ? json.tempo : null, staves: nStaves, pickup, measures, warnings: errors };
}
