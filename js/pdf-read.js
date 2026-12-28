// Lecteur PDF minimal : extrait de chaque page les caractères (avec leur police et leur position)
// et les tracés (traits, rectangles pleins, courbes). Suffisant pour les partitions exportées
// par un logiciel (Sibelius, Finale, MuseScore, Dorico…), où les notes sont des caractères
// d'une police musicale et les portées des traits.
// Les coordonnées rendues ont l'origine en haut à gauche de la page (y vers le bas), en points.
import { tr } from './i18n.js';

const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([...'()<>[]{}/%'].map((c) => c.charCodeAt(0)));

async function zlibInflate(bytes) {
  const ds = new DecompressionStream('deflate');
  const out = new Response(new Blob([bytes]).stream().pipeThrough(ds));
  return new Uint8Array(await out.arrayBuffer());
}

class Ref {
  constructor(num, gen) {
    this.num = num;
    this.gen = gen;
  }
}
class Name {
  constructor(name) {
    this.name = name;
  }
}
class Op {
  constructor(op) {
    this.op = op;
  }
}

// --- Lecture des objets PDF ---
class Lexer {
  constructor(bytes, pos = 0) {
    this.b = bytes;
    this.pos = pos;
  }

  skipWs() {
    const b = this.b;
    for (;;) {
      while (this.pos < b.length && WS.has(b[this.pos])) this.pos++;
      if (b[this.pos] === 37) {
        // commentaire
        while (this.pos < b.length && b[this.pos] !== 10 && b[this.pos] !== 13) this.pos++;
      } else return;
    }
  }

  // Jeton suivant : nombre, nom, chaîne, opérateur, délimiteurs [ ] << >>
  token() {
    this.skipWs();
    const b = this.b;
    if (this.pos >= b.length) return null;
    const c = b[this.pos];
    if (c === 47) {
      // nom /Abc
      let s = '';
      this.pos++;
      while (this.pos < b.length && !WS.has(b[this.pos]) && !DELIM.has(b[this.pos])) {
        if (b[this.pos] === 35) {
          s += String.fromCharCode(parseInt(String.fromCharCode(b[this.pos + 1], b[this.pos + 2]), 16));
          this.pos += 3;
        } else s += String.fromCharCode(b[this.pos++]);
      }
      return new Name(s);
    }
    if (c === 40) return this.literalString();
    if (c === 60) {
      if (b[this.pos + 1] === 60) {
        this.pos += 2;
        return '<<';
      }
      return this.hexString();
    }
    if (c === 62 && b[this.pos + 1] === 62) {
      this.pos += 2;
      return '>>';
    }
    if (c === 91 || c === 93 || c === 123 || c === 125) {
      this.pos++;
      return String.fromCharCode(c);
    }
    let s = '';
    while (this.pos < b.length && !WS.has(b[this.pos]) && !DELIM.has(b[this.pos])) s += String.fromCharCode(b[this.pos++]);
    if (!s) {
      this.pos++;
      return this.token();
    }
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return parseFloat(s);
    if (s === 'true') return true;
    if (s === 'false') return false;
    if (s === 'null') return null;
    return new Op(s);
  }

  literalString() {
    const b = this.b;
    this.pos++;
    const out = [];
    let depth = 1;
    while (this.pos < b.length) {
      let c = b[this.pos++];
      if (c === 92) {
        c = b[this.pos++];
        const map = { 110: 10, 114: 13, 116: 9, 98: 8, 102: 12 };
        if (map[c] !== undefined) out.push(map[c]);
        else if (c >= 48 && c <= 55) {
          let v = c - 48;
          for (let k = 0; k < 2 && b[this.pos] >= 48 && b[this.pos] <= 55; k++) v = v * 8 + (b[this.pos++] - 48);
          out.push(v & 255);
        } else if (c === 13) {
          if (b[this.pos] === 10) this.pos++;
        } else if (c !== 10) out.push(c);
        continue;
      }
      if (c === 40) depth++;
      else if (c === 41 && --depth === 0) break;
      out.push(c);
    }
    return Uint8Array.from(out);
  }

  hexString() {
    const b = this.b;
    this.pos++;
    let hex = '';
    while (this.pos < b.length && b[this.pos] !== 62) {
      const ch = String.fromCharCode(b[this.pos++]);
      if (/[0-9a-fA-F]/.test(ch)) hex += ch;
    }
    this.pos++;
    if (hex.length % 2) hex += '0';
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
    return out;
  }

  // Objet complet (tableaux, dictionnaires et références « 12 0 R » regroupés)
  object(tok = this.token()) {
    if (tok === '[') {
      const arr = [];
      for (;;) {
        const t = this.token();
        if (t === ']' || t === null) break;
        arr.push(this.object(t));
      }
      return this.refs(arr);
    }
    if (tok === '<<') {
      const dict = {};
      for (;;) {
        const k = this.token();
        if (k === '>>' || k === null) break;
        if (!(k instanceof Name)) continue;
        const save = this.pos;
        const v = this.object();
        // référence « n g R »
        if (typeof v === 'number') {
          const p = this.pos;
          const g = this.token();
          const r = this.token();
          if (typeof g === 'number' && r instanceof Op && r.op === 'R') {
            dict[k.name] = new Ref(v, g);
            continue;
          }
          this.pos = p;
        }
        dict[k.name] = v;
        void save;
      }
      return dict;
    }
    return tok;
  }

  // Dans un tableau, « 12 0 R » arrive en trois jetons
  refs(arr) {
    const out = [];
    for (let i = 0; i < arr.length; i++) {
      if (typeof arr[i] === 'number' && typeof arr[i + 1] === 'number' && arr[i + 2] instanceof Op && arr[i + 2].op === 'R') {
        out.push(new Ref(arr[i], arr[i + 1]));
        i += 2;
      } else out.push(arr[i]);
    }
    return out;
  }
}

const latin1 = (bytes, from = 0, to = bytes.length) => {
  let s = '';
  for (let i = from; i < to; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, Math.min(to, i + 0x8000)));
  return s;
};

export class PdfDocument {
  constructor(bytes, inflate = zlibInflate) {
    this.b = bytes;
    this.inflate = inflate;
    this.objs = new Map(); // numéro → { dict/valeur, stream? }
  }

  static async open(buffer, inflate) {
    const doc = new PdfDocument(new Uint8Array(buffer), inflate);
    if (latin1(doc.b, 0, 1024).indexOf('%PDF') < 0) throw new Error(tr('Ce fichier n’est pas un PDF.'));
    await doc.scan();
    return doc;
  }

  // On repère chaque « n g obj » du fichier (plus robuste que la table xref, souvent abîmée)
  async scan() {
    const text = latin1(this.b);
    this.text = text;
    const re = /(\d+)\s+(\d+)\s+obj\b/g;
    let m;
    while ((m = re.exec(text))) {
      const lx = new Lexer(this.b, m.index + m[0].length);
      let value;
      try {
        value = lx.object();
      } catch {
        continue;
      }
      const entry = { value };
      lx.skipWs();
      if (text.startsWith('stream', lx.pos)) {
        let start = lx.pos + 6;
        if (this.b[start] === 13) start++;
        if (this.b[start] === 10) start++;
        let len = value && typeof value.Length === 'number' ? value.Length : -1;
        const endIdx = text.indexOf('endstream', start);
        if (len < 0 || start + len > this.b.length || (endIdx >= 0 && start + len > endIdx)) len = (endIdx < 0 ? this.b.length : endIdx) - start;
        entry.raw = this.b.subarray(start, start + len);
        entry.lazyLen = !(value && typeof value.Length === 'number');
        re.lastIndex = start + len;
      }
      this.objs.set(+m[1], entry);
    }
    // Objets rangés dans des flux d'objets (PDF 1.5+)
    for (const [, e] of [...this.objs]) {
      if (e.value?.Type instanceof Name && e.value.Type.name === 'ObjStm' && e.raw) {
        const data = await this.decode(e);
        const n = e.value.N;
        const first = e.value.First;
        const lx = new Lexer(data, 0);
        const heads = [];
        for (let i = 0; i < n; i++) heads.push([lx.token(), lx.token()]);
        for (const [num, off] of heads) {
          if (this.objs.has(num) && !this.objs.get(num).fromStm) continue;
          const l2 = new Lexer(data, first + off);
          this.objs.set(num, { value: l2.object(), fromStm: true });
        }
      }
    }
  }

  get(v) {
    let guard = 0;
    while (v instanceof Ref && guard++ < 32) v = this.objs.get(v.num)?.value;
    return v;
  }

  entry(ref) {
    return ref instanceof Ref ? this.objs.get(ref.num) : null;
  }

  async decode(e) {
    let data = e.raw;
    if (e.lazyLen) {
      // longueur indirecte : on la résout maintenant si elle est plus courte
      const len = this.get(e.value.Length);
      if (typeof len === 'number' && len <= data.length) data = data.subarray(0, len);
    }
    let filters = this.get(e.value.Filter);
    if (!filters) return data;
    if (!Array.isArray(filters)) filters = [filters];
    for (const f of filters.map((x) => this.get(x))) {
      const name = f?.name;
      if (name === 'FlateDecode' || name === 'Fl') {
        data = await this.inflate(data);
        const parms = this.get(e.value.DecodeParms);
        if (parms && this.get(parms.Predictor) >= 10) data = pngUnpredict(data, this.get(parms.Columns) || 1, this.get(parms.Colors) || 1, this.get(parms.BitsPerComponent) || 8);
      } else if (name === 'ASCIIHexDecode' || name === 'AHx') {
        data = new Lexer(Uint8Array.from([60, ...data, 62]), 0).hexString();
      } else if (name === 'ASCII85Decode' || name === 'A85') data = ascii85(data);
      else throw Object.assign(new Error(tr`Filtre PDF non pris en charge : ${name}`), { unsupported: true });
    }
    return data;
  }

  async stream(ref) {
    const e = this.entry(ref);
    return e?.raw ? this.decode(e) : new Uint8Array(0);
  }

  pages() {
    let root = null;
    // dictionnaire « trailer », ou flux xref qui en tient lieu
    const t = this.text.lastIndexOf('trailer');
    if (t >= 0) {
      const d = new Lexer(this.b, t + 7).object();
      root = this.get(d?.Root);
    }
    if (!root) {
      for (const [, e] of this.objs) if (e.value?.Type?.name === 'Catalog') root = e.value;
    }
    const out = [];
    const walk = (node, inherited, depth = 0) => {
      node = this.get(node);
      if (!node || depth > 50) return;
      const inh = { ...inherited };
      for (const k of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) if (node[k] !== undefined) inh[k] = node[k];
      if (node.Type?.name === 'Pages' || node.Kids) for (const k of this.get(node.Kids) || []) walk(k, inh, depth + 1);
      else out.push({ ...inh, Contents: node.Contents });
    };
    if (root) walk(root.Pages, {});
    return out;
  }
}

function pngUnpredict(data, columns, colors, bpc) {
  const bpp = Math.max(1, (colors * bpc) >> 3);
  const row = Math.ceil((columns * colors * bpc) / 8);
  const rows = Math.floor(data.length / (row + 1));
  const out = new Uint8Array(rows * row);
  for (let r = 0; r < rows; r++) {
    const type = data[r * (row + 1)];
    for (let i = 0; i < row; i++) {
      const x = data[r * (row + 1) + 1 + i];
      const a = i >= bpp ? out[r * row + i - bpp] : 0;
      const up = r ? out[(r - 1) * row + i] : 0;
      const ul = r && i >= bpp ? out[(r - 1) * row + i - bpp] : 0;
      let v = x;
      if (type === 1) v = x + a;
      else if (type === 2) v = x + up;
      else if (type === 3) v = x + ((a + up) >> 1);
      else if (type === 4) {
        const p = a + up - ul;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - ul);
        v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? up : ul);
      }
      out[r * row + i] = v & 255;
    }
  }
  return out;
}

function ascii85(data) {
  const out = [];
  let tuple = [];
  for (const c of data) {
    if (c === 126) break; // ~>
    if (WS.has(c)) continue;
    if (c === 122 && !tuple.length) {
      out.push(0, 0, 0, 0);
      continue;
    }
    tuple.push(c - 33);
    if (tuple.length === 5) {
      let v = 0;
      for (const d of tuple) v = v * 85 + d;
      out.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
      tuple = [];
    }
  }
  if (tuple.length) {
    const n = tuple.length;
    while (tuple.length < 5) tuple.push(84);
    let v = 0;
    for (const d of tuple) v = v * 85 + d;
    const bytes = [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
    out.push(...bytes.slice(0, n - 1));
  }
  return Uint8Array.from(out);
}

// --- Polices : codes → caractères Unicode et largeurs ---
function parseCMap(bytes) {
  const map = new Map();
  const text = latin1(bytes);
  const hex = (s) => parseInt(s, 16);
  const uni = (s) => {
    let r = '';
    for (let i = 0; i + 4 <= s.length; i += 4) r += String.fromCharCode(hex(s.substr(i, 4)));
    if (s.length === 2) r = String.fromCharCode(hex(s));
    return r;
  };
  let nbytes = 1;
  const cs = /begincodespacerange\s*<([0-9a-fA-F]+)>/.exec(text);
  if (cs) nbytes = cs[1].length / 2;
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g)) map.set(hex(m[1]), uni(m[2]));
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<([0-9a-fA-F]*)>|\[([^\]]*)\])/g)) {
      const lo = hex(m[1]);
      const hi = hex(m[2]);
      if (m[4] !== undefined) {
        const base = uni(m[4]);
        const last = base.charCodeAt(base.length - 1);
        for (let c = lo; c <= hi && c - lo < 65536; c++) map.set(c, base.slice(0, -1) + String.fromCharCode(last + c - lo));
      } else {
        const items = [...m[5].matchAll(/<([0-9a-fA-F]*)>/g)].map((x) => uni(x[1]));
        items.forEach((u, k) => map.set(lo + k, u));
      }
    }
  }
  return { map, nbytes };
}

// Quelques noms de glyphes courants (encodage /Differences)
const GLYPH_NAMES = {
  space: ' ', period: '.', comma: ',', numbersign: '#', ampersand: '&', question: '?', zero: '0', one: '1', two: '2', three: '3',
  four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', parenleft: '(', parenright: ')', hyphen: '-', equal: '=', plus: '+',
  colon: ':', semicolon: ';', slash: '/', bracketleft: '[', bracketright: ']', braceleft: '{', braceright: '}', bar: '|',
  quotesingle: "'", quotedbl: '"', greater: '>', less: '<', asterisk: '*', at: '@', percent: '%', dollar: '$',
};

async function loadFont(doc, ref) {
  const f = doc.get(ref) || {};
  const base = (doc.get(f.BaseFont)?.name || '').replace(/^[A-Z]{6}\+/, '');
  const font = { name: base, type: doc.get(f.Subtype)?.name, nbytes: 1, toUni: null, widths: null, first: 0, dw: 1000, cidWidths: null, diff: null, matrix: null };
  if (font.type === 'Type0') {
    font.nbytes = 2;
    const desc = doc.get(doc.get(f.DescendantFonts)?.[0]) || {};
    font.dw = doc.get(desc.DW) ?? 1000;
    const w = doc.get(desc.W);
    if (Array.isArray(w)) {
      font.cidWidths = new Map();
      for (let i = 0; i < w.length; ) {
        const a = doc.get(w[i]);
        const b = doc.get(w[i + 1]);
        if (Array.isArray(b)) {
          b.forEach((v, k) => font.cidWidths.set(a + k, doc.get(v)));
          i += 2;
        } else {
          const v = doc.get(w[i + 2]);
          for (let c = a; c <= b; c++) font.cidWidths.set(c, v);
          i += 3;
        }
      }
    }
    if (!font.name) font.name = (doc.get(desc.BaseFont)?.name || '').replace(/^[A-Z]{6}\+/, '');
  } else {
    font.first = doc.get(f.FirstChar) ?? 0;
    const w = doc.get(f.Widths);
    if (Array.isArray(w)) font.widths = w.map((x) => doc.get(x));
    const enc = doc.get(f.Encoding);
    if (enc && enc.Differences) {
      font.diff = new Map();
      let code = 0;
      for (const d of doc.get(enc.Differences)) {
        if (typeof d === 'number') code = d;
        else if (d instanceof Name) font.diff.set(code++, d.name);
      }
    }
    if (font.type === 'Type3') {
      font.matrix = (doc.get(f.FontMatrix) || [0.001, 0, 0, 0.001, 0, 0]).map((x) => doc.get(x));
      if (!font.name) font.name = doc.get(f.Name)?.name || 'Type3';
    }
  }
  if (f.ToUnicode) {
    try {
      const cm = parseCMap(await doc.stream(f.ToUnicode));
      font.toUni = cm.map;
    } catch {
      /* sans table Unicode : on garde les codes */
    }
  }
  return font;
}

// Codes 128 à 159 de l'encodage Windows (police sans table Unicode)
const WIN_ANSI = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';

function fontChar(font, code) {
  if (font.toUni?.has(code)) return font.toUni.get(code);
  if (font.diff?.has(code)) {
    const g = font.diff.get(code);
    if (GLYPH_NAMES[g]) return GLYPH_NAMES[g];
    if (/^uni[0-9A-F]{4}$/.test(g)) return String.fromCharCode(parseInt(g.slice(3), 16));
    if (/^[A-Za-z]$/.test(g)) return g;
  }
  if (font.nbytes === 1 && code >= 128 && code < 160) return WIN_ANSI[code - 128];
  return String.fromCharCode(code);
}

function glyphWidth(font, code) {
  let w;
  if (font.cidWidths) w = font.cidWidths.get(code) ?? font.dw;
  else if (font.widths) w = font.widths[code - font.first];
  if (w === undefined || w === null) w = font.nbytes === 2 ? font.dw : 500;
  if (font.matrix) return w * font.matrix[0];
  return w / 1000;
}

// --- Interprétation du contenu d'une page ---
const mul = (a, b) => [
  a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5],
];
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/**
 * Lit toutes les pages : [{ width, height, glyphs: [{ x, y, size, font, ch, code }],
 *   lines: [{ x1, y1, x2, y2, w }], fills: [{ x, y, w, h, pts }], curves: [{ x1, y1, x2, y2, minY, maxY }], images: n }]
 */
export async function readPdf(buffer, inflate) {
  const doc = await PdfDocument.open(buffer, inflate);
  const pages = [];
  for (const p of doc.pages()) pages.push(await readPage(doc, p));
  return pages;
}

async function readPage(doc, page) {
  const box = (doc.get(page.CropBox) || doc.get(page.MediaBox) || [0, 0, 595, 842]).map((v) => doc.get(v));
  const height = box[3] - box[1];
  const out = { width: box[2] - box[0], height, glyphs: [], lines: [], fills: [], curves: [], images: 0, imageArea: 0 };
  const flip = [1, 0, 0, -1, -box[0], box[3]]; // origine en haut à gauche
  let contents = doc.get(page.Contents);
  if (!Array.isArray(contents)) contents = [page.Contents];
  const parts = [];
  for (const c of contents) parts.push(await doc.stream(c));
  const all = new Uint8Array(parts.reduce((s, p) => s + p.length + 1, 0));
  let o = 0;
  for (const p of parts) {
    all.set(p, o);
    all[o + p.length] = 10;
    o += p.length + 1;
  }
  const fontCache = new Map();
  await runContent(doc, all, doc.get(page.Resources) || {}, flip, out, fontCache, 0);
  return out;
}

async function runContent(doc, bytes, resources, baseCtm, out, fontCache, depth) {
  if (depth > 8) return;
  const lx = new Lexer(bytes, 0);
  const stack = [];
  let gs = { ctm: baseCtm, lw: 1 };
  const gstack = [];
  let ts = { font: null, size: 1, tc: 0, tw: 0, th: 1, tl: 0, rise: 0 };
  let tm = [1, 0, 0, 1, 0, 0];
  let tlm = [1, 0, 0, 1, 0, 0];
  let path = []; // sous-chemins : [{ pts: [[x,y]], curve: bool, closed }]
  let cur = null;
  let pendingRect = [];
  const fonts = doc.get(resources.Font) || {};
  const xobjs = doc.get(resources.XObject) || {};

  const getFont = async (name) => {
    const ref = fonts[name];
    const key = ref instanceof Ref ? `r${ref.num}` : `n${name}${depth}`;
    if (!fontCache.has(key)) fontCache.set(key, await loadFont(doc, ref));
    return fontCache.get(key);
  };

  const showText = (str) => {
    const font = ts.font;
    if (!font || !(str instanceof Uint8Array)) return;
    for (let i = 0; i + font.nbytes <= str.length; i += font.nbytes) {
      const code = font.nbytes === 2 ? (str[i] << 8) | str[i + 1] : str[i];
      const trm = mul([ts.size * ts.th, 0, 0, ts.size, 0, ts.rise], mul(tm, gs.ctm));
      const [x, y] = apply(trm, 0, 0);
      const size = Math.hypot(trm[2], trm[3]);
      const ch = fontChar(font, code);
      out.glyphs.push({ x, y, size, font: font.name, ch, code });
      const w = glyphWidth(font, code);
      const adv = (w * ts.size + ts.tc + (code === 32 && font.nbytes === 1 ? ts.tw : 0)) * ts.th;
      tm = mul([1, 0, 0, 1, adv, 0], tm);
    }
  };

  const flushPath = (mode) => {
    // mode : 'S' trait, 'F' remplissage, 'B' les deux, 'n' rien
    if (mode !== 'n') {
      const scale = Math.hypot(gs.ctm[0], gs.ctm[1]) || 1;
      for (const sp of path) {
        const pts = sp.pts;
        if (pts.length < 2) continue;
        const xs = pts.map((p) => p[0]);
        const ys = pts.map((p) => p[1]);
        const minX = Math.min(...xs);
        const maxX = Math.max(...xs);
        const minY = Math.min(...ys);
        const maxY = Math.max(...ys);
        if (sp.curve) {
          out.curves.push({ x1: pts[0][0], y1: pts[0][1], x2: pts[pts.length - 1][0], y2: pts[pts.length - 1][1], minX, maxX, minY, maxY, fill: mode !== 'S' });
          continue;
        }
        if (mode === 'S' || mode === 'B') {
          for (let k = 0; k + 1 < pts.length; k++) out.lines.push({ x1: pts[k][0], y1: pts[k][1], x2: pts[k + 1][0], y2: pts[k + 1][1], w: gs.lw * scale });
          if (sp.closed) out.lines.push({ x1: pts[pts.length - 1][0], y1: pts[pts.length - 1][1], x2: pts[0][0], y2: pts[0][1], w: gs.lw * scale });
        }
        if (mode === 'F' || mode === 'B') out.fills.push({ x: minX, y: minY, w: maxX - minX, h: maxY - minY, pts: pts.length, rect: sp.rect || pts.length <= 5 });
      }
    }
    path = [];
    cur = null;
    void pendingRect;
  };

  for (;;) {
    const tok = lx.token();
    if (tok === null) break;
    if (tok === '[') {
      const arr = [];
      for (;;) {
        const t = lx.token();
        if (t === ']' || t === null) break;
        arr.push(t);
      }
      stack.push(arr);
      continue;
    }
    if (tok === '<<') {
      lx.pos -= 2;
      stack.push(lx.object());
      continue;
    }
    if (!(tok instanceof Op)) {
      stack.push(tok);
      continue;
    }
    const a = stack;
    const n = (k) => a[a.length - k];
    switch (tok.op) {
      case 'q':
        gstack.push({ ...gs });
        break;
      case 'Q':
        if (gstack.length) gs = gstack.pop();
        break;
      case 'cm':
        gs = { ...gs, ctm: mul(a.slice(-6), gs.ctm) };
        break;
      case 'w':
        gs = { ...gs, lw: n(1) };
        break;
      case 'm':
        cur = { pts: [apply(gs.ctm, n(2), n(1))], curve: false, closed: false };
        path.push(cur);
        break;
      case 'l':
        if (cur) cur.pts.push(apply(gs.ctm, n(2), n(1)));
        break;
      case 'c':
        if (cur) {
          cur.pts.push(apply(gs.ctm, n(6), n(5)), apply(gs.ctm, n(4), n(3)), apply(gs.ctm, n(2), n(1)));
          cur.curve = true;
        }
        break;
      case 'v':
      case 'y':
        if (cur) {
          cur.pts.push(apply(gs.ctm, n(4), n(3)), apply(gs.ctm, n(2), n(1)));
          cur.curve = true;
        }
        break;
      case 'h':
        if (cur) cur.closed = true;
        break;
      case 're': {
        const [x, y, w, h] = a.slice(-4);
        const pts = [apply(gs.ctm, x, y), apply(gs.ctm, x + w, y), apply(gs.ctm, x + w, y + h), apply(gs.ctm, x, y + h)];
        cur = { pts, curve: false, closed: true, rect: true };
        path.push(cur);
        break;
      }
      case 'S':
      case 's':
        flushPath('S');
        break;
      case 'f':
      case 'F':
      case 'f*':
        flushPath('F');
        break;
      case 'B':
      case 'B*':
      case 'b':
      case 'b*':
        flushPath('B');
        break;
      case 'n':
        flushPath('n');
        break;
      case 'BT':
        tm = [1, 0, 0, 1, 0, 0];
        tlm = [1, 0, 0, 1, 0, 0];
        break;
      case 'Tf':
        ts = { ...ts, font: await getFont(n(2)?.name), size: n(1) };
        break;
      case 'Tc':
        ts.tc = n(1);
        break;
      case 'Tw':
        ts.tw = n(1);
        break;
      case 'Tz':
        ts.th = n(1) / 100;
        break;
      case 'TL':
        ts.tl = n(1);
        break;
      case 'Ts':
        ts.rise = n(1);
        break;
      case 'Td':
        tlm = mul([1, 0, 0, 1, n(2), n(1)], tlm);
        tm = tlm;
        break;
      case 'TD':
        ts.tl = -n(1);
        tlm = mul([1, 0, 0, 1, n(2), n(1)], tlm);
        tm = tlm;
        break;
      case 'Tm':
        tlm = a.slice(-6);
        tm = tlm;
        break;
      case 'T*':
        tlm = mul([1, 0, 0, 1, 0, -ts.tl], tlm);
        tm = tlm;
        break;
      case 'Tj':
        showText(n(1));
        break;
      case "'":
        tlm = mul([1, 0, 0, 1, 0, -ts.tl], tlm);
        tm = tlm;
        showText(n(1));
        break;
      case '"':
        ts.tw = n(3);
        ts.tc = n(2);
        tlm = mul([1, 0, 0, 1, 0, -ts.tl], tlm);
        tm = tlm;
        showText(n(1));
        break;
      case 'TJ':
        for (const item of n(1) || []) {
          if (typeof item === 'number') tm = mul([1, 0, 0, 1, (-item / 1000) * ts.size * ts.th, 0], tm);
          else showText(item);
        }
        break;
      case 'Do': {
        const ref = xobjs[n(1)?.name];
        const x = doc.get(ref);
        const e = doc.entry(ref);
        if (x?.Subtype?.name === 'Form' && e) {
          const m = (doc.get(x.Matrix) || [1, 0, 0, 1, 0, 0]).map((v) => doc.get(v));
          const data = await doc.decode(e);
          await runContent(doc, data, doc.get(x.Resources) || resources, mul(m, gs.ctm), out, fontCache, depth + 1);
        } else if (x?.Subtype?.name === 'Image') {
          out.images++;
          const [x0, y0] = apply(gs.ctm, 0, 0);
          const [x1, y1] = apply(gs.ctm, 1, 1);
          out.imageArea += Math.abs((x1 - x0) * (y1 - y0));
        }
        break;
      }
      case 'BI': {
        // image en ligne : on saute jusqu'à « EI »
        const end = latin1(bytes, lx.pos, Math.min(bytes.length, lx.pos + 2e6)).search(/\sEI\s/);
        lx.pos = end < 0 ? bytes.length : lx.pos + end + 4;
        out.images++;
        break;
      }
      default:
        break;
    }
    stack.length = 0;
  }
}
