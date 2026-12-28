// Grilles d'accords de chansons, collées depuis un site ou un carnet :
//  - accords au-dessus des paroles (le format le plus courant sur les sites de tablatures) ;
//  - accords entre crochets dans les paroles (ChordPro) : « [C]Au clair de la [G]lune » ;
//  - grilles en mesures : « | C | G | Am F | % | ».
// Les accords s'écrivent en lettres (C, Am, G7, F#m, Bb, D/F#…) ou en solfège (Do, Lam, Sol7, Fa♯m…).
// Le texte ne donne pas les durées : chaque accord dure une mesure (réglable), sauf dans les grilles
// où chaque case est une mesure partagée entre ses accords.
import { tr } from './i18n.js';

const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const FR_ROOTS = [['Sol', 7], ['Do', 0], ['Ré', 2], ['Re', 2], ['Mi', 4], ['Fa', 5], ['La', 9], ['Si', 11]];
const pc = (m) => ((m % 12) + 12) % 12;

// Qualités reconnues : [écriture, intervalles, étiquette affichée] (les plus longues d'abord)
const QUALITIES = [
  ['m7b5', [0, 3, 6, 10], 'm7♭5'], ['ø', [0, 3, 6, 10], 'm7♭5'], ['7sus4', [0, 5, 7, 10], '7sus4'],
  ['maj7', [0, 4, 7, 11], 'maj7'], ['M7', [0, 4, 7, 11], 'maj7'], ['7M', [0, 4, 7, 11], 'maj7'], ['Δ', [0, 4, 7, 11], 'maj7'],
  ['madd9', [0, 2, 3, 7], 'm(add9)'], ['add9', [0, 2, 4, 7], 'add9'], ['add2', [0, 2, 4, 7], 'add9'],
  ['dim7', [0, 3, 6, 9], '°7'], ['°7', [0, 3, 6, 9], '°7'], ['dim', [0, 3, 6], '°'], ['°', [0, 3, 6], '°'],
  ['aug', [0, 4, 8], '+'], ['+', [0, 4, 8], '+'],
  ['sus2', [0, 2, 7], 'sus2'], ['sus4', [0, 5, 7], 'sus4'], ['sus', [0, 5, 7], 'sus4'],
  ['m9', [0, 3, 7, 10, 14], 'm9'], ['m7', [0, 3, 7, 10], 'm7'], ['m6', [0, 3, 7, 9], 'm6'], ['min', [0, 3, 7], 'm'], ['m', [0, 3, 7], 'm'], ['-', [0, 3, 7], 'm'],
  ['13', [0, 4, 7, 10], '13'], ['11', [0, 4, 7, 10], '11'], ['9', [0, 4, 7, 10, 14], '9'],
  ['7', [0, 4, 7, 10], '7'], ['6', [0, 4, 7, 9], '6'], ['5', [0, 7], '5'], ['maj', [0, 4, 7], ''], ['M', [0, 4, 7], ''], ['', [0, 4, 7], ''],
];
const QUALITY_MAP = new Map(QUALITIES.map(([k, iv, label]) => [k, { iv, label }]));

// Fondamentales possibles en début de texte : solfège (Do, Fa♯…) puis lettre (C, F#…)
function parseRoots(s) {
  const out = [];
  for (const [name, p] of FR_ROOTS) {
    if (s.startsWith(name)) {
      const acc = s[name.length];
      const a = acc === '#' || acc === '♯' ? 1 : acc === 'b' || acc === '♭' ? -1 : 0;
      out.push({ pc: pc(p + a), len: name.length + (a ? 1 : 0) });
      break;
    }
  }
  const m = /^([A-G])([#b♯♭]?)/.exec(s);
  if (m) {
    const acc = m[2] === '#' || m[2] === '♯' ? 1 : m[2] === 'b' || m[2] === '♭' ? -1 : 0;
    out.push({ pc: pc(LETTER_PC[m[1]] + acc), len: m[0].length });
  }
  return out;
}

// Accord écrit → { root, iv, bass, quality } ou null
export function parseChord(token) {
  const t = token.trim().replace(/^\(|\)$/g, '');
  if (!t || t.length > 12) return null;
  for (const root of parseRoots(t)) {
    let rest = t.slice(root.len);
    let bass = null;
    const slash = rest.indexOf('/');
    if (slash >= 0) {
      const tail = rest.slice(slash + 1);
      const b = parseRoots(tail).find((r) => r.len === tail.length);
      if (!b) continue;
      bass = b.pc;
      rest = rest.slice(0, slash);
    }
    const q = QUALITY_MAP.get(rest.replace(/[()]/g, ''));
    if (q) return { root: root.pc, iv: q.iv, bass, quality: q.label };
  }
  return null;
}

const SHARP_LETTERS = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const FR_NAMES = [tr('Do'), tr('Do♯'), tr('Ré'), tr('Mi♭'), tr('Mi'), tr('Fa'), tr('Fa♯'), tr('Sol'), tr('La♭'), tr('La'), tr('Si♭'), tr('Si')];

// Nom affiché d'un accord, transposé de `shift` demi-tons
export function chordLabel(c, letters = false, shift = 0) {
  const names = letters ? SHARP_LETTERS : FR_NAMES;
  const root = names[pc(c.root + shift)];
  const bass = c.bass === null ? '' : `/${names[pc(c.bass + shift)]}`;
  return `${root}${c.quality}${bass}`;
}

// Notes de l'accord (classes de hauteur), basse comprise
export const chordPcs = (c, shift = 0) => [...new Set([...c.iv.map((i) => pc(c.root + shift + i)), ...(c.bass === null ? [] : [pc(c.bass + shift)])])];

const IGNORED = /^(\|+|:?\|\|?:?|%|\/|\.|-+|x\d+|\(x\d+\)|\d+x|N\.?C\.?)$/i;
const SECTION = /^\s*[[(]?\s*(couplet|refrain|intro|outro|pont|bridge|verse|chorus|pr[eé][- ]?(?:refrain|chorus)|solo|interlude|coda|fin|instrumental|break)\b[^\]):]*[\])]?\s*:?\s*$/i;

// Ligne faite uniquement d'accords (et de barres de mesure) : renvoie les accords avec leur colonne
function chordLine(line) {
  const tokens = [];
  const re = /\S+/g;
  let m;
  let chords = 0;
  while ((m = re.exec(line))) {
    const tok = m[0];
    const c = parseChord(tok);
    if (c) {
      chords++;
      tokens.push({ col: m.index, chord: c, text: tok });
    } else if (IGNORED.test(tok)) tokens.push({ col: m.index, mark: tok });
    else return null;
  }
  return chords ? tokens : null;
}

/**
 * Analyse le texte d'une grille.
 * Renvoie { title, lines: [{ kind: 'lyric'|'chords'|'grid'|'label'|'blank', text?, segments?: [{ chord?, text, ev? }] }],
 *           events: [{ chord, bars }] } — `bars` : durée en mesures (null = durée par défaut).
 */
export function parseSheet(text) {
  const raw = String(text || '').replace(/\r/g, '').replace(/\t/g, '    ').split('\n');
  const lines = [];
  const events = [];
  let title = '';
  const addEvent = (chord, bars = null) => events.push({ chord, bars }) - 1;
  const pushBlank = () => {
    if (lines.length && lines[lines.length - 1].kind !== 'blank') lines.push({ kind: 'blank' });
  };

  for (let i = 0; i < raw.length; i++) {
    const line = raw[i].replace(/\s+$/, '');
    if (!line.trim()) {
      pushBlank();
      continue;
    }
    // Directives ChordPro : {title: …}, {c: Refrain}, {soc} / {eoc}
    const dir = /^\s*\{\s*([a-z_]+)\s*(?::\s*(.*?))?\s*\}\s*$/i.exec(line);
    if (dir) {
      const key = dir[1].toLowerCase();
      if ((key === 'title' || key === 't') && dir[2]) title = dir[2];
      else if (['c', 'comment', 'ci', 'section'].includes(key) && dir[2]) lines.push({ kind: 'label', text: dir[2] });
      else if (key === 'soc' || key === 'start_of_chorus') lines.push({ kind: 'label', text: tr('Refrain') });
      continue;
    }
    if (SECTION.test(line) && !chordLine(line)) {
      lines.push({ kind: 'label', text: line.trim().replace(/^[[(]\s*|\s*[\])]?\s*:?\s*$/g, '') });
      continue;
    }

    // Grille en mesures : | C | G | Am F |
    const asChords = chordLine(line);
    if (asChords && line.includes('|')) {
      const segments = [];
      let lastCell = null;
      for (const cell of line.split('|')) {
        const toks = cell.trim().split(/\s+/).filter((t) => t && !IGNORED.test(t) || t === '%');
        if (!toks.length) continue;
        let chords = toks.map(parseChord).filter(Boolean);
        if (toks.length === 1 && toks[0] === '%' && lastCell) chords = lastCell;
        if (!chords.length) continue;
        lastCell = chords;
        chords.forEach((c) => segments.push({ chord: c, text: '', ev: addEvent(c, 1 / chords.length) }));
        segments.push({ bar: true, text: '' });
      }
      if (segments.length) lines.push({ kind: 'grid', segments });
      continue;
    }

    // Accords au-dessus des paroles
    if (asChords) {
      const next = raw[i + 1]?.replace(/\s+$/, '') ?? '';
      const lyricBelow = next.trim() && !chordLine(next) && !SECTION.test(next) && !/^\s*\{/.test(next) && !/\[[^\]]+\]/.test(next);
      const chords = asChords.filter((t) => t.chord);
      if (lyricBelow) {
        i++;
        const lyric = next;
        const segments = [];
        if (chords[0].col > 0) segments.push({ text: lyric.slice(0, chords[0].col) });
        chords.forEach((t, k) => {
          const end = k + 1 < chords.length ? chords[k + 1].col : Infinity;
          segments.push({ chord: t.chord, text: lyric.slice(t.col, end), ev: addEvent(t.chord) });
        });
        lines.push({ kind: 'lyric', segments });
      } else {
        lines.push({ kind: 'chords', segments: chords.map((t) => ({ chord: t.chord, text: '', ev: addEvent(t.chord) })) });
      }
      continue;
    }

    // ChordPro : accords entre crochets dans les paroles
    if (/\[[^\]]+\]/.test(line)) {
      const parts = line.split(/(\[[^\]]*\])/);
      const segments = [];
      let pending = null;
      let ok = false;
      for (const part of parts) {
        const m = /^\[([^\]]*)\]$/.exec(part);
        const c = m ? parseChord(m[1]) : null;
        if (m && c) {
          if (pending) segments.push({ chord: pending, text: '', ev: addEvent(pending) });
          pending = c;
          ok = true;
        } else if (part) {
          const text = m ? part : part;
          if (pending) {
            segments.push({ chord: pending, text, ev: addEvent(pending) });
            pending = null;
          } else segments.push({ text });
        }
      }
      if (pending) segments.push({ chord: pending, text: '', ev: addEvent(pending) });
      if (ok) {
        lines.push({ kind: 'lyric', segments });
        continue;
      }
    }

    // Paroles sans accord
    lines.push({ kind: 'lyric', segments: [{ text: line }] });
  }
  while (lines.length && lines[lines.length - 1].kind === 'blank') lines.pop();
  if (!title) {
    const first = lines.find((l) => l.kind === 'lyric' && l.segments.every((s) => !s.chord));
    if (first && lines.indexOf(first) === 0) title = first.segments[0].text.trim().slice(0, 60);
  }
  return { title, lines, events };
}

export const SHEET_STYLES = {
  block: tr('Accords plaqués'),
  arp: tr('Arpèges'),
  pop: tr('Rythme pop'),
  bass: tr('Basse seule (main gauche)'),
};

// Voix de la main droite : renversement le plus proche de l'accord précédent, autour du do central
function rightVoicing(c, shift, prev) {
  const tones = [...new Set(c.iv.slice(0, 4).map((i) => pc(c.root + shift + i)))];
  if (c.iv.length > 4 || tones.length > 4) tones.splice(2, 1); // neuvième : on retire la quinte
  const candidates = [];
  for (let inv = 0; inv < tones.length; inv++) {
    const notes = [];
    let last = 53;
    for (let k = 0; k < tones.length; k++) {
      let m = tones[(inv + k) % tones.length];
      while (m <= last) m += 12;
      notes.push(m);
      last = m;
    }
    for (const o of [-12, 0, 12]) {
      const ns = notes.map((m) => m + o);
      if (ns[0] >= 55 && ns[ns.length - 1] <= 79) candidates.push(ns);
    }
  }
  const center = (ns) => ns.reduce((s, m) => s + m, 0) / ns.length;
  const cost = (ns) => (prev ? Math.abs(center(ns) - center(prev)) + Math.abs(ns[0] - prev[0]) * 0.5 : Math.abs(center(ns) - 66));
  candidates.sort((a, b) => cost(a) - cost(b));
  return candidates[0];
}

// Basse : fondamentale (ou note de basse de l'accord « / ») entre Mi1 et Ré♯2 (E2 à D#3)
const bassNote = (c, shift) => 40 + pc((c.bass ?? c.root) + shift - 4);

/**
 * Construit le morceau à jouer : parties main droite / main gauche, informations de partition et grille
 * opts : { bpm, num (temps par mesure), chordBars (durée par défaut d'un accord, en mesures), style, transpose, letters }
 */
export function buildSheetSong(sheet, opts = {}) {
  const { bpm = 90, num = 4, chordBars = 1, style = 'block', transpose = 0, letters = false } = opts;
  if (!sheet.events.length) throw new Error(tr('Aucun accord reconnu dans ce texte.'));
  const spb = 60 / bpm;
  const right = [];
  const left = [];
  const grid = [];
  const note = (list, midi, b0, beats, velocity) => {
    const start = b0 * spb;
    const len = beats * spb;
    list.push({ midi, velocity, start, end: start + len - Math.min(0.06, len * 0.2), pcMatch: true });
  };
  let beat = 0;
  let prev = null;
  sheet.events.forEach((ev, idx) => {
    const c = ev.chord;
    const beats = Math.max(0.5, (ev.bars ?? chordBars) * num);
    const rh = rightVoicing(c, transpose, prev);
    prev = rh;
    const bass = bassNote(c, transpose);
    grid.push({ start: beat * spb, end: (beat + beats) * spb, symbol: chordLabel(c, letters, transpose), name: chordLabel(c, letters, transpose), ev: idx, pcs: chordPcs(c, transpose), chord: c, shift: transpose });
    // Le motif se répète à chaque mesure entamée
    for (let b = 0; b < beats - 1e-6; b += num) {
      const len = Math.min(num, beats - b);
      const t = beat + b;
      if (style === 'bass') {
        note(left, bass, t, len, 74);
      } else if (style === 'block') {
        note(left, bass, t, len, 72);
        for (const m of rh) note(right, m, t, len, 62);
      } else if (style === 'arp') {
        note(left, bass, t, len, 72);
        const seq = [...rh, ...rh.slice(1, -1).reverse()];
        const steps = Math.round(len * 2);
        for (let k = 0; k < steps; k++) note(right, seq[k % seq.length], t + k * 0.5, 0.5, k ? 58 : 64);
      } else {
        // Pop : basse sur les temps forts (1 et 3), accord sur chaque temps
        const half = num % 2 === 0 ? num / 2 : num;
        for (let k = 0; k < len - 1e-6; k += half) note(left, bass, t + k, Math.min(half, len - k), 74);
        for (let k = 0; k < len - 1e-6; k += 1) for (const m of rh) note(right, m, t + k, Math.min(0.9, len - k), k % 2 ? 56 : 64);
      }
    }
    beat += beats;
  });
  return {
    parts: [
      { name: tr('Main droite (accords)'), program: 0, instrument: 'Piano', notes: right },
      { name: tr('Main gauche (basse)'), program: 0, instrument: 'Piano', notes: left },
    ],
    meta: { tempo: [{ beat: 0, sec: 0, spb }], time: [{ beat: 0, num, den: 4 }], key: [{ beat: 0, sf: 0, minor: false }], pickup: 0 },
    chords: grid,
  };
}
