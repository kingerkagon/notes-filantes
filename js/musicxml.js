// Lecture des partitions MusicXML (.musicxml, .xml et .mxl compressé).
// On en tire les mêmes données qu'un fichier MIDI (notes en secondes, parties) plus ce que le MIDI n'a pas :
// l'orthographe exacte des notes, la portée de chaque note, les doigtés et les nuances.
import { secAt } from './score.js';
import { markVelocity } from './dynamics.js';
import { tr } from './i18n.js';

// --- Petit analyseur XML (suffisant pour MusicXML, sans dépendance) ---
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ENTITIES[e] ?? m;
  });

export function parseXml(text) {
  const root = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const lt = text.indexOf('<', i);
    if (lt < 0) break;
    if (lt > i) stack[stack.length - 1].text += decode(text.slice(i, lt));
    if (text.startsWith('<!--', lt)) {
      i = text.indexOf('-->', lt) + 3;
      if (i < 3) break;
    } else if (text.startsWith('<![CDATA[', lt)) {
      const end = text.indexOf(']]>', lt);
      stack[stack.length - 1].text += text.slice(lt + 9, end);
      i = end + 3;
    } else if (text[lt + 1] === '?' || text[lt + 1] === '!') {
      // Déclaration XML ou DOCTYPE (avec éventuellement un sous-ensemble entre crochets)
      let j = lt + 2;
      let depth = 0;
      while (j < n && !(text[j] === '>' && depth === 0)) {
        if (text[j] === '[') depth++;
        else if (text[j] === ']') depth--;
        j++;
      }
      i = j + 1;
    } else if (text[lt + 1] === '/') {
      const gt = text.indexOf('>', lt);
      if (stack.length > 1) stack.pop();
      i = gt + 1;
    } else {
      // Balise ouvrante : on cherche le '>' final en sautant les valeurs d'attributs
      let j = lt + 1;
      let quote = null;
      while (j < n) {
        const c = text[j];
        if (quote) {
          if (c === quote) quote = null;
        } else if (c === '"' || c === "'") quote = c;
        else if (c === '>') break;
        j++;
      }
      let body = text.slice(lt + 1, j);
      const selfClose = body.endsWith('/');
      if (selfClose) body = body.slice(0, -1);
      const m = body.match(/^\s*([^\s/>]+)/);
      const el = { name: m ? m[1] : '', attrs: {}, children: [], text: '' };
      const re = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
      let a;
      while ((a = re.exec(body.slice(m ? m[0].length : 0)))) el.attrs[a[1]] = decode(a[3] ?? a[4]);
      stack[stack.length - 1].children.push(el);
      if (!selfClose) stack.push(el);
      i = j + 1;
    }
  }
  return root;
}

const kid = (el, name) => el?.children.find((c) => c.name === name) || null;
const kids = (el, name) => (el ? el.children.filter((c) => c.name === name) : []);
const txt = (el, name) => {
  const k = kid(el, name);
  return k ? k.text.trim() : null;
};
const num = (el, name, def = null) => {
  const t = txt(el, name);
  const v = t === null ? NaN : parseFloat(t);
  return Number.isFinite(v) ? v : def;
};

// --- Archive .mxl (zip) ---
async function inflateRaw(bytes) {
  const ds = new DecompressionStream('deflate-raw');
  const out = new Response(new Blob([bytes]).stream().pipeThrough(ds));
  return new Uint8Array(await out.arrayBuffer());
}

export function isZip(buffer) {
  const b = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength));
  return b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
}

export function isMidi(buffer) {
  const b = new Uint8Array(buffer, 0, Math.min(12, buffer.byteLength));
  const tag = (i) => String.fromCharCode(...b.slice(i, i + 4));
  return tag(0) === 'MThd' || (tag(0) === 'RIFF' && tag(8) === 'RMID');
}

const utf8 = (bytes) => new TextDecoder('utf-8').decode(bytes);

// Renvoie le texte XML de la partition contenue dans une archive .mxl
export async function unzipMxl(buffer, inflate = inflateRaw) {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  // Répertoire central : on le trouve depuis la fin de l'archive
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error(tr('Archive .mxl illisible.'));
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const files = new Map();
  for (let k = 0; k < count; k++) {
    if (view.getUint32(p, true) !== 0x02014b50) break;
    const method = view.getUint16(p + 10, true);
    const size = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = utf8(bytes.subarray(p + 46, p + 46 + nameLen));
    files.set(name, { method, size, local });
    p += 46 + nameLen + extraLen + commentLen;
  }
  const read = async (name) => {
    const f = files.get(name);
    if (!f) return null;
    const start = f.local + 30 + view.getUint16(f.local + 26, true) + view.getUint16(f.local + 28, true);
    const raw = bytes.subarray(start, start + f.size);
    if (f.method === 0) return utf8(raw);
    if (f.method === 8) return utf8(await inflate(raw));
    throw new Error(tr('Compression .mxl non prise en charge.'));
  };
  let path = null;
  const container = await read('META-INF/container.xml');
  if (container) path = kid(kid(parseXml(container).children[0], 'rootfiles'), 'rootfile')?.attrs['full-path'] || null;
  if (!path) path = [...files.keys()].find((n) => !n.startsWith('META-INF') && /\.(xml|musicxml)$/i.test(n));
  const xml = path && (await read(path));
  if (!xml) throw new Error(tr('Aucune partition trouvée dans cette archive .mxl.'));
  return xml;
}

export const looksLikeMusicXml = (text) => /<score-partwise[\s>]/.test(text.slice(0, 4000)) || /<score-partwise[\s>]/.test(text);

// --- Interprétation de la partition ---
const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const LETTER = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };
const DYN_MARKS = ['pppp', 'ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff', 'ffff', 'sf', 'sfz', 'fp', 'rf', 'rfz', 'fz', 'sfp'];
const UNIT = { whole: 4, half: 2, quarter: 1, eighth: 0.5, '16th': 0.25, '32nd': 0.125 };

export function parseMusicXml(text) {
  const doc = parseXml(text);
  const score = doc.children.find((c) => c.name === 'score-partwise');
  if (!score) {
    if (doc.children.some((c) => c.name === 'score-timewise')) throw new Error(tr('Format MusicXML « timewise » non pris en charge : exportez la partition en MusicXML standard.'));
    throw new Error(tr('Ce fichier n’est pas une partition MusicXML.'));
  }
  const title = txt(kid(score, 'work'), 'work-title') || txt(score, 'movement-title') || null;

  // Liste des parties : nom et programme MIDI
  const info = new Map();
  for (const sp of kids(kid(score, 'part-list'), 'score-part')) {
    const prog = num(kid(sp, 'midi-instrument'), 'midi-program', 1);
    info.set(sp.attrs.id, { name: txt(sp, 'part-name') || tr('Partie'), program: Math.max(0, prog - 1) });
  }

  const tempos = []; // { beat, qpm }
  const times = []; // { beat, num, den }
  const keys = []; // { beat, sf, minor }
  let pickup = 0;
  const outParts = [];

  kids(score, 'part').forEach((part, pi) => {
    const pInfo = info.get(part.attrs.id) || { name: tr`Partie ${pi + 1}`, program: 0 };
    let divisions = 1;
    let staves = 1;
    const clefs = { 1: 'treble', 2: 'bass' };
    let mStart = 0; // début de la mesure, en noires
    let timeSig = { num: 4, den: 4 };
    const notes = [];
    const open = new Map(); // notes liées en attente de leur suite
    const dyn = []; // { beat, staff, vel } : nuances qui s'appliquent aux notes
    const marks = []; // { beat, mark, staff } : nuances écrites (affichées sur la partition)
    let firstMeasure = true;

    for (const measure of kids(part, 'measure')) {
      let pos = 0; // en divisions
      let maxPos = 0;
      let lastStart = 0;
      for (const el of measure.children) {
        const beatNow = mStart + pos / divisions;
        if (el.name === 'attributes') {
          divisions = num(el, 'divisions', divisions);
          staves = num(el, 'staves', staves);
          const key = kid(el, 'key');
          if (key && pi === 0 && kid(key, 'fifths')) keys.push({ beat: beatNow, sf: num(key, 'fifths', 0), minor: txt(key, 'mode') === 'minor' });
          const time = kid(el, 'time');
          if (time && kid(time, 'beats')) {
            const beats = txt(time, 'beats').split('+').reduce((a, b) => a + (parseInt(b, 10) || 0), 0) || 4;
            timeSig = { num: beats, den: num(time, 'beat-type', 4) };
            if (pi === 0) times.push({ beat: beatNow, ...timeSig });
          }
          for (const c of kids(el, 'clef')) {
            const sign = txt(c, 'sign');
            const nb = parseInt(c.attrs.number || '1', 10);
            if (sign === 'G') clefs[nb] = 'treble';
            else if (sign === 'F') clefs[nb] = 'bass';
          }
        } else if (el.name === 'backup') {
          pos -= num(el, 'duration', 0);
        } else if (el.name === 'forward') {
          pos += num(el, 'duration', 0);
          maxPos = Math.max(maxPos, pos);
        } else if (el.name === 'direction' || el.name === 'sound') {
          const sounds = el.name === 'sound' ? [el] : kids(el, 'sound');
          const offset = num(el, 'offset', 0) / divisions;
          for (const s of sounds) {
            if (s.attrs.tempo && pi === 0) tempos.push({ beat: beatNow + offset, qpm: parseFloat(s.attrs.tempo) });
            if (s.attrs.dynamics) dyn.push({ beat: beatNow + offset, staff: null, vel: Math.max(10, Math.min(127, Math.round((parseFloat(s.attrs.dynamics) / 100) * 90))) });
          }
          const staff = num(el, 'staff', null);
          for (const dt of kids(el, 'direction-type')) {
            const m = kid(dt, 'metronome');
            if (m && pi === 0 && !sounds.some((s) => s.attrs.tempo)) {
              const unit = UNIT[txt(m, 'beat-unit')] || 1;
              const q = (kid(m, 'beat-unit-dot') ? unit * 1.5 : unit) * num(m, 'per-minute', 0);
              if (q > 0) tempos.push({ beat: beatNow + offset, qpm: q });
            }
            for (const d of kids(dt, 'dynamics')) {
              const mark = d.children.map((c) => c.name).find((x) => DYN_MARKS.includes(x));
              if (!mark) continue;
              // Au piano, une nuance écrite entre les portées vaut pour les deux mains
              if (!sounds.some((s) => s.attrs.dynamics)) dyn.push({ beat: beatNow + offset, staff: null, vel: markVelocity(mark) });
              marks.push({ beat: beatNow + offset, mark, staff: staff ?? 1 });
            }
          }
        } else if (el.name === 'note') {
          if (kid(el, 'grace') || kid(el, 'cue')) continue;
          const dur = num(el, 'duration', 0);
          const isChord = !!kid(el, 'chord');
          const start = isChord ? lastStart : pos;
          if (!isChord) {
            lastStart = pos;
            pos += dur;
            maxPos = Math.max(maxPos, pos);
          }
          const pitch = kid(el, 'pitch');
          if (!pitch || kid(el, 'rest')) continue;
          const step = txt(pitch, 'step');
          const alter = Math.round(num(pitch, 'alter', 0));
          const octave = num(pitch, 'octave', 4);
          const midi = (octave + 1) * 12 + STEP[step] + alter;
          const staff = num(el, 'staff', 1);
          const b0 = mStart + start / divisions;
          const b1 = b0 + dur / divisions;
          const ties = kids(el, 'tie').map((t) => t.attrs.type);
          const notations = kid(el, 'notations');
          for (const t of kids(notations, 'tied')) if (!ties.includes(t.attrs.type)) ties.push(t.attrs.type);
          const tieKey = `${midi}|${staff}`;
          if (ties.includes('stop') && open.has(tieKey)) {
            const prev = open.get(tieKey);
            prev.endBeat = Math.max(prev.endBeat, b1);
            if (!ties.includes('start')) open.delete(tieKey);
            continue;
          }
          const fingerText = txt(kid(notations, 'technical'), 'fingering');
          const note = {
            midi,
            beat: b0,
            endBeat: b1,
            staff,
            spell: { letter: LETTER[step], alter, octave },
            finger: fingerText ? parseInt(fingerText, 10) || null : null,
          };
          for (const d of kids(notations, 'dynamics')) {
            const mark = d.children.map((c) => c.name).find((x) => DYN_MARKS.includes(x));
            if (mark) {
              dyn.push({ beat: b0, staff, vel: markVelocity(mark) });
              marks.push({ beat: b0, mark, staff });
            }
          }
          notes.push(note);
          if (ties.includes('start')) open.set(tieKey, note);
        }
      }
      const len = maxPos / divisions;
      const full = (timeSig.num * 4) / timeSig.den;
      if (firstMeasure && pi === 0 && (measure.attrs.implicit === 'yes' || (len > 0 && len < full - 1e-6))) pickup = len;
      mStart += firstMeasure && pickup > 0 ? pickup : measure.attrs.implicit === 'yes' ? len : Math.max(len, full);
      firstMeasure = false;
    }

    // Nuances : la dernière indication avant chaque note (même portée, ou toutes les portées)
    dyn.sort((a, b) => a.beat - b.beat);
    for (const nt of notes) {
      let vel = 80;
      for (const d of dyn) {
        if (d.beat > nt.beat + 1e-6) break;
        if (d.staff === null || d.staff === nt.staff) vel = d.vel;
      }
      nt.velocity = vel;
    }
    outParts.push({ info: pInfo, notes, staves, clefs, marks });
  });

  // Carte des tempos
  tempos.sort((a, b) => a.beat - b.beat);
  if (!tempos.length || tempos[0].beat > 0) tempos.unshift({ beat: 0, qpm: tempos[0]?.qpm || 100 });
  const tempo = [];
  for (const t of tempos) {
    const spb = 60 / t.qpm;
    if (tempo.length && Math.abs(tempo[tempo.length - 1].beat - t.beat) < 1e-6) {
      tempo[tempo.length - 1].spb = spb;
      continue;
    }
    const prev = tempo[tempo.length - 1];
    const sec = prev ? prev.sec + (t.beat - prev.beat) * prev.spb : 0;
    if (prev && Math.abs(prev.spb - spb) < 1e-9) continue;
    tempo.push({ beat: t.beat, sec, spb });
  }
  const dedupe = (list, same) => list.filter((x, i) => i === 0 || !same(list[i - 1], x));
  const pianoIdx = outParts.findIndex((p) => p.staves >= 2);
  const dynamics = (outParts[Math.max(0, pianoIdx)]?.marks || []).sort((a, b) => a.beat - b.beat);
  const meta = {
    tempo,
    time: dedupe(times.length ? times : [{ beat: 0, num: 4, den: 4 }], (a, b) => a.num === b.num && a.den === b.den),
    key: dedupe(keys, (a, b) => a.sf === b.sf && a.minor === b.minor),
    pickup,
    dynamics: dedupe(dynamics, (a, b) => a.mark === b.mark && Math.abs(a.beat - b.beat) < 1e-6),
  };

  // Parties lisibles par l'appli : une par portée pour le piano (main droite en haut, main gauche en bas)
  const parts = [];
  outParts.forEach((p, i) => {
    const byStaff = new Map();
    for (const nt of p.notes) {
      if (!byStaff.has(nt.staff)) byStaff.set(nt.staff, []);
      byStaff.get(nt.staff).push(nt);
    }
    for (const [staff, list] of [...byStaff].sort((a, b) => a[0] - b[0])) {
      const clef = p.clefs[staff] || (staff === 1 ? 'treble' : 'bass');
      let hint = null;
      if (pianoIdx >= 0) hint = i === pianoIdx ? (staff === 1 ? 'R' : staff === 2 ? 'L' : 'A') : 'A';
      parts.push({
        name: p.staves > 1 ? `${p.info.name} — ${staff === 1 ? tr('portée du haut') : staff === 2 ? tr('portée du bas') : tr`portée ${staff}`}` : p.info.name,
        program: p.info.program,
        instrument: p.staves > 1 ? 'Piano' : p.info.name,
        hint,
        notes: list
          .map((nt) => {
            const start = secAt(meta, nt.beat);
            const end = secAt(meta, nt.endBeat);
            return {
              midi: nt.midi,
              velocity: nt.velocity,
              start,
              end: Math.max(start + 0.05, end - Math.min(0.03, (end - start) * 0.1)),
              spell: nt.spell,
              clefStaff: clef,
              finger: nt.finger,
            };
          })
          .sort((a, b) => a.start - b.start || a.midi - b.midi),
      });
    }
  });
  if (!parts.some((p) => p.notes.length)) throw new Error(tr('Cette partition ne contient aucune note.'));
  return { parts: parts.filter((p) => p.notes.length), meta, title };
}
