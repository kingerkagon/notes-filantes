// Transformation d'un morceau (notes en secondes) en partition : grande portée (clé de sol + clé de fa),
// mesures, armure, orthographe des notes, altérations, valeurs rythmiques, liaisons, silences, ligatures.
//
// Données « meta » communes à tous les morceaux :
//   { tempo: [{ beat, sec, spb }], time: [{ beat, num, den }], key: [{ beat, sf, minor }], pickup? }
// beat = temps en noires depuis le début ; spb = secondes par noire ; sf = nombre de dièses (>0) ou bémols (<0).
import { tr } from './i18n.js';

const EPS = 1e-6;

// --- Temps musical ---
export function defaultMeta(spb = 0.5) {
  return { tempo: [{ beat: 0, sec: 0, spb }], time: [{ beat: 0, num: 4, den: 4 }], key: [] };
}

export function beatAt(meta, sec) {
  const t = meta.tempo;
  let s = t[0];
  for (const x of t) if (x.sec <= sec + EPS) s = x;
  return s.beat + (sec - s.sec) / s.spb;
}

export function secAt(meta, beat) {
  const t = meta.tempo;
  let s = t[0];
  for (const x of t) if (x.beat <= beat + EPS) s = x;
  return s.sec + (beat - s.beat) * s.spb;
}

// --- Hauteurs ---
// Lettres : 0 = Do (C), 1 = Ré, 2 = Mi, 3 = Fa, 4 = Sol, 5 = La, 6 = Si
const NATURAL = [0, 2, 4, 5, 7, 9, 11];
export const LETTERS = [tr('Do'), tr('Ré'), tr('Mi'), tr('Fa'), tr('Sol'), tr('La'), tr('Si')];
const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6]; // Fa Do Sol Ré La Mi Si
const FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3]; // Si Mi La Ré Sol Do Fa

// Altération de chaque lettre dans l'armure
export function keyAlterations(sf) {
  const alt = [0, 0, 0, 0, 0, 0, 0];
  if (sf > 0) for (let i = 0; i < Math.min(7, sf); i++) alt[SHARP_ORDER[i]] = 1;
  if (sf < 0) for (let i = 0; i < Math.min(7, -sf); i++) alt[FLAT_ORDER[i]] = -1;
  return alt;
}

// Lignes de l'armure (position diatonique) pour chaque clé, dans l'ordre d'écriture
export function keySignatureSteps(sf, clef) {
  const treble = { sharp: [38, 35, 39, 36, 33, 37, 34], flat: [34, 37, 33, 36, 32, 35, 31] };
  const steps = sf > 0 ? treble.sharp.slice(0, sf) : treble.flat.slice(0, -sf);
  return clef === 'treble' ? steps : steps.map((s) => s - 14);
}

// Orthographe d'une note MIDI dans une tonalité : { letter, alter, octave, step }
// step = position diatonique (Do central = 28 ; chaque ligne/interligne = 1)
// direction : +1 si la note suivante monte d'un demi-ton (ré♯ → mi), -1 si elle descend (mi♭ → ré)
export function spell(midi, sf = 0, direction = 0) {
  const pc = ((midi % 12) + 12) % 12;
  const alt = keyAlterations(sf);
  const options = [];
  for (let letter = 0; letter < 7; letter++) {
    let a = pc - NATURAL[letter];
    if (a > 6) a -= 12;
    if (a < -6) a += 12;
    if (Math.abs(a) <= 2) options.push({ letter, alter: a });
  }
  const pick = () => {
    // 1. Note de la gamme : pas d'altération à écrire
    const inKey = options.find((o) => o.alter === alt[o.letter]);
    if (inKey) return inKey;
    // 2. Sensible de la tonalité mineure relative (ex. do♯ en ré mineur)
    const majorTonic = (((sf * 7) % 12) + 12) % 12;
    const leading = (majorTonic + 9 + 11) % 12;
    if (pc === leading) {
      const o = options.find((x) => x.alter === alt[x.letter] + 1);
      if (o) return o;
    }
    // 3. Touche blanche : bécarre
    const nat = options.find((o) => o.alter === 0);
    if (nat) return nat;
    // 4. Touche noire hors gamme : d'après le mouvement mélodique, sinon dièse dans les tons à dièses
    const preferSharp = direction > 0 || (direction === 0 && (sf > 0 || (sf === 0 && [1, 6, 8].includes(pc))));
    return options.find((o) => o.alter === (preferSharp ? 1 : -1)) || options[0];
  };
  const { letter, alter } = pick();
  const octave = Math.round((midi - NATURAL[letter] - alter) / 12) - 1;
  return { letter, alter, octave, step: octave * 7 + letter };
}

export const spelledName = (sp) => `${LETTERS[sp.letter]}${sp.alter > 0 ? '♯'.repeat(sp.alter) : sp.alter < 0 ? '♭'.repeat(-sp.alter) : ''}`;

// --- Valeurs rythmiques (en noires) ---
const VALUES = [
  { beats: 6, type: 'w', dots: 1 },
  { beats: 4, type: 'w', dots: 0 },
  { beats: 3, type: 'h', dots: 1 },
  { beats: 2, type: 'h', dots: 0 },
  { beats: 1.5, type: 'q', dots: 1 },
  { beats: 1, type: 'q', dots: 0 },
  { beats: 0.75, type: '8', dots: 1 },
  { beats: 0.5, type: '8', dots: 0 },
  { beats: 0.375, type: '16', dots: 1 },
  { beats: 0.25, type: '16', dots: 0 },
  { beats: 0.125, type: '32', dots: 0 },
];
const TRIPLETS = [
  { beats: 4 / 3, type: 'h', dots: 0, triplet: true },
  { beats: 2 / 3, type: 'q', dots: 0, triplet: true },
  { beats: 1 / 3, type: '8', dots: 0, triplet: true },
  { beats: 1 / 6, type: '16', dots: 0, triplet: true },
];
const ALL_VALUES = [...VALUES, ...TRIPLETS];

// Décompose une durée en valeurs liées (ex. 1,25 temps = noire + double croche)
export function decompose(len) {
  const exact = ALL_VALUES.find((v) => Math.abs(v.beats - len) < 0.01);
  if (exact) return [exact];
  const out = [];
  let rest = len;
  while (rest > 0.06 && out.length < 6) {
    const v = VALUES.find((x) => x.beats <= rest + 0.01 && (x.dots === 0 || out.length === 0)) || VALUES[VALUES.length - 1];
    out.push(v);
    rest -= v.beats;
  }
  if (!out.length) out.push(VALUES[VALUES.length - 1]);
  return out;
}

// Valeur la plus proche (en rapport, pas en écart absolu)
function nearestValue(len) {
  let best = ALL_VALUES[0];
  let bestErr = Infinity;
  for (const v of ALL_VALUES) {
    const err = Math.abs(Math.log(len / v.beats));
    if (err < bestErr) {
      bestErr = err;
      best = v;
    }
  }
  return best;
}

// --- Mesures ---
const barLength = (ts) => (ts.num * 4) / ts.den;

// Levée : décalage de la première barre de mesure.
// 1. Une main commence seule, l'autre entre peu après sur une note d'au moins une croche : c'est le premier temps.
// 2. Sinon : décalage qui place le plus de notes longues sur les temps forts.
export function detectPickup(events, barLen) {
  if (!events.length) return 0;
  const firstOf = (bass) => {
    const list = events.filter((e) => e.bass === bass).sort((a, b) => a.beat - b.beat);
    return list[0];
  };
  const t = firstOf(false);
  const b = firstOf(true);
  if (t && b) {
    const [early, late] = t.beat <= b.beat ? [t, b] : [b, t];
    const gap = late.beat - early.beat;
    const sustained = events.some((e) => e.beat < late.beat - 0.01 && e.beat + e.len > late.beat + 0.01);
    if (early.beat < 0.01 && gap > 0.01 && gap <= barLen / 2 + 0.01 && late.len >= 0.5 && !sustained) return Math.round(gap * 1000) / 1000;
  }
  const step = barLen % 0.5 === 0 ? 0.25 : 1 / 6;
  const score = (phase) => {
    let s = 0;
    for (const e of events) {
      const pos = (((e.beat - phase) % barLen) + barLen) % barLen;
      if (pos < 0.01 || barLen - pos < 0.01) s += Math.min(e.len, barLen) + (e.bass ? 0.5 : 0);
    }
    return s;
  };
  const base = score(0);
  let best = 0;
  let bestScore = base;
  for (let phase = step; phase < barLen - 0.01; phase += step) {
    const s = score(phase);
    if (s > bestScore) {
      bestScore = s;
      best = phase;
    }
  }
  return bestScore > base * 1.25 ? Math.round(best * 1000) / 1000 : 0;
}

// Liste des mesures : { beat, len, num, den }
export function buildBars(meta, endBeat, pickup = 0) {
  const sigs = meta.time.length ? [...meta.time] : [{ beat: 0, num: 4, den: 4 }];
  if (sigs[0].beat > 0) sigs.unshift({ beat: 0, num: 4, den: 4 });
  const bars = [];
  sigs.forEach((ts, i) => {
    const len = barLength(ts);
    const until = i + 1 < sigs.length ? sigs[i + 1].beat : endBeat;
    let b = ts.beat;
    if (i === 0 && pickup > 0) {
      bars.push({ beat: 0, len: pickup, num: ts.num, den: ts.den, pickup: true });
      b = pickup;
    }
    while (b < until - EPS && bars.length < 5000) {
      bars.push({ beat: b, len: Math.min(len, Math.max(until, b + len) - b), num: ts.num, den: ts.den });
      b += len;
    }
  });
  return bars;
}

function barIndexAt(bars, beat) {
  let lo = 0;
  let hi = bars.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (bars[mid].beat <= beat + EPS) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function keyAt(meta, beat) {
  let sf = 0;
  for (const k of meta.key) if (k.beat <= beat + 0.01) sf = k.sf;
  return sf;
}

// --- Construction de la partition ---
const TREBLE_MIDDLE = 34; // Si4, ligne du milieu de la clé de sol
const BASS_MIDDLE = 22; // Ré3, ligne du milieu de la clé de fa

export function staffOf(n) {
  if (n.clefStaff && (n.hand === 'R' || n.hand === 'L')) return n.clefStaff; // portée indiquée par la partition MusicXML
  if (n.hand === 'R') return 'treble';
  if (n.hand === 'L') return 'bass';
  return n.midi >= 60 ? 'treble' : 'bass';
}

/**
 * @returns {{ bars, staffs: { treble: Item[], bass: Item[] }, keys, meta, pxBeat }}
 * Item accord : { kind: 'chord', beat, value, heads: [{ midi, step, accidental, note, tieEnd? }], stem: 'up'|'down'|null,
 *                 beam?: id, tieNext: bool }
 * Item silence : { kind: 'rest', beat, value, whole: bool }
 */
export function buildScore(song, metaIn) {
  const meta = { ...(metaIn && metaIn.tempo?.length ? metaIn : defaultMeta()) };
  const notes = song.notes.filter((n) => n.hand !== 'M' && !n.hidden);
  if (!meta.key?.length) meta.key = [{ beat: 0, sf: estimateKey(notes), minor: false }];

  // Positions en temps, quantifiées sur une grille fine (1/24 de noire) ou au seizième pour un jeu enregistré
  const raw = notes.map((n) => ({
    note: n,
    staff: staffOf(n),
    s: beatAt(meta, n.start),
    e: beatAt(meta, n.release ?? n.end),
  }));
  const onGrid = raw.filter((r) => Math.abs(r.s * 24 - Math.round(r.s * 24)) < 0.05).length;
  const grid = onGrid >= raw.length * 0.9 ? 24 : 4;
  const q = (b) => Math.round(b * grid) / grid;
  for (const r of raw) r.qs = q(r.s);

  // Fin de note : rattachée au début de la note suivante si l'écart est minime (jeu legato)
  for (const staff of ['treble', 'bass']) {
    const list = raw.filter((r) => r.staff === staff);
    const onsets = [...new Set(list.map((r) => r.qs))].sort((a, b) => a - b);
    for (const r of list) {
      let i = onsets.findIndex((o) => o > r.qs + EPS);
      const next = i >= 0 ? onsets[i] : Infinity;
      let len = r.e - r.qs;
      if (next - r.e >= -0.02 && next - r.e < 0.2 && next - r.qs <= Math.max(len * 1.6, len + 0.25)) len = next - r.qs;
      len = Math.max(1 / grid, len);
      // Durée arrondie à une valeur de note quand elle tombe juste à côté
      const v = nearestValue(len);
      r.len = Math.abs(Math.log(len / v.beats)) < 0.12 ? v.beats : Math.max(1 / grid, q(len));
    }
  }

  const endBeat = Math.max(1, ...raw.map((r) => r.qs + r.len));
  const ts0 = meta.time[0] || { num: 4, den: 4 };
  const pickup = meta.pickup ?? detectPickup(
    raw.map((r) => ({ beat: r.qs, len: r.len, bass: r.staff === 'bass' })),
    barLength(ts0),
  );
  const bars = buildBars(meta, endBeat, pickup);

  // Découpage aux barres de mesure (avec liaisons) puis en valeurs écrivables
  const segs = [];
  for (const r of raw) {
    let b = r.qs;
    const end = r.qs + r.len;
    let first = true;
    while (b < end - 0.03) {
      const bi = barIndexAt(bars, b);
      const bar = bars[bi];
      const barEnd = bi + 1 < bars.length ? bars[bi + 1].beat : bar.beat + bar.len;
      const pieceEnd = Math.min(end, barEnd > b + EPS ? barEnd : end);
      for (const v of decompose(pieceEnd - b)) {
        segs.push({ ...r, beat: b, value: v, first, bar: bi });
        first = false;
        b += v.beats;
      }
      b = pieceEnd;
    }
    // Liaisons entre morceaux consécutifs d'une même note
    for (let i = segs.length - 1; i > 0 && segs[i].note === r.note && segs[i - 1].note === r.note; i--) segs[i - 1].tieNext = true;
  }

  const staffs = { treble: [], bass: [] };
  for (const staff of ['treble', 'bass']) {
    const mine = segs.filter((s) => s.staff === staff);
    // Accords : même début, même valeur
    const groups = new Map();
    for (const s of mine) {
      const key = `${s.beat.toFixed(4)}|${s.value.beats.toFixed(4)}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(s);
    }
    const chords = [...groups.values()].map((g) => {
      g.sort((a, b) => a.note.midi - b.note.midi);
      return { kind: 'chord', beat: g[0].beat, value: g[0].value, bar: g[0].bar, segs: g, tieNext: g.some((x) => x.tieNext) };
    });
    chords.sort((a, b) => a.beat - b.beat || b.segs[b.segs.length - 1].note.midi - a.segs[a.segs.length - 1].note.midi);
    staffs[staff] = chords;
  }

  // Orthographe et altérations accidentelles (valables jusqu'à la fin de la mesure)
  for (const staff of ['treble', 'bass']) {
    const list = staffs[staff];
    // Mouvement chromatique : la note suivante proche (±2 demi-tons) dans la même portée
    const directionOf = (ci, midi) => {
      for (let j = ci + 1; j < list.length && list[j].beat - list[ci].beat < 4; j++) {
        if (list[j].beat <= list[ci].beat + EPS) continue;
        const near = list[j].segs.map((x) => x.note.midi - midi).filter((d) => Math.abs(d) <= 2 && d !== 0);
        if (list[j].segs.some((x) => x.note.midi === midi)) return 0;
        if (near.length) return near.includes(1) ? 1 : near.includes(-1) ? -1 : 0;
      }
      return 0;
    };
    let state = new Map();
    let curBar = -1;
    let curKey = null;
    for (const [ci, c] of list.entries()) {
      const sf = keyAt(meta, c.beat);
      if (c.bar !== curBar || sf !== curKey) {
        state = new Map();
        curBar = c.bar;
        curKey = sf;
      }
      const alt = keyAlterations(sf);
      c.heads = c.segs.map((s) => {
        // Orthographe de la partition d'origine (MusicXML) si elle est connue
        const given = s.note.spell;
        const sp = given ? { ...given, step: given.octave * 7 + given.letter } : spell(s.note.midi, sf, directionOf(ci, s.note.midi));
        const current = state.has(sp.step) ? state.get(sp.step) : alt[sp.letter];
        const continued = !s.first; // suite liée : pas de nouvelle altération
        let accidental = null;
        if (!continued && current !== sp.alter) accidental = sp.alter;
        state.set(sp.step, sp.alter);
        return { midi: s.note.midi, step: sp.step, accidental, note: s.note, spelling: sp, tied: !s.first, tieNext: !!s.tieNext };
      });
      delete c.segs;
    }
  }

  // Hampes : voix haute vers le haut, voix basse vers le bas quand plusieurs valeurs démarrent ensemble
  for (const staff of ['treble', 'bass']) {
    const middle = staff === 'treble' ? TREBLE_MIDDLE : BASS_MIDDLE;
    const byBeat = new Map();
    for (const c of staffs[staff]) {
      const k = c.beat.toFixed(4);
      if (!byBeat.has(k)) byBeat.set(k, []);
      byBeat.get(k).push(c);
    }
    for (const list of byBeat.values()) {
      if (list.length > 1) {
        list.sort((a, b) => Math.max(...b.heads.map((h) => h.step)) - Math.max(...a.heads.map((h) => h.step)));
        list.forEach((c, i) => (c.voice = i === 0 ? 'up' : 'down'));
      }
    }
    for (const c of staffs[staff]) {
      if (c.value.type === 'w') c.stem = null;
      else if (c.voice) c.stem = c.voice;
      else {
        const hi = Math.max(...c.heads.map((h) => h.step));
        const lo = Math.min(...c.heads.map((h) => h.step));
        c.stem = hi - middle > middle - lo ? 'down' : 'up';
      }
    }
  }

  // Silences : là où rien ne sonne dans la portée
  for (const staff of ['treble', 'bass']) {
    const chords = staffs[staff];
    const rests = [];
    bars.forEach((bar, bi) => {
      const start = bar.beat;
      const end = bi + 1 < bars.length ? bars[bi + 1].beat : bar.beat + bar.len;
      const inside = chords
        .filter((c) => c.beat < end - EPS && c.beat + c.value.beats > start + EPS)
        .map((c) => [Math.max(start, c.beat), Math.min(end, c.beat + c.value.beats)])
        .sort((a, b) => a[0] - b[0]);
      if (!inside.length) {
        if (!bar.pickup) rests.push({ kind: 'rest', beat: start, value: { beats: end - start, type: 'w', dots: 0 }, whole: true, bar: bi, barEnd: end });
        return;
      }
      let p = start;
      const gaps = [];
      for (const [a, b] of inside) {
        if (a > p + 0.05) gaps.push([p, a]);
        p = Math.max(p, b);
      }
      if (end > p + 0.05) gaps.push([p, end]);
      for (const [a, b] of gaps) {
        let pos = a;
        let guard = 0;
        while (b - pos > 0.05 && guard++ < 12) {
          const rel = pos - start;
          const v = [4, 2, 1, 0.5, 0.25, 0.125].find((x) => x <= b - pos + 0.01 && Math.abs(rel / x - Math.round(rel / x)) < 0.02) ??
            [1 / 3, 1 / 6].find((x) => x <= b - pos + 0.01) ?? 0.125;
          const value = ALL_VALUES.find((x) => Math.abs(x.beats - v) < 0.001 && !x.dots) || { beats: v, type: '32', dots: 0 };
          rests.push({ kind: 'rest', beat: pos, value, bar: bi });
          pos += v;
        }
      }
    });
    staffs[staff] = [...chords, ...rests].sort((a, b) => a.beat - b.beat);
  }

  // Ligatures : croches et plus courtes d'un même temps (ou d'un même groupe de 3 croches en 6/8, 9/8, 12/8)
  let beamId = 0;
  for (const staff of ['treble', 'bass']) {
    let group = [];
    let groupKey = null;
    const flush = () => {
      if (group.length >= 2) {
        const id = ++beamId;
        const forced = group.find((c) => c.voice)?.voice;
        let stem = forced;
        if (!stem) {
          const middle = staff === 'treble' ? TREBLE_MIDDLE : BASS_MIDDLE;
          let sum = 0;
          for (const c of group) for (const h of c.heads) sum += h.step - middle;
          stem = sum > 0 ? 'down' : 'up';
        }
        for (const c of group) {
          c.beam = id;
          c.stem = stem;
        }
        if (group.every((c) => c.value.triplet)) group[0].tupletStart = group.length;
      }
      group = [];
      groupKey = null;
    };
    for (const c of staffs[staff]) {
      const beamable = c.kind === 'chord' && ['8', '16', '32'].includes(c.value.type);
      if (!beamable) {
        if (c.kind === 'rest' || !c.voice || c.voice === group[0]?.voice) flush();
        continue;
      }
      const bar = bars[c.bar];
      const unit = bar.den === 8 && bar.num % 3 === 0 ? 1.5 : 1;
      const rel = c.beat - bar.beat + (bar.pickup ? barLength(bar) - bar.len : 0);
      const key = `${c.bar}|${Math.floor(rel / unit + EPS)}|${!!c.value.triplet}|${c.voice || ''}`;
      const compatible = groupKey !== null && key.split('|').slice(0, 3).join('|') === groupKey.split('|').slice(0, 3).join('|') &&
        (!c.voice || !group[0].voice || c.voice === group[0].voice);
      if (!compatible) flush();
      if (!group.length) groupKey = key;
      // Deux accords au même instant ne vont pas dans la même ligature
      if (group.length && Math.abs(group[group.length - 1].beat - c.beat) < EPS) continue;
      group.push(c);
    }
    flush();
  }

  // Triolets isolés (non ligaturés) : chiffre 3 sur chaque groupe de 3
  const keys = [{ beat: 0, sf: keyAt(meta, 0) }, ...meta.key.filter((k) => k.beat > 0.01)];
  const pxBeat = spacingFor(raw);
  return { bars, staffs, keys, meta, pickup, pxBeat };
}

// Densité d'affichage : place suffisante pour les valeurs courtes les plus fréquentes
function spacingFor(raw) {
  const iois = [];
  const onsets = [...new Set(raw.map((r) => Math.round(r.qs * 1000) / 1000))].sort((a, b) => a - b);
  for (let i = 1; i < onsets.length; i++) iois.push(onsets[i] - onsets[i - 1]);
  iois.sort((a, b) => a - b);
  const p20 = iois.length ? iois[Math.floor(iois.length * 0.2)] : 1;
  return Math.max(0.125, p20); // durée minimale typique, en noires
}

// Armure la plus probable quand le fichier n'en indique pas : celle qui laisse le moins de notes hors gamme
export function estimateKey(notes) {
  const weight = new Array(12).fill(0);
  for (const n of notes) weight[n.midi % 12] += Math.min(2, n.end - n.start) + 0.1;
  let best = 0;
  let bestOut = Infinity;
  for (const sf of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6]) {
    const alt = keyAlterations(sf);
    const scale = new Set(NATURAL.map((p, i) => (p + alt[i] + 12) % 12));
    let out = 0;
    for (let pc = 0; pc < 12; pc++) if (!scale.has(pc)) out += weight[pc];
    if (out < bestOut - 1e-6) {
      bestOut = out;
      best = sf;
    }
  }
  return best;
}
