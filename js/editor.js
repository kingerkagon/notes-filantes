// Éditeur de notes (« piano roll ») : corriger une transcription ou un enregistrement.
// Le temps défile de gauche à droite, les hauteurs de bas en haut. Toucher une note la sélectionne ;
// la faire glisser la déplace (ou l'allonge par son bord droit). En mode « Ajouter », toucher un espace vide crée une note.

import { HAND_COLORS } from './renderer.js';
import { pcName } from './names.js';
import { splitHands, SPLIT_WEIGHTS, doubtPassages } from './hand-split.js';

const isBlack = (m) => [1, 3, 6, 8, 10].includes(((m % 12) + 12) % 12);
const KEYS_W = 46; // colonne du clavier à gauche
const RULER_H = 24; // règle des mesures en haut
const EDGE = 10; // zone (px) du bord droit d'une note qui sert à l'allonger
const MIN_LEN = 0.05;

export class NoteEditor {
  constructor(canvas, { onChange = () => {}, onSound = null } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onChange = onChange;
    this.onSound = onSound; // (midi, on) : faire entendre une note touchée
    this.notes = [];
    this.beats = null; // temps (s) de chaque noire, ou null
    this.num = 4; // temps par mesure
    this.phase = 0; // rang du premier temps fort dans beats
    this.selected = new Set();
    this.tool = 'select'; // 'select' | 'add'
    this.t0 = 0; // temps affiché au bord gauche
    this.pps = 120; // pixels par seconde
    this.top = 84; // note MIDI affichée tout en haut
    this.rowH = 14;
    this.playhead = null;
    this.edits = 0;
    this.undoStack = [];
    this.pointers = new Map();
    this.drag = null;
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e));
    canvas.addEventListener('pointercancel', (e) => this.up(e));
    canvas.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
  }

  load({ notes, beats = null, num = 4, phase = 0 }) {
    this.notes = notes.map((n) => ({
      midi: n.midi,
      start: n.start,
      end: n.end,
      velocity: n.velocity ?? 80,
      hand: n.hand === 'L' ? 'L' : 'R',
      ...(n.finger ? { finger: n.finger } : {}),
      ...(n.doubt ? { doubt: true } : {}), // main à vérifier
    }));
    this.beats = beats;
    this.num = num;
    this.phase = phase;
    this.selected.clear();
    this.undoStack = [];
    this.resize();
    this.fitPitch();
    this.t0 = Math.max(0, Math.min(...this.notes.map((n) => n.start), 0) - 0.5);
    this.draw();
  }

  get duration() {
    return this.notes.reduce((m, n) => Math.max(m, n.end), 0);
  }

  // --- Annulation ---
  snapshot() {
    this.edits++; // compteur de modifications (pour savoir s'il reste quelque chose à enregistrer)
    this.undoStack.push(JSON.stringify({ notes: this.notes, beats: this.beats, num: this.num, phase: this.phase }));
    if (this.undoStack.length > 60) this.undoStack.shift();
  }
  undo() {
    const s = this.undoStack.pop();
    if (!s) return false;
    this.edits++;
    Object.assign(this, JSON.parse(s));
    this.selected.clear();
    this.changed();
    return true;
  }
  changed() {
    this.notes.sort((a, b) => a.start - b.start || a.midi - b.midi);
    this.draw();
    this.onChange();
  }

  // --- Vue ---
  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const r = this.canvas.getBoundingClientRect();
    this.w = Math.max(1, r.width);
    this.h = Math.max(1, r.height);
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  fitPitch() {
    let lo = 127;
    let hi = 0;
    for (const n of this.notes) {
      lo = Math.min(lo, n.midi);
      hi = Math.max(hi, n.midi);
    }
    if (lo > hi) [lo, hi] = [48, 72];
    lo = Math.max(21, lo - 3);
    hi = Math.min(108, hi + 3);
    const rows = hi - lo + 1;
    this.rowH = Math.max(7, Math.min(22, (this.h - RULER_H) / rows));
    this.top = hi;
    // Si tout ne tient pas, on centre sur les notes
    const visible = Math.floor((this.h - RULER_H) / this.rowH);
    if (visible < rows) this.top = Math.min(108, Math.round((lo + hi) / 2 + visible / 2));
  }
  zoom(factor, cx = (this.w + KEYS_W) / 2) {
    const t = this.timeAt(cx);
    this.pps = Math.max(15, Math.min(900, this.pps * factor));
    this.t0 = Math.max(-1, t - (cx - KEYS_W) / this.pps);
    this.draw();
  }
  scrollTo(t) {
    this.t0 = Math.max(-1, t);
    this.draw();
  }

  xAt(t) {
    return KEYS_W + (t - this.t0) * this.pps;
  }
  timeAt(x) {
    return this.t0 + (x - KEYS_W) / this.pps;
  }
  yAt(midi) {
    return RULER_H + (this.top - midi) * this.rowH;
  }
  pitchAt(y) {
    return this.top - Math.floor((y - RULER_H) / this.rowH);
  }

  // --- Grille : alignement sur les doubles croches quand les temps sont connus ---
  beatPos(t) {
    const b = this.beats;
    if (!b || b.length < 2) return null;
    if (t <= b[0]) return (t - b[0]) / (b[1] - b[0]);
    let lo = 0;
    let hi = b.length - 1;
    if (t >= b[hi]) return hi + (t - b[hi]) / (b[hi] - b[hi - 1]);
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (b[mid] <= t) lo = mid;
      else hi = mid;
    }
    return lo + (t - b[lo]) / (b[lo + 1] - b[lo]);
  }
  timeOfBeat(p) {
    const b = this.beats;
    const i = Math.max(0, Math.min(b.length - 2, Math.floor(p)));
    return b[i] + (p - i) * (b[i + 1] - b[i]);
  }
  snap(t) {
    const p = this.beatPos(t);
    if (p === null) return Math.round(t * 20) / 20;
    return this.timeOfBeat(Math.round(p * 4) / 4);
  }
  defaultLength(t) {
    const p = this.beatPos(t);
    return p === null ? 0.4 : this.timeOfBeat(p + 1) - this.timeOfBeat(p);
  }

  // --- Recherche ---
  noteAt(x, y) {
    const midi = this.pitchAt(y);
    const t = this.timeAt(x);
    const tol = 4 / this.pps;
    let found = null;
    for (const n of this.notes) {
      if (n.midi !== midi) continue;
      if (t >= n.start - tol && t <= Math.max(n.end, n.start + 8 / this.pps) + tol) found = n;
    }
    return found;
  }

  // --- Actions ---
  deleteSelected() {
    if (!this.selected.size) return 0;
    this.snapshot();
    const n = this.selected.size;
    this.notes = this.notes.filter((x) => !this.selected.has(x));
    this.selected.clear();
    this.changed();
    return n;
  }
  setHand(hand) {
    if (!this.selected.size) return;
    this.snapshot();
    for (const n of this.selected) this.choose(n, hand);
    this.changed();
  }
  // Main choisie par l'utilisateur : plus de doute, et la répartition automatique la respecte
  choose(n, hand) {
    if (n.hand !== hand) delete n.finger; // le doigté valait pour l'autre main
    n.hand = hand;
    n.sure = true;
    delete n.doubt;
  }
  // --- Passages dont les mains sont à vérifier ---
  get passages() {
    return doubtPassages(this.notes);
  }
  // Montre un passage : ses notes douteuses sont sélectionnées
  showPassage(p) {
    this.selected = new Set(p.notes);
    const span = p.end - p.start;
    const width = this.w - KEYS_W;
    if (span * this.pps > width * 0.8) this.pps = Math.max(15, (width * 0.8) / span);
    this.t0 = Math.max(-1, (p.start + p.end) / 2 - width / this.pps / 2);
    this.draw();
    this.onChange();
  }
  // swap : inverse la main des notes douteuses du passage ; sinon, les mains proposées sont bonnes
  settlePassage(p, swap = false) {
    this.snapshot();
    for (const n of p.notes) this.choose(n, swap ? (n.hand === 'R' ? 'L' : 'R') : n.hand);
    this.changed();
  }
  transpose(semis) {
    if (!this.selected.size) return;
    this.snapshot();
    for (const n of this.selected) n.midi = Math.max(21, Math.min(108, n.midi + semis));
    this.changed();
  }
  splitHands(split) {
    this.snapshot();
    for (const n of this.notes) {
      n.hand = n.midi >= split ? 'R' : 'L';
      delete n.doubt;
      delete n.sure;
    }
    this.changed();
  }
  // Mains calculées d'après le jeu le plus facile (les notes sélectionnées ou déjà choisies gardent leur main)
  autoHands() {
    this.snapshot();
    const keep = this.selected;
    const all = this.notes.map((n) => ({ midi: n.midi, start: n.start, end: n.end, hand: keep.has(n) || n.sure ? n.hand : null, from: n }));
    const doubts = new Set();
    for (const [n, hand] of splitHands(all, SPLIT_WEIGHTS, doubts)) {
      if (n.from.hand !== hand) delete n.from.finger;
      n.from.hand = hand;
      if (doubts.has(n)) n.from.doubt = true;
      else delete n.from.doubt;
    }
    this.changed();
  }
  weakCount(threshold) {
    return this.notes.filter((n) => n.velocity < threshold || n.end - n.start < 0.07).length;
  }
  removeWeak(threshold) {
    const before = this.notes.length;
    if (!this.weakCount(threshold)) return 0;
    this.snapshot();
    this.notes = this.notes.filter((n) => !(n.velocity < threshold || n.end - n.start < 0.07));
    this.selected.clear();
    this.changed();
    return before - this.notes.length;
  }
  selectAll() {
    this.selected = new Set(this.notes);
    this.draw();
  }
  setTiming({ beats, num, phase }) {
    this.snapshot();
    if (beats !== undefined) this.beats = beats;
    if (num !== undefined) this.num = num;
    if (phase !== undefined) this.phase = phase;
    this.changed();
  }

  // --- Pointeur ---
  local(e) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  down(e) {
    this.canvas.setPointerCapture(e.pointerId);
    const p = this.local(e);
    this.pointers.set(e.pointerId, p);
    if (this.pointers.size === 2) {
      // Deux doigts : zoom horizontal
      const [a, b] = [...this.pointers.values()];
      this.drag = { kind: 'pinch', dist: Math.abs(a.x - b.x) || 1, pps: this.pps, center: (a.x + b.x) / 2, t: this.timeAt((a.x + b.x) / 2) };
      return;
    }
    if (p.x < KEYS_W && p.y > RULER_H) {
      // Colonne du clavier : faire entendre la note
      const m = this.pitchAt(p.y);
      this.onSound?.(m, true);
      this.drag = { kind: 'key', midi: m };
      return;
    }
    const hit = p.y > RULER_H ? this.noteAt(p.x, p.y) : null;
    if (hit) {
      if (e.shiftKey || e.ctrlKey) {
        if (this.selected.has(hit)) this.selected.delete(hit);
        else this.selected.add(hit);
      } else if (!this.selected.has(hit)) this.selected = new Set([hit]);
      const resize = this.selected.size === 1 && p.x >= this.xAt(hit.end) - EDGE;
      this.drag = {
        kind: resize ? 'resize' : 'move',
        note: hit,
        x: p.x,
        y: p.y,
        moved: false,
        orig: [...this.selected].map((n) => ({ n, start: n.start, end: n.end, midi: n.midi })),
      };
      this.onSound?.(hit.midi, true);
      this.draw();
      return;
    }
    if (this.tool === 'add' && p.y > RULER_H && p.x > KEYS_W) {
      this.snapshot();
      const start = this.snap(this.timeAt(p.x));
      const midi = this.pitchAt(p.y);
      const n = { midi, start, end: start + this.defaultLength(start) * 0.95, velocity: 80, hand: midi >= 60 ? 'R' : 'L' };
      this.notes.push(n);
      this.selected = new Set([n]);
      this.onSound?.(midi, true);
      this.drag = { kind: 'resize', note: n, x: p.x, y: p.y, moved: true, created: true, orig: [{ n, start: n.start, end: n.end, midi }] };
      this.draw();
      return;
    }
    this.drag = { kind: 'pan', x: p.x, y: p.y, t0: this.t0, top: this.top, moved: false };
  }
  move(e) {
    if (!this.pointers.has(e.pointerId)) return;
    const p = this.local(e);
    this.pointers.set(e.pointerId, p);
    const d = this.drag;
    if (!d) return;
    if (d.kind === 'pinch' && this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      const dist = Math.abs(a.x - b.x) || 1;
      this.pps = Math.max(15, Math.min(900, d.pps * (dist / d.dist)));
      this.t0 = d.t - (d.center - KEYS_W) / this.pps;
      this.draw();
      return;
    }
    const dx = p.x - d.x;
    const dy = p.y - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 6) return;
    if (d.kind === 'pan') {
      d.moved = true;
      this.t0 = Math.max(-1, d.t0 - dx / this.pps);
      this.top = Math.max(30, Math.min(108, d.top + Math.round(dy / this.rowH)));
      this.draw();
      return;
    }
    if (d.kind === 'move' || d.kind === 'resize') {
      if (!d.moved && !d.created) this.snapshot();
      d.moved = true;
      if (d.kind === 'resize') {
        const o = d.orig[0];
        const end = this.snap(o.end + dx / this.pps);
        d.note.end = Math.max(o.start + MIN_LEN, end > o.start + MIN_LEN ? end - 0.02 : o.end + dx / this.pps);
      } else {
        const first = d.orig.find((o) => o.n === d.note);
        const newStart = this.snap(first.start + dx / this.pps);
        const shift = newStart - first.start;
        const semis = -Math.round(dy / this.rowH);
        for (const o of d.orig) {
          o.n.start = Math.max(0, o.start + shift);
          o.n.end = o.n.start + (o.end - o.start);
          o.n.midi = Math.max(21, Math.min(108, o.midi + semis));
        }
        if (semis !== d.semis) {
          if (d.semis !== undefined) this.onSound?.(d.note.midi - semis + d.semis, false);
          d.semis = semis;
        }
      }
      this.draw();
    }
  }
  up(e) {
    this.pointers.delete(e.pointerId);
    const d = this.drag;
    if (!d) return;
    if (d.kind === 'pinch') {
      if (this.pointers.size === 0) this.drag = null;
      return;
    }
    this.drag = null;
    if (d.kind === 'key') {
      this.onSound?.(d.midi, false);
      return;
    }
    if (d.note) this.onSound?.(d.note.midi, false);
    if (d.kind === 'pan' && !d.moved) {
      this.selected.clear();
      this.draw();
      this.onChange();
      return;
    }
    if (d.moved) this.changed();
    else this.onChange();
  }
  wheel(e) {
    e.preventDefault();
    if (e.ctrlKey) this.zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, this.local(e).x);
    else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) this.scrollTo(this.t0 + (e.deltaX || e.deltaY) / this.pps);
    else {
      this.top = Math.max(30, Math.min(108, this.top - Math.sign(e.deltaY) * 2));
      this.draw();
    }
  }

  // --- Dessin ---
  draw() {
    const { ctx, w, h } = this;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#0b0d18';
    ctx.fillRect(0, 0, w, h);
    const rows = Math.ceil((h - RULER_H) / this.rowH) + 1;
    // Lignes des touches noires
    for (let i = 0; i < rows; i++) {
      const m = this.top - i;
      const y = this.yAt(m);
      if (isBlack(m)) {
        ctx.fillStyle = 'rgba(255,255,255,0.025)';
        ctx.fillRect(KEYS_W, y, w - KEYS_W, this.rowH);
      }
      if (((m % 12) + 12) % 12 === 0) {
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.fillRect(KEYS_W, y + this.rowH - 1, w - KEYS_W, 1);
      }
    }
    this.drawGrid();
    // Notes
    for (const n of this.notes) {
      const x1 = this.xAt(n.start);
      const x2 = this.xAt(Math.max(n.end, n.start + MIN_LEN));
      if (x2 < KEYS_W || x1 > w) continue;
      const y = this.yAt(n.midi);
      if (y + this.rowH < RULER_H || y > h) continue;
      const c = HAND_COLORS[n.hand] || HAND_COLORS.R;
      const sel = this.selected.has(n);
      ctx.globalAlpha = 0.45 + 0.55 * Math.min(1, n.velocity / 100);
      ctx.fillStyle = c.bottom;
      const r = Math.min(4, this.rowH / 3);
      roundRect(ctx, Math.max(KEYS_W, x1), y + 1, Math.max(3, x2 - Math.max(KEYS_W, x1)), this.rowH - 2, r);
      ctx.fill();
      ctx.globalAlpha = 1;
      if (n.doubt) {
        // Main à vérifier : contour blanc en pointillé
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        roundRect(ctx, Math.max(KEYS_W, x1), y + 1, Math.max(3, x2 - Math.max(KEYS_W, x1)), this.rowH - 2, r);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (sel) {
        ctx.strokeStyle = '#FFD60A';
        ctx.lineWidth = 2;
        roundRect(ctx, Math.max(KEYS_W, x1), y + 1, Math.max(3, x2 - Math.max(KEYS_W, x1)), this.rowH - 2, r);
        ctx.stroke();
        // Poignée pour allonger
        ctx.fillStyle = '#FFD60A';
        ctx.fillRect(x2 - 3, y + 3, 2, this.rowH - 6);
      }
      if (this.rowH >= 13 && x2 - x1 > 26) {
        ctx.fillStyle = 'rgba(255,255,255,0.9)';
        ctx.font = `600 ${Math.min(11, this.rowH - 4)}px system-ui, sans-serif`;
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        ctx.fillText(pcName(n.midi), Math.max(KEYS_W, x1) + 4, y + this.rowH / 2);
      }
    }
    if (this.playhead !== null) {
      const x = this.xAt(this.playhead);
      if (x >= KEYS_W && x <= w) {
        ctx.fillStyle = '#FF453A';
        ctx.fillRect(x - 1, RULER_H, 2, h - RULER_H);
      }
    }
    this.drawKeys();
  }
  drawGrid() {
    const { ctx, w, h } = this;
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    ctx.fillRect(KEYS_W, 0, w - KEYS_W, RULER_H);
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const tEnd = this.timeAt(w);
    if (this.beats && this.beats.length >= 2) {
      const b = this.beats;
      const p0 = Math.floor(this.beatPos(this.t0) ?? 0) - 1;
      const p1 = Math.ceil(this.beatPos(tEnd) ?? 0) + 1;
      for (let i = p0; i <= p1; i++) {
        const t = i < 0 ? b[0] + i * (b[1] - b[0]) : i >= b.length ? b[b.length - 1] + (i - b.length + 1) * (b[b.length - 1] - b[b.length - 2]) : b[i];
        const x = this.xAt(t);
        if (x < KEYS_W || x > w) continue;
        const rel = i - this.phase;
        const down = ((rel % this.num) + this.num) % this.num === 0;
        ctx.fillStyle = down ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.08)';
        ctx.fillRect(Math.round(x), RULER_H, 1, h - RULER_H);
        if (down) {
          const bar = Math.floor(rel / this.num) + 1;
          if (bar >= 1) {
            ctx.fillStyle = 'rgba(255,255,255,0.75)';
            ctx.fillText(String(bar), x + 4, RULER_H / 2);
          }
        }
      }
    } else {
      // Sans tempo : un repère par seconde
      for (let s = Math.floor(this.t0); s <= tEnd; s++) {
        const x = this.xAt(s);
        if (x < KEYS_W) continue;
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.fillRect(Math.round(x), RULER_H, 1, h - RULER_H);
        ctx.fillStyle = 'rgba(255,255,255,0.6)';
        ctx.fillText(`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`, x + 4, RULER_H / 2);
      }
    }
  }
  drawKeys() {
    const { ctx, h } = this;
    ctx.fillStyle = '#111';
    ctx.fillRect(0, 0, KEYS_W, h);
    const rows = Math.ceil((h - RULER_H) / this.rowH) + 1;
    for (let i = 0; i < rows; i++) {
      const m = this.top - i;
      const y = this.yAt(m);
      ctx.fillStyle = isBlack(m) ? '#2a2a2e' : '#f2f0ea';
      ctx.fillRect(0, y, KEYS_W - 2, this.rowH - 1);
      if (((m % 12) + 12) % 12 === 0 && this.rowH >= 9) {
        ctx.fillStyle = '#555';
        ctx.font = `600 ${Math.min(10, this.rowH - 2)}px system-ui, sans-serif`;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(`Do${Math.floor(m / 12) - 2}`, KEYS_W - 5, y + this.rowH / 2);
      }
    }
    ctx.fillStyle = '#0b0d18';
    ctx.fillRect(0, 0, KEYS_W, RULER_H);
  }
}

function roundRect(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
