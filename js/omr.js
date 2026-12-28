// Lecture d'une partition PDF « numérique » (exportée par Sibelius, Finale, MuseScore, Dorico…) :
// les symboles musicaux y sont des caractères d'une police musicale et les portées des traits.
// On retrouve les portées, les mesures, puis chaque note (hauteur, durée, doigté) par la géométrie.
// Résultat : un modèle de partition (voir score-model.js).

import { readPdf } from './pdf-read.js';
import { tr } from './i18n.js';

// --- Reconnaissance des symboles ---
// Polices compatibles « Sonata » (Opus de Sibelius, Maestro / Petrucci / Jazz de Finale, Helsinki…)
const SONATA = {
  '&': ['clef', 'G'], '?': ['clef', 'F'], B: ['clef', 'C'], V: ['clef', 'G8'],
  'œ': ['head', 1], 'Ï': ['head', 1], 'ú': ['head', 2], 'Ó': ['rest', 2], w: ['head', 4], W: ['head', 8],
  '#': ['acc', 1], b: ['acc', -1], n: ['acc', 0], 'Ü': ['acc', 2], 'º': ['acc', -2],
  'Œ': ['rest', 1], '∑': ['rest', 'bar'], 'î': ['rest', 4], '·': ['rest', 'bar'], '‰': ['rest', 0.5], '≈': ['rest', 0.25], '®': ['rest', 0.125],
  j: ['flag', 1], J: ['flag', 1], r: ['flag', 2], R: ['flag', 2], 'Â': ['flag', 3], 'Ê': ['flag', 3],
  '.': ['dot'], k: ['dot'], c: ['common'], C: ['cut'], '%': ['segno'], 'Þ': ['coda'],
  q: ['note', 1], Q: ['note', 1], h: ['note', 2], H: ['note', 2], e: ['note', 0.5], E: ['note', 0.5], x: ['note', 0.25], X: ['note', 0.25],
};
// Police « Special » d'Opus (têtes de notes de Sibelius)
const OPUS_SPECIAL = { f: ['head', 1], F: ['head', 2], w: ['head', 4], W: ['head', 8], '™': ['dot'], '{': ['brace'] };
// Polices SMuFL (Bravura, Leland de MuseScore, Petaluma, Finale Maestro récent…) : zone Unicode privée
const SMUFL = {
  0xe050: ['clef', 'G'], 0xe052: ['clef', 'G8'], 0xe062: ['clef', 'F'], 0xe05c: ['clef', 'C'],
  0xe07a: ['clef', 'G'], 0xe07c: ['clef', 'F'], 0xe07b: ['clef', 'C'],
  0xe0a4: ['head', 1], 0xe0a3: ['head', 2], 0xe0a2: ['head', 4], 0xe0a0: ['head', 8],
  0xe260: ['acc', -1], 0xe261: ['acc', 0], 0xe262: ['acc', 1], 0xe263: ['acc', 2], 0xe264: ['acc', -2],
  0xe1e7: ['dot'],
  0xe4e3: ['rest', 4], 0xe4e4: ['rest', 2], 0xe4e5: ['rest', 1], 0xe4e6: ['rest', 0.5], 0xe4e7: ['rest', 0.25], 0xe4e8: ['rest', 0.125],
  0xe240: ['flag', 1], 0xe241: ['flag', 1], 0xe242: ['flag', 2], 0xe243: ['flag', 2], 0xe244: ['flag', 3], 0xe245: ['flag', 3],
  0xe08a: ['common'], 0xe08b: ['cut'], 0xe000: ['brace'], 0xe047: ['segno'], 0xe048: ['coda'], 0xe043: ['rdots'], 0xe044: ['dot'],
  0xe560: ['grace', 0.5], 0xe561: ['grace', 0.5], 0xe562: ['grace', 0.5], 0xe563: ['grace', 0.5],
  0xe1d2: ['note', 4], 0xe1d3: ['note', 2], 0xe1d4: ['note', 2], 0xe1d5: ['note', 1], 0xe1d6: ['note', 1], 0xe1d7: ['note', 0.5], 0xe1d8: ['note', 0.5],
};
for (let d = 0; d <= 9; d++) {
  SMUFL[0xe080 + d] = ['digit', d];
  SMUFL[0xe880 + d] = ['tuplet', d]; // chiffres de triolets
}

const isMusicFont = (f) => /opus|maestro|petrucci|sonata|jazz|helsinki|engraver|reprise|inkpen|tamburo|bravura|leland|petaluma|sebastian|gootville|emmentaler|feta|novemberr?|broadway|golden ?age|finale ?(ash|broadway|jazz|maestro|engraver|legacy)|musescore|mscore|musical ?symbols|smufl|norfolk/i.test(f);
const isMusicText = (f) => /text/i.test(f);

function classify(g) {
  const cp = g.ch.codePointAt(0);
  if (cp >= 0xe000 && cp <= 0xf8ff) return SMUFL[cp] || null;
  if (!isMusicFont(g.font)) {
    if (/^[0-9]$/.test(g.ch)) return ['text-digit', +g.ch];
    return /\S/.test(g.ch) ? ['text', g.ch] : null;
  }
  if (isMusicText(g.font)) {
    if (/^[pmfszr]$/.test(g.ch)) return ['dyn', g.ch];
    if (/^[0-9]$/.test(g.ch)) return ['text-digit', +g.ch];
    if (/^[qhe]$/.test(g.ch)) return ['tempo-note', { q: 1, h: 2, e: 0.5 }[g.ch]];
    return ['text', g.ch];
  }
  if (/special/i.test(g.font) && OPUS_SPECIAL[g.ch]) return OPUS_SPECIAL[g.ch];
  if (/^[0-9]$/.test(g.ch)) return ['digit', +g.ch];
  return SONATA[g.ch] || null;
}

const median = (arr) => {
  const s = [...arr].sort((a, b) => a - b);
  return s.length ? s[s.length >> 1] : 0;
};

// --- Portées : 5 traits horizontaux régulièrement espacés ---
function findStaves(page) {
  const hs = [];
  for (const l of page.lines) {
    if (Math.abs(l.y1 - l.y2) < 0.3 && Math.abs(l.x2 - l.x1) > 40) hs.push({ y: (l.y1 + l.y2) / 2, x0: Math.min(l.x1, l.x2), x1: Math.max(l.x1, l.x2) });
  }
  for (const f of page.fills) if (f.rect && f.h < 1.6 && f.w > 40) hs.push({ y: f.y + f.h / 2, x0: f.x, x1: f.x + f.w });
  // traits d'une même ligne coupés en morceaux : on les réunit
  hs.sort((a, b) => a.y - b.y || a.x0 - b.x0);
  const rows = [];
  for (const h of hs) {
    const r = rows.find((r) => Math.abs(r.y - h.y) < 0.4 && h.x0 <= r.x1 + 4 && h.x1 >= r.x0 - 4);
    if (r) {
      r.x0 = Math.min(r.x0, h.x0);
      r.x1 = Math.max(r.x1, h.x1);
    } else rows.push({ ...h });
  }
  rows.sort((a, b) => a.y - b.y);
  const staves = [];
  const used = new Set();
  for (let i = 0; i < rows.length; i++) {
    if (used.has(i)) continue;
    const a = rows[i];
    // les quatre lignes suivantes de même étendue, à intervalles égaux
    const same = rows.map((r, k) => [r, k]).filter(([r, k]) => k > i && !used.has(k) && Math.abs(r.x0 - a.x0) < 6 && Math.abs(r.x1 - a.x1) < 6);
    if (same.length < 4) continue;
    const gap = same[0][0].y - a.y;
    if (gap < 2 || gap > 20) continue;
    const pick = [[a, i]];
    for (const [r, k] of same) {
      const want = a.y + gap * pick.length;
      if (Math.abs(r.y - want) < gap * 0.12) pick.push([r, k]);
      if (pick.length === 5) break;
    }
    if (pick.length < 5) continue;
    pick.forEach(([, k]) => used.add(k));
    const top = a.y;
    const s = (pick[4][0].y - top) / 4;
    staves.push({ top, bottom: top + 4 * s, s, x0: a.x0, x1: a.x1 });
  }
  return staves;
}

// Portées réunies en systèmes : un trait vertical les relie à gauche (ou une accolade)
function groupSystems(staves, verticals, glyphs) {
  staves.sort((a, b) => a.top - b.top);
  const systems = [];
  let cur = null;
  for (const st of staves) {
    const prev = cur && cur[cur.length - 1];
    const linked =
      prev &&
      Math.abs(prev.x0 - st.x0) < 4 &&
      (verticals.some((v) => Math.abs(v.x - st.x0) < 3 && v.y0 <= prev.bottom + 1 && v.y1 >= st.top - 1) ||
        glyphs.some((g) => g.kind === 'brace' && g.x < st.x0 && g.y >= st.bottom - 2 && g.y - g.size * 1.2 <= prev.top));
    if (linked) cur.push(st);
    else {
      cur = [st];
      systems.push(cur);
    }
  }
  return systems;
}

// pas de la note de la clé, et sa ligne comptée depuis le bas (0 = 1re ligne)
const CLEF_REF = { G: { step: 4 * 7 + 4, line: 1 }, G8: { step: 3 * 7 + 4, line: 1 }, F: { step: 3 * 7 + 3, line: 3 }, C: { step: 4 * 7 + 0, line: 2 } };
// « pas » diatoniques : do4 = 28 ; lettre = pas % 7 (0 = do)
const STEP_PC = [0, 2, 4, 5, 7, 9, 11];
const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6]; // fa do sol ré la mi si
const FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3];

/**
 * Lit un PDF de partition et renvoie le modèle :
 * { title, bpm, beatUnit, staves, measures: [{ num, den, fifths, len, staves: [[{ t, d, rest, notes: [{ step, alter, tieStart, tieStop, finger }] }]] }], warnings }
 * Lance une erreur { scanned: true } si le PDF ne contient pas de partition lisible (scan, photo).
 */
export async function readScorePdf(buffer, inflate) {
  const pages = await readPdf(buffer, inflate);
  return recognize(pages);
}

export function recognize(pages) {
  const systems = [];
  let title = '';
  let bpm = null;
  let beatUnit = 1;
  let musicGlyphs = 0;
  for (const [pi, page] of pages.entries()) {
    const glyphs = page.glyphs.map((g) => {
      const c = classify(g);
      return { ...g, kind: c?.[0] || null, val: c?.[1] };
    });
    musicGlyphs += glyphs.filter((g) => g.kind === 'head' || g.kind === 'note').length;
    const staves = findStaves(page);
    if (!staves.length) continue;
    const verticals = [];
    for (const l of page.lines) {
      if (Math.abs(l.x1 - l.x2) < 0.3 && Math.abs(l.y2 - l.y1) > 2) verticals.push({ x: (l.x1 + l.x2) / 2, y0: Math.min(l.y1, l.y2), y1: Math.max(l.y1, l.y2), w: l.w });
    }
    for (const f of page.fills) if (f.rect && f.w < 4 && f.h > 6) verticals.push({ x: f.x + f.w / 2, y0: f.y, y1: f.y + f.h, w: f.w, fill: true });
    const sys = groupSystems(staves, verticals, glyphs);
    // chaque symbole appartient à la portée la plus proche de la page
    for (const g of glyphs) {
      let bd = Infinity;
      for (const st of staves) {
        const d = g.y < st.top ? st.top - g.y : g.y > st.bottom ? g.y - st.bottom : 0;
        if (d < bd && g.x > st.x0 - st.s * 5 && g.x < st.x1 + st.s * 2) {
          bd = d;
          g.staff = st;
        }
      }
    }
    if (pi === 0) {
      title = pageTitle(page, staves[0].top);
      const t = findTempo(glyphs, staves[0]);
      if (t) ({ bpm, unit: beatUnit } = t);
    }
    for (const s of sys) systems.push(readSystem(s, glyphs, verticals, page));
  }
  if (!systems.length || musicGlyphs < 2) {
    throw Object.assign(new Error(tr('Ce PDF ne contient pas de partition lisible directement (scan ou photo ?).')), { scanned: true });
  }
  return assemble(systems, { title, bpm, beatUnit });
}

// Titre : le plus grand texte au-dessus de la première portée
function pageTitle(page, firstTop) {
  const texts = page.glyphs.filter((g) => g.y < firstTop - 20 && !isMusicFont(g.font) && /\S/.test(g.ch));
  if (!texts.length) return '';
  const big = Math.max(...texts.map((g) => g.size));
  const line = texts.filter((g) => g.size > big * 0.9);
  const y = median(line.map((g) => g.y));
  const row = page.glyphs.filter((g) => Math.abs(g.y - y) < big * 0.3 && g.size > big * 0.9 && !isMusicFont(g.font)).sort((a, b) => a.x - b.x);
  let s = '';
  let lastEnd = null;
  for (const g of row) {
    if (lastEnd !== null && g.x - lastEnd > g.size * 0.25 && !s.endsWith(' ')) s += ' ';
    s += g.ch;
    lastEnd = g.x + g.size * 0.5;
  }
  s = s.replace(/\s+/g, ' ').trim();
  // titre écrit tout en capitales : on le remet en casse normale
  if (s === s.toUpperCase() && /[A-Z]/.test(s)) s = s.charAt(0) + s.slice(1).toLowerCase();
  return s;
}

// Indication de tempo « ♩ = 120 »
function findTempo(glyphs, staff) {
  for (const eq of glyphs.filter((g) => g.ch === '=' && g.y < staff.top && g.y > staff.top - staff.s * 14)) {
    const digits = glyphs
      .filter((g) => /^[0-9]$/.test(g.ch) && Math.abs(g.y - eq.y) < eq.size * 0.3 && g.x > eq.x && g.x < eq.x + eq.size * 3)
      .sort((a, b) => a.x - b.x);
    const n = parseInt(digits.map((g) => g.ch).join(''), 10);
    if (!(n >= 20 && n <= 400)) continue;
    const note = glyphs.filter((g) => (g.kind === 'tempo-note' || g.kind === 'note' || g.kind === 'head') && Math.abs(g.y - eq.y) < eq.size * 0.6 && g.x < eq.x && g.x > eq.x - eq.size * 2.5).pop();
    const dotted = glyphs.some((g) => (g.ch === '.' || g.kind === 'dot') && note && g.x > note.x && g.x < eq.x && Math.abs(g.y - eq.y) < eq.size * 0.6);
    const unit = (note?.kind === 'tempo-note' || note?.kind === 'note' ? note.val : 1) * (dotted ? 1.5 : 1);
    return { bpm: n, unit };
  }
  return null;
}

// --- Lecture d'un système (une ligne de portées) ---
function readSystem(staves, allGlyphs, verticals, page) {
  const s = median(staves.map((st) => st.s));
  const x0 = Math.min(...staves.map((st) => st.x0));
  const x1 = Math.max(...staves.map((st) => st.x1));
  const yTop = staves[0].top - s * 7;
  const yBot = staves[staves.length - 1].bottom + s * 7;
  const glyphs = allGlyphs.filter((g) => staves.includes(g.staff) && g.y > yTop && g.y < yBot);
  const staffOf = (g) => staves.indexOf(g.staff);

  // Barres de mesure : traits verticaux qui couvrent toute une portée, sans tête de note au bout
  const heads = glyphs.filter((g) => g.kind === 'head');
  const bars = [];
  for (const v of verticals) {
    if (v.x < x0 - 1 || v.x > x1 + 1) continue;
    const covered = staves.filter((st) => v.y0 <= st.top + s * 0.3 && v.y1 >= st.bottom - s * 0.3);
    if (!covered.length) continue;
    const exact = covered.some((st) => Math.abs(v.y0 - st.top) < s * 0.4 || Math.abs(v.y1 - st.bottom) < s * 0.4 || v.y0 < st.top - s * 2);
    if (!exact) continue;
    const nearHead = heads.some((h) => Math.abs(h.x - v.x) < s * 1.6 && (Math.abs(h.y - v.y0) < s * 0.7 || Math.abs(h.y - v.y1) < s * 0.7));
    if (nearHead && covered.length === 1 && v.y1 - v.y0 < s * 6) continue;
    bars.push(v.x);
  }
  bars.sort((a, b) => a - b);
  const barXs = [];
  for (const x of bars) if (!barXs.length || x - barXs[barXs.length - 1] > s * 1.2) barXs.push(x);
  else barXs[barXs.length - 1] = x; // double barre : on garde le dernier trait
  // le trait qui ouvre le système n'est pas une barre de mesure
  const bounds = barXs.filter((x) => x > x0 + s * 2);
  if (!bounds.length || x1 - bounds[bounds.length - 1] > s * 2) bounds.push(x1);

  // Traits verticaux courts : hampes
  const stems = verticals.filter((v) => v.y1 - v.y0 > s * 1.5 && v.y1 - v.y0 < s * 14 && !bars.includes(v.x) && v.w < s * 0.3);
  const beams = page.fills.filter((f) => !f.rect || (f.h > s * 0.25 && f.w > s * 0.8)).filter((f) => f.x > x0 && f.x < x1 && f.y > yTop && f.y < yBot && f.h < s * 3 && f.w > s * 0.8);

  // Reprises, fins (1., 2.), D.C. / D.S. / Fine / Coda
  const marks = readMarks({ staves, glyphs, page, barXs, bounds, s, x0, x1 });

  // Début de la musique : après clé, armure et chiffrage
  const staffInfo = staves.map((st, k) => {
    const mine = glyphs.filter((g) => staffOf(g) === k && !marks.used.has(g));
    const clefs = mine.filter((g) => g.kind === 'clef').sort((a, b) => a.x - b.x);
    return { st, mine, clefs };
  });

  // Chiffrage : deux chiffres superposés dans la portée
  let time = null;
  const timeXs = [];
  for (const { st, mine } of staffInfo) {
    const digits = mine.filter((g) => g.kind === 'digit' && g.y >= st.top - s * 0.5 && g.y <= st.bottom + s * 0.5);
    const upper = digits.filter((g) => Math.abs(g.y - (st.top + s)) < s * 0.6).sort((a, b) => a.x - b.x);
    const lower = digits.filter((g) => Math.abs(g.y - (st.top + 3 * s)) < s * 0.6).sort((a, b) => a.x - b.x);
    if (upper.length && lower.length && Math.abs(upper[0].x - lower[0].x) < s * 1.5) {
      const num = +upper.map((g) => g.val).join('');
      const den = +lower.map((g) => g.val).join('');
      if (num > 0 && num <= 32 && [1, 2, 4, 8, 16, 32].includes(den)) {
        time = { num, den, x: upper[0].x };
        timeXs.push(upper[upper.length - 1].x, lower[lower.length - 1].x);
      }
    }
    const cc = mine.find((g) => (g.kind === 'common' || g.kind === 'cut') && Math.abs(g.y - (st.top + 2 * s)) < s);
    if (!time && cc) {
      time = cc.kind === 'common' ? { num: 4, den: 4, x: cc.x } : { num: 2, den: 2, x: cc.x };
      timeXs.push(cc.x);
    }
  }

  const tieCurves = page.curves.filter((c) => c.minX > x0 - s && c.maxX < x1 + s * 2 && c.minY > yTop && c.maxY < yBot && c.maxX - c.minX > s * 1.2 && c.maxY - c.minY < s * 2.5);
  const out = { staves: [], bounds, s, time, x0, x1, tieCurves, flags: marks.flags };
  staffInfo.forEach(({ st, mine, clefs }, k) => {
    const clef = clefs[0] || { val: k === 0 || staves.length === 1 ? 'G' : 'F', x: x0, glyph: false };
    const firstX = Math.min(...heads.filter((h) => staffOf(h) === k).map((h) => h.x), bounds[0]);
    // armure : altérations entre la clé et la première note, non collées à une note
    const keyAcc = mine.filter((g) => g.kind === 'acc' && g.x > clef.x && g.x < firstX - s * 0.3 && (!time || g.x < time.x) && !heads.some((h) => h.x > g.x && h.x - g.x < s * 2.2 && Math.abs(h.y - g.y) < s * 0.3));
    out.staves.push(readStaff({ st, mine, clefs: clefs.length ? clefs : [clef], keyAcc, k, s, bounds, stems, beams, staves, staffOf, timeXs, x0 }));
  });
  // nombre de dièses (+) ou bémols (−) d'après la portée du haut
  const ka = out.staves[0]?.keyAlter || [];
  out.fifths = ka.length && ka.every((a) => a === 1) ? ka.length : ka.length && ka.every((a) => a === -1) ? -ka.length : 0;
  return out;
}

// --- Reprises et indications de parcours ---
function readMarks({ staves, glyphs, page, barXs, bounds, s, x0, x1 }) {
  const flags = bounds.map(() => ({}));
  const used = new Set();
  const measureAt = (x) => {
    const i = bounds.findIndex((b) => x < b);
    return i < 0 ? bounds.length - 1 : i;
  };

  // Points de reprise : deux points dans les 2e et 3e interlignes, contre une barre
  const spots = [];
  for (const g of glyphs) {
    if (g.kind === 'dot') spots.push({ x: g.x + s * 0.2, y: g.y, g });
    else if (g.kind === 'rdots') spots.push({ x: g.x + s * 0.2, y: null, g, pair: true });
  }
  for (const c of page.curves) {
    const w = c.maxX - c.minX;
    const h = c.maxY - c.minY;
    if (c.fill && w > s * 0.2 && w < s * 0.8 && h > s * 0.2 && h < s * 0.8) spots.push({ x: (c.minX + c.maxX) / 2, y: (c.minY + c.maxY) / 2 });
  }
  for (const st of staves) {
    const near = (sp, k) => sp.y !== null && Math.abs(sp.y - (st.top + (k + 0.5) * s)) < s * 0.3;
    const upper = spots.filter((sp) => near(sp, 1));
    const lower = spots.filter((sp) => near(sp, 2));
    const pairs = [];
    for (const a of upper) {
      const b = lower.find((b) => Math.abs(b.x - a.x) < s * 0.4);
      if (b) pairs.push({ x: a.x, items: [a, b] });
    }
    for (const sp of spots.filter((sp) => sp.pair && sp.g.y > st.top - s && sp.g.y < st.bottom + s)) pairs.push({ x: sp.x, items: [sp] });
    const heads = glyphs.filter((g) => g.kind === 'head');
    for (const p of pairs) {
      // points de prolongation d'un accord juste avant la barre : ce ne sont pas des points de reprise
      if (p.items.every((it) => heads.some((h) => Math.abs(h.y - it.y) < s * 0.7 && it.x - h.x > s * 0.8 && it.x - h.x < s * 3.6))) continue;
      const bar = barXs.filter((b) => Math.abs(b - p.x) < s * 2.2).sort((a, b) => Math.abs(a - p.x) - Math.abs(b - p.x))[0] ?? (p.x - x0 < s * 12 ? null : undefined);
      if (bar === undefined) continue;
      for (const it of p.items) if (it.g) used.add(it.g);
      if (bar !== null && p.x < bar) flags[measureAt(p.x)].endRepeat = true;
      else flags[measureAt(p.x)].startRepeat = true;
    }
  }

  // Fins de reprise : trait horizontal au-dessus de la portée, commençant par « 1. » ou « 2. »
  const top = staves[0].top;
  const hlines = page.lines.filter((l) => Math.abs(l.y1 - l.y2) < 0.3 && Math.abs(l.x2 - l.x1) > s * 2.5 && l.y1 < top - s * 0.8 && l.y1 > top - s * 8 && Math.min(l.x1, l.x2) > x0 - s && Math.max(l.x1, l.x2) < x1 + s);
  const digits = glyphs.filter((g) => /^[1-9]$/.test(g.ch) && g.y < top);
  for (const l of hlines) {
    const lx0 = Math.min(l.x1, l.x2);
    const lx1 = Math.max(l.x1, l.x2);
    const ds = digits.filter((d) => d.x >= lx0 - s * 0.5 && d.x < lx0 + s * 3 && d.y > l.y1 && d.y < l.y1 + s * 3.5).sort((a, b) => a.x - b.x);
    if (!ds.length) continue;
    const after = glyphs.some((g) => /^[.,]$/.test(g.ch) && Math.abs(g.y - ds[0].y) < s && g.x > ds[0].x && g.x < ds[ds.length - 1].x + s * 2);
    if (!after) continue;
    const nums = [...new Set(ds.map((d) => +d.ch))];
    ds.forEach((d) => used.add(d));
    for (let i = 0; i < bounds.length; i++) {
      const mx0 = i ? bounds[i - 1] : x0;
      const mid = (mx0 + bounds[i]) / 2;
      if (mid > lx0 && mid < lx1 + s) flags[i].ending = nums;
    }
  }

  // Textes : D.C., D.S., Fine, Coda (mots formés des caractères voisins)
  const texts = glyphs.filter((g) => (!isMusicFont(g.font) || isMusicText(g.font)) && /\S/.test(g.ch)).sort((a, b) => a.y - b.y || a.x - b.x);
  const words = [];
  for (const g of texts) {
    const w = words.find((w) => Math.abs(w.y - g.y) < g.size * 0.35 && g.x - w.x1 < g.size * 0.9 && g.x >= w.x0 - 1);
    if (w) {
      w.text += g.x - w.x1 > g.size * 0.25 ? ` ${g.ch}` : g.ch;
      w.x1 = g.x + g.size * 0.5;
      w.glyphs.push(g);
    } else words.push({ text: g.ch, x0: g.x, x1: g.x + g.size * 0.5, y: g.y, glyphs: [g] });
  }
  for (const w of words) {
    const t = w.text.toLowerCase().replace(/\s+/g, ' ').trim();
    const end = flags[measureAt(Math.min(w.x1, x1 - 1))];
    const alFine = /al fine/.test(t);
    const alCoda = /al coda/.test(t);
    if (/^(d\.\s?c\.?|da capo)/.test(t)) Object.assign(end, { jump: 'dc', alFine, alCoda });
    else if (/^(d\.\s?s\.?|dal segno)/.test(t)) Object.assign(end, { jump: 'ds', alFine, alCoda });
    else if (/^fine\b/.test(t)) end.fine = true;
    else if (/^(to|vers la) coda/.test(t)) end.toCoda = true;
    else if (/^coda$/.test(t)) flags[measureAt(w.x0)].codaWord = true;
  }
  // Signes de segno et de coda
  for (const g of glyphs.filter((g) => g.kind === 'segno' && g.y < top)) {
    flags[measureAt(g.x + s)].segno = true;
    used.add(g);
  }
  for (const g of glyphs.filter((g) => g.kind === 'coda' && g.y < top)) {
    flags[measureAt(g.x + s)].codaSign = (flags[measureAt(g.x + s)].codaSign || 0) + 1;
    used.add(g);
  }
  return { flags, used };
}

/**
 * Ordre de jeu des mesures : reprises (avec fins 1. / 2.), puis D.C. / D.S. jusqu'à Fine ou vers la Coda.
 * Après un renvoi, on ne refait pas les reprises et on prend la dernière fin.
 */
export function playOrder(flags) {
  const n = flags.length;
  // groupes de fins consécutives : numéro le plus haut du groupe
  const lastEnding = new Array(n).fill(0);
  for (let i = 0; i < n; ) {
    if (!flags[i].ending) {
      i++;
      continue;
    }
    let j = i;
    let max = 0;
    while (j < n && flags[j].ending) max = Math.max(max, ...flags[j++].ending);
    for (let k = i; k < j; k++) lastEnding[k] = max;
    i = j;
  }
  // coda : la mesure qui porte le dernier signe (ou le mot « Coda ») ; le premier signe est le renvoi
  const codaMarks = [];
  flags.forEach((f, i) => {
    for (let k = 0; k < (f.codaSign || 0); k++) codaMarks.push(i);
    if (f.codaWord && !f.codaSign) codaMarks.push(i);
  });
  const codaStart = codaMarks.length >= 2 ? codaMarks[codaMarks.length - 1] : -1;
  const toCoda = flags.map((f, i) => f.toCoda || (codaMarks.length >= 2 && i === codaMarks[0] && f.codaSign));
  const segno = flags.findIndex((f) => f.segno);

  const order = [];
  let i = 0;
  let pass = 1;
  let repeatStart = 0;
  let jumped = false;
  const done = new Set(); // renvois déjà faits
  while (i < n && order.length < n * 6) {
    const f = flags[i];
    if (f.startRepeat && !jumped && i !== repeatStart) {
      repeatStart = i;
      pass = 1;
    }
    if (f.ending) {
      const ok = jumped ? f.ending.includes(lastEnding[i]) : f.ending.includes(pass);
      if (!ok) {
        i++;
        continue;
      }
    } else if (i > 0 && flags[i - 1].ending && !jumped) pass = 1;
    order.push(i);
    if (jumped && f.fine) break;
    if (jumped && toCoda[i] && codaStart > i) {
      i = codaStart;
      continue;
    }
    if (f.endRepeat && !jumped && pass < 2) {
      pass++;
      i = repeatStart;
      continue;
    }
    if (f.endRepeat && !flags[i + 1]?.ending) {
      repeatStart = i + 1;
      pass = 1;
    }
    if (f.jump && !done.has(i) && !jumped) {
      done.add(i);
      jumped = true;
      i = f.jump === 'ds' && segno >= 0 ? segno : 0;
      continue;
    }
    i++;
  }
  return order;
}

function stepAt(y, clef, st) {
  const ref = CLEF_REF[clef.val] || CLEF_REF.G;
  // le caractère de la clé est posé sur sa ligne (sol, fa ou do)
  const refY = clef.glyph === false ? st.bottom - ref.line * st.s : clef.y;
  return ref.step + Math.round((refY - y) / (st.s / 2));
}

function readStaff({ st, mine, clefs, keyAcc, k, s, bounds, stems, beams, staves, staffOf, timeXs }) {
  // altérations de l'armure : lettres altérées (toutes octaves)
  const clefAt = (x) => clefs.filter((c) => c.x <= x + s * 0.5).pop() || clefs[0];
  const keyMap = new Map();
  for (const a of keyAcc) keyMap.set(((stepAt(a.y, clefAt(a.x), st) % 7) + 7) % 7, a.val);
  const keyAlter = [...keyMap.values()];

  const heads = mine.filter((g) => g.kind === 'head' && !timeXs.some((x) => Math.abs(x - g.x) < s * 0.5));
  const typicalHead = median(heads.map((h) => h.size)) || 1;
  // Petites notes : têtes nettement plus petites que les autres (ou caractère de petite note complet)
  const graceHeads = [
    ...heads.filter((h) => h.size < typicalHead * 0.8 && h.size > typicalHead * 0.4),
    ...mine.filter((g) => g.kind === 'grace'),
  ];
  const typical = median(heads.map((h) => h.size)) || 1;
  const accs = mine.filter((g) => g.kind === 'acc' && !keyAcc.includes(g));
  const dots = mine.filter((g) => g.kind === 'dot');
  const flags = mine.filter((g) => g.kind === 'flag');
  const rests = mine.filter((g) => g.kind === 'rest');
  // chiffres en italique : nombres de triolets, jamais des doigtés
  const fingers = mine.filter((g) => g.kind === 'text-digit' && g.val >= 1 && g.val <= 5 && !/italic|oblique/i.test(g.font));
  // Chiffres pouvant marquer un triolet (3), un quintolet (5)… : vérifiés ensuite par le total de la mesure
  const tupletMarks = mine
    .filter((g) => (g.kind === 'tuplet' || g.kind === 'text-digit' || g.kind === 'digit') && [2, 3, 5, 6, 7].includes(g.val))
    .filter((g) => !timeXs.some((x) => Math.abs(x - g.x) < s * 0.6))
    .filter((g) => !mine.some((o) => o !== g && /^[0-9A-Za-z]$/.test(o.ch) && Math.abs(o.y - g.y) < g.size * 0.3 && Math.abs(o.x - g.x) < g.size * 0.7))
    .map((g) => ({ x: g.x + g.size * 0.25, y: g.y, n: g.val, glyph: g, sure: g.kind === 'tuplet' || /italic|oblique/i.test(g.font) }));
  const allTexts = mine.filter((g) => g.kind === 'text' || g.kind === 'text-digit');
  const headW = s * 1.3;

  // Têtes de notes et hampes
  const notes = [];
  for (const h of heads) {
    if (h.size < typical * 0.8) continue; // petites notes : traitées à part
    const clef = clefAt(h.x);
    const step = stepAt(h.y, clef, st);
    const n = { x: h.x, y: h.y, step, base: h.val, glyph: h };
    if (h.val <= 2) {
      // hampe touchant la tête, à gauche (hampe en bas) ou à droite (hampe en haut)
      const stem = stems.find((v) => (Math.abs(v.x - h.x) < s * 0.35 || Math.abs(v.x - (h.x + headW)) < s * 0.5) && h.y >= v.y0 - s * 0.6 && h.y <= v.y1 + s * 0.6);
      if (stem) {
        n.stem = stem;
        n.up = Math.abs(h.y - stem.y1) < Math.abs(h.y - stem.y0);
      }
    }
    notes.push(n);
  }
  // Valeur : crochets ou ligatures au bout de la hampe
  for (const n of notes) {
    if (n.base !== 1 || !n.stem) continue;
    const tipY = n.up ? n.stem.y0 : n.stem.y1;
    const fl = flags.find((f) => Math.abs(f.x - n.stem.x) < s * 0.6 && Math.abs(f.y - tipY) < s * 3.5);
    let level = fl ? fl.val : 0;
    if (!level) {
      const hit = beams.filter((b) => b.x <= n.stem.x + s * 0.2 && b.x + b.w >= n.stem.x - s * 0.2 && (n.up ? b.y < n.stem.y0 + s * 2.6 && b.y + b.h > n.stem.y0 - s * 0.5 : b.y + b.h > n.stem.y1 - s * 2.6 && b.y < n.stem.y1 + s * 0.5));
      level = hit.length;
    }
    n.base = 1 / 2 ** Math.min(level, 4);
  }
  // Points : à droite de la tête, à la même hauteur (ou dans l'interligne au-dessus)
  for (const n of notes) {
    const nd = dots.filter((d) => d.x > n.x + headW * 0.8 && d.x < n.x + s * 3.6 && Math.abs(d.y - n.y) < s * 0.65);
    n.dots = Math.min(2, new Set(nd.map((d) => Math.round(d.x / (s * 0.8)))).size);
  }
  // Altérations accidentelles : juste à gauche de la tête, même hauteur
  for (const n of notes) {
    const a = accs.filter((g) => g.x < n.x && n.x - g.x < s * 3.2 && Math.abs(g.y - n.y) < s * 0.3).sort((p, q) => q.x - p.x)[0];
    if (a) n.acc = a.val;
  }

  // Accords : têtes sur la même hampe, ou rondes alignées
  const events = [];
  const byStem = new Map();
  for (const n of notes) {
    if (n.stem) {
      const key = n.stem;
      if (!byStem.has(key)) byStem.set(key, []);
      byStem.get(key).push(n);
    } else {
      const ev = events.find((e) => !e.stem && e.rest === false && Math.abs(e.x - n.x) < s * 1.3 && e.base === n.base);
      if (ev) ev.notes.push(n);
      else events.push({ x: n.x, notes: [n], rest: false, base: n.base, dots: n.dots });
    }
  }
  for (const [stem, ns] of byStem) {
    const base = Math.min(...ns.map((n) => n.base));
    // position de l'accord : celle des têtes du bon côté de la hampe (pas des têtes décalées)
    const up = ns[0].up;
    events.push({ x: up ? stem.x - headW : stem.x, notes: ns, rest: false, base, dots: Math.max(...ns.map((n) => n.dots)), stem, up });
  }
  for (const r of rests) {
    if (r.y < st.top - s * 2 || r.y > st.bottom + s * 2) continue;
    events.push({ x: r.x, y: r.y, notes: [], rest: true, base: r.val, dots: dots.some((d) => d.x > r.x + s * 0.8 && d.x < r.x + s * 2.6 && Math.abs(d.y - r.y) < s) ? 1 : 0 });
  }
  for (const e of events) {
    e.d = e.base === 'bar' ? 'bar' : e.base * (e.dots === 2 ? 1.75 : e.dots === 1 ? 1.5 : 1);
    e.notes.sort((a, b) => b.step - a.step);
  }

  // Petites notes : regroupées par colonne, rattachées à la note qui suit
  const graceCols = [];
  for (const h of graceHeads.sort((a, b) => a.x - b.x)) {
    const step = stepAt(h.y, clefAt(h.x), st);
    const a = accs.filter((g) => g.x < h.x && h.x - g.x < s * 2.4 && Math.abs(g.y - h.y) < s * 0.3).sort((p, q) => q.x - p.x)[0];
    const gn = { x: h.x, y: h.y, step, acc: a ? a.val : undefined, grace: true };
    const col = graceCols.find((c) => Math.abs(c.x - h.x) < s * 0.6);
    if (col) col.notes.push(gn);
    else graceCols.push({ x: h.x, notes: [gn] });
  }
  for (const col of graceCols) {
    const main = events.filter((e) => !e.rest && e.x > col.x + s * 0.3 && e.x - col.x < s * 9).sort((a, b) => a.x - b.x)[0];
    if (!main) continue;
    col.notes.sort((a, b) => b.step - a.step);
    (main.graces = main.graces || []).push(col);
  }
  for (const e of events) e.graces?.sort((a, b) => a.x - b.x);

  // Doigtés : chiffres isolés alignés sur une colonne de notes
  for (const f of fingers) {
    const near = allTexts.filter((t) => t !== f && Math.abs(t.y - f.y) < f.size * 0.4 && Math.abs(t.x - f.x) < f.size * 0.8);
    if (near.some((t) => t.kind === 'text')) continue;
    const cx = f.x + f.size * 0.25;
    const col = notes.filter((n) => Math.abs(n.x + headW / 2 - cx) < s * 1.1);
    if (!col.length) continue;
    f.col = col;
  }
  const byCol = new Map();
  for (const f of fingers.filter((f) => f.col)) {
    const key = f.col.map((n) => n.x).sort().join(',');
    if (!byCol.has(key)) byCol.set(key, { col: f.col, digits: [] });
    byCol.get(key).digits.push(f);
  }
  for (const { col, digits } of byCol.values()) {
    const ns = [...new Set(col)].sort((a, b) => b.step - a.step); // de l'aigu au grave
    const above = digits.filter((d) => d.y < ns[0].y).sort((a, b) => a.y - b.y);
    const below = digits.filter((d) => d.y >= ns[0].y).sort((a, b) => a.y - b.y);
    if (above.length + below.length === ns.length) [...above, ...below].forEach((d, i) => Object.assign(ns[i], { finger: d.val, fingerGlyph: d }));
    else {
      above.forEach((d, i) => {
        if (ns[i] && ns[i].finger === undefined) Object.assign(ns[i], { finger: d.val, fingerGlyph: d });
      });
      below.reverse().forEach((d, i) => {
        const n = ns[ns.length - 1 - i];
        if (n && n.finger === undefined) Object.assign(n, { finger: d.val, fingerGlyph: d });
      });
    }
  }

  // Répartition dans les mesures
  const measures = bounds.map(() => []);
  for (const e of events) {
    const m = bounds.findIndex((b) => e.x < b);
    if (m >= 0) measures[m].push(e);
  }
  const tuplets = bounds.map(() => []);
  for (const t of tupletMarks) {
    const m = bounds.findIndex((b) => t.x < b);
    if (m >= 0) tuplets[m].push(t);
  }
  return { measures, keyAlter, keyMap, notes, st, clefAt, tuplets };
}

// --- Assemblage : temps de chaque note, altérations, liaisons, mesures ---
function assemble(systems, { title, bpm, beatUnit }) {
  const nStaves = Math.max(...systems.map((sy) => sy.staves.length));
  const measures = [];
  let time = systems.find((sy) => sy.time)?.time || { num: 4, den: 4 };
  let fifths = systems[0].fifths || 0;
  const warnings = [];
  for (const sy of systems) {
    if (sy.time) time = sy.time;
    fifths = sy.fifths;
    for (let mi = 0; mi < sy.bounds.length; mi++) {
      const full = (time.num * 4) / time.den;
      // colonnes communes à toutes les portées : temps de chaque attaque
      const evs = [];
      sy.staves.forEach((stf, k) => {
        for (const e of stf.measures[mi] || []) evs.push({ ...e, staff: k });
      });
      if (!evs.length) continue;
      const placed = placeEvents(evs, full, sy.s, measures.length === 0, sy.staves.map((x) => x.st), sy.staves.map((x) => x.tuplets?.[mi] || []));
      const len = Math.max(...placed.map((e) => (e.d === 'bar' ? 0 : e.t + e.d)), 0);
      const m = { num: time.num, den: time.den, fifths, full, len: len || full, staves: Array.from({ length: nStaves }, () => []) };
      for (const e of placed) {
        if (e.d === 'bar') continue;
        const mapNotes = (ns) => ns.map((n) => ({ src: n, step: n.step, acc: n.acc, finger: n.finger }));
        let { t, d } = e;
        if (e.graces?.length) {
          // petites notes jouées brièvement sur le temps, la note principale part juste après
          const k = e.graces.length;
          const dg = Math.min(0.125, d / (2 * k));
          e.graces.forEach((col, i) => m.staves[e.staff].push({ t: t + i * dg, d: dg, rest: false, grace: true, notes: mapNotes(col.notes) }));
          t += k * dg;
          d -= k * dg;
        }
        m.staves[e.staff].push({ t, d, rest: e.rest, up: e.up, notes: mapNotes(e.notes) });
      }
      for (const e of placed) if (e.d === 'bar') m.staves[e.staff].push({ t: 0, d: full, rest: true, notes: [] });
      if (len > full + 1e-6) warnings.push(tr`mesure ${measures.length + 1} : durées incohérentes`);
      m.sys = sy;
      m.flags = sy.flags?.[mi] || {};
      measures.push(m);
    }
  }
  if (!measures.length) throw Object.assign(new Error(tr('Aucune mesure trouvée dans ce PDF.')), { scanned: true });

  // Altérations : armure, accidents valables jusqu'à la barre, liaisons
  for (const m of measures) {
    m.staves.forEach((evs, k) => {
      const sy = m.sys;
      const keyMap = sy.staves[k]?.keyMap || new Map();
      const accidentals = new Map(); // pas → altération dans la mesure
      for (const e of [...evs].sort((a, b) => a.t - b.t)) {
        for (const n of e.notes) {
          if (n.acc !== undefined) accidentals.set(n.step, n.acc);
          n.alter = accidentals.has(n.step) ? accidentals.get(n.step) : keyMap.get(((n.step % 7) + 7) % 7) || 0;
          n.midi = 12 * (Math.floor(n.step / 7) + 1) + STEP_PC[((n.step % 7) + 7) % 7] + n.alter;
        }
      }
    });
  }
  linkTies(measures);

  const first = measures[0];
  const pickup = first.len < first.full - 1e-6 ? first.len : 0;
  const written = measures.map((m, i) => ({
      num: m.num,
      den: m.den,
      fifths: m.fifths,
      len: i === 0 && pickup ? pickup : Math.max(m.full, m.len),
      staves: m.staves.map((evs) =>
        evs.sort((a, b) => a.t - b.t).map((e) => ({
          t: e.t,
          d: e.d,
          rest: e.rest,
          up: e.up,
          grace: e.grace || undefined,
          notes: e.notes.map((n) => ({ midi: n.midi, step: n.step, alter: n.alter, finger: n.finger, tieStart: !!n.tieStart, tieStop: !!n.tieStop })),
        })),
      ),
  }));
  // Reprises déroulées dans l'ordre de jeu
  const order = playOrder(measures.map((m) => m.flags));
  const repeats = order.length !== measures.length || order.some((x, k) => x !== k);
  return {
    title,
    bpm: bpm ? bpm * beatUnit : null,
    staves: nStaves,
    pickup,
    measures: order.map((k) => written[k]),
    written: measures.length,
    repeats,
    warnings,
  };
}

// Temps des attaques. Chaque portée est séparée en voix (hampes en haut / en bas) dont on additionne
// les durées ; si le total ne tombe pas juste, on aligne les colonnes de toutes les portées.
function placeEvents(evs, full, s, first, staves, tuplets = []) {
  const bad = [];
  const byStaff = new Map();
  for (const e of evs) {
    if (!byStaff.has(e.staff)) byStaff.set(e.staff, []);
    byStaff.get(e.staff).push(e);
  }
  for (const [k, list] of byStaff) {
    const timed = list.filter((e) => e.d !== 'bar').sort((a, b) => a.x - b.x);
    if (!timed.length) continue;
    const st = staves[k];
    const mid = st ? (st.top + st.bottom) / 2 : 0;
    // deux événements dans la même colonne : la portée a deux voix
    const poly = timed.some((e, i) => i && Math.abs(e.x - timed[i - 1].x) < s * 0.9);
    const voices = poly ? [[], []] : [timed];
    if (poly) {
      for (const e of timed) {
        let up = e.up;
        if (up === undefined) {
          const y = e.notes.length ? Math.min(...e.notes.map((n) => n.y)) : e.y ?? mid;
          up = y < mid;
        }
        voices[up ? 0 : 1].push(e);
      }
    }
    let ok = true;
    for (const v of voices) fitTuplets(v, full, s, tuplets[k] || []);
    for (const v of voices) {
      let t = 0;
      for (const e of v) {
        e.t = t;
        t += e.d;
      }
      if (v.length && (t > full + 1e-6 || (!first && t < full - 1e-6))) ok = false;
    }
    if (!ok) bad.push(...timed);
  }
  if (bad.length) placeColumns(evs, full, s);
  for (const e of evs) if (e.d === 'bar') e.t = 0;
  return evs;
}

// Triolets et autres n-olets : une voix trop longue pour la mesure est raccourcie par les groupes
// marqués d'un chiffre (3, 5, 6…), puis, s'il le faut, par des groupes de trois valeurs égales
// (triolets implicites, quand seul le premier est chiffré). Rien n'est changé si le total ne tombe pas juste.
const sum = (v) => v.reduce((t, e) => t + e.d, 0);
const NORMAL = { 2: 3, 3: 2, 5: 4, 6: 4, 7: 4 };

function scaleGroup(group, n) {
  const unit = Math.min(...group.map((e) => e.d));
  const total = sum(group);
  if (Math.abs(total / unit - n) > 1e-6 && Math.abs(total / unit - n * 2) > 1e-6) return false;
  const ratio = NORMAL[n] / n;
  for (const e of group) {
    e.d *= ratio;
    e.tuplet = n;
  }
  return true;
}

function fitTuplets(v, full, s, marks) {
  if (!v.length || sum(v) <= full + 1e-6) return;
  const headW = s * 1.3;
  for (const mk of marks) {
    if (sum(v) <= full + 1e-6) break;
    // groupe d'événements consécutifs sous le chiffre (le chiffre est au milieu du groupe)
    let best = null;
    for (let i = 0; i < v.length; i++) {
      for (let j = i + 1; j < v.length && j - i < 12; j++) {
        const g = v.slice(i, j + 1);
        if (g.some((e) => e.tuplet)) continue;
        const gx0 = g[0].x - s * 0.5;
        const gx1 = g[g.length - 1].x + headW + s * 0.5;
        if (mk.x < gx0 || mk.x > gx1) continue;
        const center = Math.abs((g[0].x + g[g.length - 1].x + headW) / 2 - mk.x);
        const unit = Math.min(...g.map((e) => e.d));
        if (Math.abs(sum(g) / unit - mk.n) > 1e-6) continue;
        if (!best || center < best.center) best = { g, center };
      }
    }
    if (!best) continue;
    const before = best.g.map((e) => e.d);
    scaleGroup(best.g, mk.n);
    if (sum(v) < full - 1e-6) {
      best.g.forEach((e, k) => {
        e.d = before[k];
        delete e.tuplet;
      });
      continue;
    }
    // chiffre reconnu comme triolet : ce n'était pas un doigté
    for (const e of v) for (const n of e.notes) if (n.fingerGlyph === mk.glyph) delete n.finger;
  }
  // triolets implicites : groupes de trois valeurs égales, de gauche à droite
  if (sum(v) > full + 1e-6) {
    const saved = v.map((e) => e.d);
    const implicit = [];
    for (let i = 0; i + 2 < v.length && sum(v) > full + 1e-6; i++) {
      const g = v.slice(i, i + 3);
      if (g.some((e) => e.tuplet) || !(g[0].d === g[1].d && g[1].d === g[2].d) || g[0].d > 1) continue;
      scaleGroup(g, 3);
      implicit.push(...g);
      i += 2;
    }
    if (Math.abs(sum(v) - full) > 1e-6) {
      v.forEach((e, k) => (e.d = saved[k]));
      for (const e of implicit) delete e.tuplet;
    }
  }
}

// Colonne suivante = fin la plus proche d'une note en cours
function placeColumns(evs, full, s) {
  const timed = evs.filter((e) => e.d !== 'bar').sort((a, b) => a.x - b.x);
  const cols = [];
  for (const e of timed) {
    const c = cols.find((c) => Math.abs(c.x - e.x) < s * 0.9);
    if (c) c.evs.push(e);
    else cols.push({ x: e.x, evs: [e] });
  }
  cols.sort((a, b) => a.x - b.x);
  let t = 0;
  const ends = [];
  for (const c of cols) {
    const pending = ends.filter((x) => x > t + 1e-6);
    if (cols.indexOf(c) > 0) t = pending.length ? Math.min(...pending) : ends.length ? Math.max(...ends) : t;
    for (const e of c.evs) {
      e.t = t;
      ends.push(t + e.d);
    }
  }
  for (const e of evs) if (e.d === 'bar') e.t = 0;
  return evs;
}

// Liaisons de prolongation : arcs reliant deux notes de même hauteur, consécutives
function linkTies(measures) {
  const seq = new Map(); // portée → notes dans l'ordre (temps absolu)
  let start = 0;
  measures.forEach((m) => {
    m.staves.forEach((evs, k) => {
      if (!seq.has(k)) seq.set(k, []);
      for (const e of evs) for (const n of e.notes) seq.get(k).push({ n, t: start + e.t, end: start + e.t + e.d, sys: m.sys });
    });
    start += m.len;
  });
  for (const [, list] of seq) {
    list.sort((a, b) => a.t - b.t);
    for (const a of list) {
      const src = a.n.src;
      if (src.grace) continue;
      const tie = a.sys.tieCurves.find((c) => !c.used && c.minX > src.x && c.minX - src.x < a.sys.s * 3.5 && Math.abs((c.minY + c.maxY) / 2 - src.y) < a.sys.s * 2);
      if (!tie) continue;
      const b = list.find((x) => x.t >= a.end - 1e-6 && x.t <= a.end + 1e-6 && x.n.midi === a.n.midi && x.n !== a.n);
      if (b) {
        a.n.tieStart = true;
        b.n.tieStop = true;
        tie.used = true;
      }
    }
  }
}

export const _test = { classify, findStaves, placeEvents, playOrder };
