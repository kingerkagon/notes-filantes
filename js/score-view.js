// Affichage de la partition défilante (grande portée), synchronisée avec la lecture.
import { secAt, beatAt, keyAt, keySignatureSteps } from './score.js';
import { spelledLabel } from './names.js';
import {
  STAFF, stepY, drawStaff, drawLedgers, drawHead, headRx, drawStem, drawFlags, drawBeam,
  drawAccidental, accidentalWidth, drawDot, drawRest, drawClef, drawKeySignature, drawTimeSignature,
} from './notation.js';

const FONT = '-apple-system, "SF Pro Text", "Segoe UI Variable Text", system-ui, sans-serif';
const INK = '#1d1d1f';
const PAPER = '#fbfaf7';
const MUTED = '#a1a1a6';
export const SCORE_COLORS = { R: '#0a6fe0', L: '#e2571c', A: '#8e8e93' };
const COLORS = SCORE_COLORS;
const HIT = '#1f9d4c';
const MISS = '#e5362c';
const FLAG_COUNT = { 8: 1, 16: 2, 32: 3 };
const SELECTED = '#bf5af2';
// Carte des erreurs : de l'orange (quelques erreurs) au rouge (beaucoup)
export function heatColor(level) {
  const l = Math.max(0, Math.min(1, level));
  return `rgb(${Math.round(245 - 16 * l)},${Math.round(160 - 120 * l)},${Math.round(20 + 16 * l)})`;
}

/**
 * Place occupée hors des portées, en interlignes : { above } au-dessus de la portée de sol, { below } sous celle de fa.
 * Compte les têtes, hampes, ligatures, crochets, liaisons, triolets et doigtés (chiffres de 9 px au moins),
 * entre les temps `from` et `to`.
 */
export function staffReach(score, sp, from = -Infinity, to = Infinity) {
  const digit = Math.max(1.05, 9 / sp);
  let above = 0;
  let below = 0;
  for (const clef of ['treble', 'bass']) {
    for (const it of score.staffs[clef]) {
      if (it.kind !== 'chord' || it.beat < from - 1e-6 || it.beat >= to - 1e-6) continue;
      // Hauteurs comptées vers le bas depuis la ligne du haut de cette portée
      const ys = it.heads.map((h) => (STAFF[clef].top - h.step) / 2);
      const high = Math.min(...ys);
      const low = Math.max(...ys);
      let y0 = high - 0.6;
      let y1 = low + 0.6;
      const stem = (it.beam ? 4 : 3.6) + (it.value.triplet ? 2 : 0);
      if (it.stem === 'up') y0 = high - stem;
      else if (it.stem === 'down') y1 = low + stem;
      if (it.heads.some((h) => h.tieTo)) {
        if (it.stem === 'up') y1 = Math.max(y1, low + 1.9);
        else y0 = Math.min(y0, high - 1.9);
      }
      const fingers = it.heads.filter((h) => h.note?.finger && !h.tied).length;
      if (fingers) {
        const room = 1.1 + (fingers - 1) * digit * 0.95 + digit * 0.55;
        if (it.stem === 'up') y1 = Math.max(y1, Math.max(low, 4) + room);
        else y0 = Math.min(y0, Math.min(high, 0) - room);
      }
      // La portée de fa commence 11 interlignes sous celle de sol
      const shift = clef === 'treble' ? 0 : 11;
      above = Math.max(above, -(y0 + shift));
      below = Math.max(below, y1 + shift - 15);
    }
  }
  return { above, below };
}

export class ScoreView {
  constructor(canvas) {
    this.stretch = 1; // espacement des notes choisi en pinçant l'écran
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.score = null;
    this.showNames = false;
    this.showFingers = true;
    this.resize();
  }

  setScore(score) {
    this.score = score;
    if (!score) return;
    // Liste de tous les éléments triés, liens de liaison et groupes de ligature
    const items = [];
    for (const clef of ['treble', 'bass']) for (const it of score.staffs[clef]) items.push({ clef, it });
    items.sort((a, b) => a.it.beat - b.it.beat);
    this.items = items;
    this.beams = new Map();
    for (const { clef, it } of items) {
      if (it.beam) {
        if (!this.beams.has(it.beam)) this.beams.set(it.beam, { clef, chords: [] });
        this.beams.get(it.beam).chords.push(it);
      }
    }
    for (const clef of ['treble', 'bass']) {
      const pending = new Map();
      for (const it of score.staffs[clef]) {
        if (it.kind !== 'chord') continue;
        for (const h of it.heads) {
          if (h.tied && pending.has(h.midi)) {
            const from = pending.get(h.midi);
            from.head.tieTo = { chord: it, head: h };
            pending.delete(h.midi);
          }
          if (h.tieNext) pending.set(h.midi, { chord: it, head: h });
        }
      }
    }
    // Place nécessaire avant le premier élément de chaque mesure (altérations), en interlignes
    const starts = new Map();
    for (const { it } of items) {
      const key = it.bar;
      if (Math.abs(it.beat - score.bars[it.bar].beat) > 1e-3) continue;
      let ext = it.kind === 'rest' ? 0.7 : 0.66;
      if (it.kind === 'chord') {
        const accs = it.heads.filter((h) => h.accidental !== null).length;
        if (accs) ext += 0.25 + 1.1 + Math.min(2, accs - 1) * 1.25;
        if (it.stem === 'down' && it.heads.some((h, i) => i && Math.abs(h.step - it.heads[i - 1].step) === 1)) ext += 1.25;
      }
      starts.set(key, Math.max(starts.get(key) || 0, ext));
    }
    score.bars.forEach((bar, i) => (bar.lead = Math.max(1.5, (starts.get(i) || 0) + 0.55)));
    this.layout();
  }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = this.canvas.getBoundingClientRect();
    this.w = Math.max(1, rect.width);
    this.h = Math.max(1, rect.height);
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.layout();
  }

  layout() {
    // Hauteur : 4,5 interlignes de marge + portée de sol + 7 + portée de fa + 4 ;
    // davantage de marge si des notes très aiguës ou très graves en sortent
    const size = (units) => Math.max(4.4, Math.min(13, this.h / units, this.w / 60));
    let above = 4.5;
    let units = 23.5;
    let sp = size(units);
    // Deux passes : les doigtés prennent relativement plus de place quand les notes rapetissent
    for (let pass = 0; pass < 2 && this.score; pass++) {
      const reach = staffReach(this.score, sp);
      above = Math.max(4.5, reach.above + 0.3);
      units = above + 15 + Math.max(4, reach.below + 0.3);
      sp = size(units);
    }
    this.sp = sp;
    const top = (this.h - sp * units) / 2;
    this.trebleTop = top + sp * above;
    this.bassTop = this.trebleTop + sp * 4 + sp * 7;
    this.headerW = sp * 11.5;
    this.cursorX = Math.min(this.w * 0.3, this.headerW + sp * 8);
    // Espacement proportionnel : au moins ~3,4 interlignes entre les notes rapprochées les plus courantes
    const minDur = this.score ? this.score.pxBeat : 0.5;
    this.pxBeat = Math.max(sp * 5, Math.min(sp * 26, (sp * 3.4) / minDur)) * this.stretch;
  }

  topOf(clef) {
    return clef === 'treble' ? this.trebleTop : this.bassTop;
  }

  // Temps musical correspondant à un point de l'écran (pour se déplacer en touchant la partition)
  beatAtX(x, nowSec) {
    if (!this.score) return null;
    return beatAt(this.score.meta, nowSec) + (x - this.cursorX) / this.pxBeat;
  }

  // Instant atteint en tirant la partition de dx pixels depuis l'instant t0 (vers la gauche : on avance)
  timeAtDrag(dx, t0) {
    if (!this.score) return t0;
    const { meta } = this.score;
    return secAt(meta, beatAt(meta, t0) - dx / this.pxBeat);
  }

  barAtX(x, nowSec) {
    const b = this.beatAtX(x, nowSec);
    if (b === null) return null;
    const bars = this.score.bars;
    let found = bars[0];
    for (const bar of bars) if (bar.beat <= b + 1e-6) found = bar;
    return { ...found, sec: secAt(this.score.meta, found.beat) };
  }

  /**
   * @param s { time, expected: Map(midi → main), isPracticed(note), waiting, loop: {a, b} | null }
   */
  draw(s) {
    const { ctx, w, h, sp } = this;
    ctx.clearRect(0, 0, w, h);
    // Papier
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, w, h);
    if (!this.score) return;

    const score = this.score;
    const now = beatAt(score.meta, s.time);
    this.now = now;
    const X = (beat) => this.cursorX + (beat - now) * this.pxBeat;
    const from = now - (this.cursorX - this.headerW) / this.pxBeat - 1;
    const to = now + (w - this.cursorX) / this.pxBeat + 0.5;

    // Boucle A → B : zone surlignée
    if (s.loop) {
      const xa = Math.max(this.headerW, X(beatAt(score.meta, s.loop.a)));
      const xb = Math.min(w, X(beatAt(score.meta, s.loop.b)));
      if (xb > xa) {
        ctx.fillStyle = 'rgba(255,204,0,0.16)';
        ctx.fillRect(xa, this.trebleTop - sp * 3, xb - xa, this.bassTop + sp * 7 - this.trebleTop);
      }
    }

    for (const clef of ['treble', 'bass']) drawStaff(ctx, 0, w, this.topOf(clef), sp, INK);

    // Barres de mesure et numéros
    ctx.save();
    ctx.beginPath();
    ctx.rect(this.headerW, 0, w - this.headerW, h);
    ctx.clip();
    const lineW = Math.max(1, sp * 0.13);
    score.bars.forEach((bar, i) => {
      if (bar.beat < from - 8 || bar.beat > to) return;
      const x = X(bar.beat) - sp * bar.lead;
      if (i > 0 || !bar.pickup) {
        if (i > 0) {
          ctx.fillStyle = INK;
          ctx.fillRect(x - lineW / 2, this.trebleTop, lineW, this.bassTop + sp * 4 - this.trebleTop);
        }
        const number = score.bars[0].pickup ? i : i + 1;
        ctx.fillStyle = MUTED;
        ctx.font = `italic 600 ${sp * 1.15}px Georgia, serif`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(String(number), x + sp * 0.2, this.trebleTop - sp * 1.6);
      }
    });
    // Fin du morceau : double barre
    const lastBar = score.bars[score.bars.length - 1];
    const endX = X(lastBar.beat + lastBar.len) - sp * 1.1;
    if (endX < w) {
      ctx.fillStyle = INK;
      ctx.fillRect(endX - sp * 0.7, this.trebleTop, lineW, this.bassTop + sp * 4 - this.trebleTop);
      ctx.fillRect(endX - sp * 0.35, this.trebleTop, sp * 0.4, this.bassTop + sp * 4 - this.trebleTop);
    }
    // Changements d'armure en cours de morceau
    for (const k of score.keys.slice(1)) {
      if (k.beat < from || k.beat > to) continue;
      const x = X(k.beat) - sp * 1.1;
      ctx.fillStyle = INK;
      ctx.fillRect(x - sp * 0.5, this.trebleTop, lineW, this.bassTop + sp * 4 - this.trebleTop);
      ctx.fillRect(x - lineW / 2 - sp * 0.15, this.trebleTop, lineW, this.bassTop + sp * 4 - this.trebleTop);
      const prev = keyAt(score.meta, k.beat - 0.02);
      for (const clef of ['treble', 'bass']) {
        const top = this.topOf(clef);
        const steps = keySignatureSteps(k.sf === 0 ? prev : k.sf, clef); // retour en do : bécarres
        const alter = k.sf === 0 ? 0 : k.sf > 0 ? 1 : -1;
        const wKey = steps.length * (accidentalWidth(alter, sp) + sp * 0.15);
        ctx.fillStyle = 'rgba(251,250,247,0.92)';
        ctx.fillRect(x - wKey - sp * 0.9, top - sp * 1.5, wKey + sp * 0.3, sp * 7);
        drawKeySignature(ctx, x - wKey - sp * 0.7, steps, alter, clef, top, sp, INK);
      }
    }

    // Notes et silences visibles
    const items = this.items;
    let i = lowerBound(items, from - 8);
    const visibleBeams = new Set();
    for (; i < items.length && items[i].it.beat <= to; i++) {
      const { clef, it } = items[i];
      if (it.beat + (it.value?.beats || 0) < from - 0.5 && !it.beam) continue;
      if (it.kind === 'rest') this.drawRestItem(it, clef, X, s);
      else {
        this.drawChord(it, clef, X, s);
        if (it.beam) visibleBeams.add(it.beam);
      }
    }
    for (const id of visibleBeams) this.drawBeamGroup(this.beams.get(id), X, s);

    // Nuances écrites (partitions MusicXML), entre les deux portées comme au piano
    const marks = score.meta.dynamics || [];
    if (marks.length) {
      ctx.fillStyle = INK;
      ctx.font = `italic 700 ${sp * 1.9}px Georgia, "Times New Roman", serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const y = (this.trebleTop + sp * 4 + this.bassTop) / 2 + sp * 0.3;
      for (const d of marks) {
        if (d.beat < from - 2 || d.beat > to) continue;
        ctx.fillText(d.mark, X(d.beat) - sp * 0.8, y);
      }
    }
    ctx.restore();

    // Curseur de lecture
    const c = s.waiting ? '255,159,10' : '94,92,230';
    const g = ctx.createLinearGradient(this.cursorX - sp * 1.6, 0, this.cursorX + sp * 0.4, 0);
    g.addColorStop(0, `rgba(${c},0)`);
    g.addColorStop(1, `rgba(${c},0.14)`);
    ctx.fillStyle = g;
    ctx.fillRect(this.cursorX - sp * 1.6, this.trebleTop - sp * 3, sp * 2, this.bassTop + sp * 7 - this.trebleTop);
    ctx.fillStyle = `rgba(${c},0.85)`;
    ctx.fillRect(this.cursorX + sp * 0.4 - 1, this.trebleTop - sp * 3, 2, this.bassTop + sp * 7 - this.trebleTop);

    this.drawHeader(now);
  }

  // Clés, armure et chiffrage, fixes à gauche
  drawHeader(now) {
    const { ctx, sp, h } = this;
    const score = this.score;
    const fade = ctx.createLinearGradient(this.headerW - sp * 0.5, 0, this.headerW + sp * 3, 0);
    fade.addColorStop(0, PAPER);
    fade.addColorStop(1, 'rgba(251,250,247,0)');
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, this.headerW - sp * 0.5, h);
    ctx.fillStyle = fade;
    ctx.fillRect(this.headerW - sp * 0.5, 0, sp * 3.5, h);
    for (const clef of ['treble', 'bass']) drawStaff(ctx, 0, this.headerW - sp * 0.5, this.topOf(clef), sp, INK);

    // Accolade et barre de système
    const x0 = sp * 1.3;
    const y0 = this.trebleTop;
    const y1 = this.bassTop + sp * 4;
    ctx.fillStyle = INK;
    ctx.fillRect(x0, y0, Math.max(1.5, sp * 0.16), y1 - y0);
    drawBrace(ctx, x0 - sp * 0.35, y0, y1, sp, INK);

    const sf = keyAt(score.meta, now);
    let ts = score.bars[0];
    for (const bar of score.bars) if (bar.beat <= now + 1e-6) ts = bar;
    for (const clef of ['treble', 'bass']) {
      const top = this.topOf(clef);
      drawClef(ctx, clef, x0 + sp * 0.8, top, sp, INK);
      const steps = keySignatureSteps(sf, clef);
      const kw = drawKeySignature(ctx, x0 + sp * 4.6, steps, sf > 0 ? 1 : -1, clef, top, sp, INK);
      const tx = x0 + sp * 5.6 + Math.max(kw, sp * 0.2);
      drawTimeSignature(ctx, tx, ts.num, ts.den, top, sp, INK);
    }
    // L'en-tête s'élargit avec une armure chargée
    const keyW = Math.abs(sf) * sp * 1.25;
    const wanted = sp * 9.5 + keyW;
    if (Math.abs(wanted - this.headerW) > 1) {
      this.headerW = wanted;
      this.cursorX = Math.min(this.w * 0.32, this.headerW + sp * 8);
    }
  }

  colorFor(note, s, passed) {
    if (s.selected && note === s.selected) return SELECTED;
    if (s.heat) {
      const l = s.heat.get(note);
      return l ? heatColor(l) : INK;
    }
    if (s.still) return INK;
    if (note.hit) return HIT;
    if (note.missed) return MISS;
    const practiced = s.isPracticed(note);
    if (!practiced) return passed ? '#c7c7cc' : MUTED;
    if (s.expectedNotes?.has(note)) return COLORS[note.hand] || INK;
    return INK;
  }

  // Géométrie d'un accord : têtes (avec décalage des secondes), hampe
  chordGeometry(it, clef, X) {
    const { sp } = this;
    const top = this.topOf(clef);
    const x = X(it.beat);
    const rx = headRx(sp);
    const up = it.stem === 'up';
    const heads = [...it.heads].sort((a, b) => (up ? a.step - b.step : b.step - a.step));
    let prev = null;
    for (const hd of heads) {
      hd._dx = 0;
      if (prev && Math.abs(hd.step - prev.step) === 1 && prev._dx === 0) hd._dx = (up ? 1 : -1) * rx * 1.9;
      prev = hd;
      hd._y = stepY(hd.step, clef, top, sp);
    }
    const ys = heads.map((hd) => hd._y);
    const stemX = x + (up ? rx * 0.93 : -rx * 0.93);
    const anchor = up ? Math.min(...ys) : Math.max(...ys); // tête la plus éloignée du bout de la hampe… côté crochet
    const far = up ? Math.max(...ys) : Math.min(...ys);
    let len = sp * 3.5;
    // Notes très hors de la portée : la hampe rejoint la ligne du milieu
    const middle = top + sp * 2;
    const tip0 = up ? anchor - len : anchor + len;
    const tip = up ? Math.min(tip0, middle) : Math.max(tip0, middle);
    return { x, top, rx, up, heads, stemX, anchor, far, tip };
  }

  drawChord(it, clef, X, s) {
    const { ctx, sp } = this;
    const g = this.chordGeometry(it, clef, X);
    const passed = !s.still && it.beat + it.value.beats < this.now - 0.01;
    ctx.globalAlpha = passed ? 0.45 : 1;
    const type = it.value.type;
    const mainColor = this.colorFor(it.heads[it.heads.length - 1].note, s, passed);

    // Lignes supplémentaires
    for (const hd of g.heads) {
      if (hd.step > STAFF[clef].top + 1 || hd.step < STAFF[clef].bottom - 1) {
        drawLedgers(ctx, g.x + hd._dx, hd.step, clef, g.top, sp, INK, g.rx * 1.55);
      }
    }
    // Altérations (en colonnes si elles sont proches)
    const columns = [];
    const accs = g.heads.filter((hd) => hd.accidental !== null).sort((a, b) => b.step - a.step);
    const leftEdge = g.x - g.rx - (g.heads.some((hd) => hd._dx < 0) ? g.rx * 1.9 : 0);
    for (const hd of accs) {
      let col = columns.findIndex((last) => last - hd.step >= 6);
      if (col < 0) {
        columns.push(hd.step);
        col = columns.length - 1;
      } else columns[col] = hd.step;
      const aw = accidentalWidth(hd.accidental, sp);
      const ax = leftEdge - sp * 0.25 - aw / 2 - col * (sp * 1.25);
      drawAccidental(ctx, ax, hd._y, hd.accidental, sp, this.colorFor(hd.note, s, passed));
    }
    // Têtes, points et noms
    for (const hd of g.heads) {
      const color = this.colorFor(hd.note, s, passed);
      const hx = g.x + hd._dx;
      if (this.hits && hd.note) this.hits.push({ note: hd.note, x: hx, y: hd._y });
      if (color !== INK && color !== MUTED && !passed) {
        ctx.save();
        ctx.shadowColor = color;
        ctx.shadowBlur = sp * 1.2;
        drawHead(ctx, hx, hd._y, sp, type, color);
        ctx.restore();
      } else drawHead(ctx, hx, hd._y, sp, type, color);
      if (it.value.dots) {
        const onLine = hd.step % 2 === 0;
        drawDot(ctx, g.x + g.rx * (g.heads.some((x) => x._dx > 0) ? 3 : 1) + sp * 0.55, hd._y - (onLine ? sp / 2 : 0), sp, color);
      }
      if (this.showNames && !hd.tied) {
        ctx.fillStyle = color === INK ? '#6e6e73' : color;
        ctx.font = `600 ${Math.max(9, sp * 0.95)}px ${FONT}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(spelledLabel(hd.spelling), hx + g.rx + sp * (it.value.dots ? 1.1 : 0.35), hd._y + (g.up ? sp * 0.05 : -sp * 0.05));
      }
      // Liaison vers la suite de la note
      if (hd.tieTo) this.drawTie(hd, g, hd.tieTo, clef, X, color);
    }
    // Doigtés : du côté opposé à la hampe, le chiffre du haut pour la note la plus aiguë
    if (this.showFingers) {
      const fingered = g.heads.filter((hd) => hd.note?.finger && !hd.tied).sort((a, b) => a._y - b._y);
      if (fingered.length) {
        const fs = Math.max(9, sp * 1.05);
        const line = fs * 0.95;
        const ys = g.heads.map((hd) => hd._y);
        const above = !g.up || !it.stem;
        const staffTop = g.top;
        const staffBottom = g.top + sp * 4;
        let y0 = above ? Math.min(...ys, staffTop) - sp * 1.1 - (fingered.length - 1) * line : Math.max(...ys, staffBottom) + sp * 1.1;
        ctx.font = `700 ${fs}px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const hd of fingered) {
          ctx.fillStyle = this.colorFor(hd.note, s, passed) === INK ? '#3a3a3c' : this.colorFor(hd.note, s, passed);
          ctx.fillText(String(hd.note.finger), g.x, y0);
          y0 += line;
        }
      }
    }
    // Hampe (et crochets si la note n'est pas ligaturée)
    if (it.stem) {
      if (!it.beam) {
        drawStem(ctx, g.stemX, g.far, g.tip, sp, mainColor);
        const flags = FLAG_COUNT[type];
        if (flags) drawFlags(ctx, g.stemX, g.tip, flags, g.up, sp, mainColor);
        if (it.value.triplet && it.tupletStart) this.drawTuplet(g.stemX, g.tip, g.up);
      }
    }
    ctx.globalAlpha = 1;
  }

  drawTie(hd, g, to, clef, X, color) {
    const { ctx, sp } = this;
    const x1 = g.x + hd._dx + g.rx * 0.9;
    const x2 = X(to.chord.beat) - g.rx * 0.9;
    if (x2 - x1 < sp * 0.5) return;
    const dir = g.up ? 1 : -1; // liaison du côté opposé à la hampe
    const y = hd._y + dir * sp * 0.55;
    const bow = dir * Math.min(sp * 1.6, Math.max(sp * 0.6, (x2 - x1) * 0.12));
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x1, y);
    ctx.bezierCurveTo(x1 + (x2 - x1) * 0.25, y + bow, x2 - (x2 - x1) * 0.25, y + bow, x2, y);
    ctx.bezierCurveTo(x2 - (x2 - x1) * 0.25, y + bow * 0.7, x1 + (x2 - x1) * 0.25, y + bow * 0.7, x1, y);
    ctx.fill();
  }

  drawTuplet(x, y, up) {
    const { ctx, sp } = this;
    ctx.fillStyle = '#6e6e73';
    ctx.font = `italic 700 ${sp * 1.2}px Georgia, serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('3', x, y + (up ? -sp * 1.1 : sp * 1.1));
  }

  drawBeamGroup(group, X, s) {
    const { ctx, sp } = this;
    const chords = group.chords;
    const geos = chords.map((c) => this.chordGeometry(c, group.clef, X));
    const up = chords[0].stem === 'up';
    const first = geos[0];
    const last = geos[geos.length - 1];
    // Pente limitée, puis décalage pour que chaque hampe garde une longueur minimale
    let y1 = up ? first.anchor - sp * 3.5 : first.anchor + sp * 3.5;
    let y2 = up ? last.anchor - sp * 3.5 : last.anchor + sp * 3.5;
    const maxSlope = sp;
    if (y2 - y1 > maxSlope) y2 = y1 + maxSlope;
    if (y1 - y2 > maxSlope) y2 = y1 - maxSlope;
    const dx = Math.max(1, last.stemX - first.stemX);
    const at = (x) => y1 + ((x - first.stemX) / dx) * (y2 - y1);
    let shift = 0;
    for (const g of geos) {
      const need = up ? g.anchor - sp * 2.6 - at(g.stemX) : at(g.stemX) - (g.anchor + sp * 2.6);
      if (need < 0) shift = Math.max(shift, -need);
    }
    y1 += up ? -shift : shift;
    y2 += up ? -shift : shift;
    const beamAt = (x) => y1 + ((x - first.stemX) / dx) * (y2 - y1);

    const passed = !s.still && chords[chords.length - 1].beat < this.now - 0.01;
    ctx.globalAlpha = passed ? 0.45 : 1;
    const colorOf = (c) => this.colorFor(c.heads[c.heads.length - 1].note, s, !s.still && c.beat + c.value.beats < this.now - 0.01);
    geos.forEach((g, i) => drawStem(ctx, g.stemX, g.far, beamAt(g.stemX), sp, colorOf(chords[i])));
    drawBeam(ctx, first.stemX, y1, last.stemX, y2, sp, INK);

    // Ligatures secondaires (doubles et triples croches)
    const levels = chords.map((c) => FLAG_COUNT[c.value.type] || 1);
    const step = (up ? 1 : -1) * sp * 0.78;
    for (let lvl = 2; lvl <= 3; lvl++) {
      const off = step * (lvl - 1);
      for (let i = 0; i < chords.length; i++) {
        if (levels[i] < lvl) continue;
        const x = geos[i].stemX;
        if (i + 1 < chords.length && levels[i + 1] >= lvl) {
          const x2 = geos[i + 1].stemX;
          drawBeam(ctx, x, beamAt(x) + off, x2, beamAt(x2) + off, sp, INK);
        } else if (!(i > 0 && levels[i - 1] >= lvl)) {
          // Crochet court, vers la note voisine
          const toLeft = i === chords.length - 1 && i > 0;
          const x2 = toLeft ? x - sp * 1.1 : x + sp * 1.1;
          drawBeam(ctx, x, beamAt(x) + off, x2, beamAt(x2) + off, sp, INK);
        }
      }
    }
    if (chords[0].tupletStart) {
      const mx = (first.stemX + last.stemX) / 2;
      this.drawTuplet(mx, beamAt(mx), up);
    }
    ctx.globalAlpha = 1;
  }

  drawRestItem(it, clef, X, s) {
    const { ctx, sp } = this;
    const top = this.topOf(clef);
    let x = X(it.beat);
    if (it.whole) x = (X(it.beat) + X(it.barEnd)) / 2 - sp * 1.1;
    const passed = !s.still && it.beat + it.value.beats < this.now - 0.01;
    ctx.globalAlpha = passed ? 0.35 : 0.9;
    drawRest(ctx, x, top, it.value.type, sp, INK);
    if (it.value.dots) drawDot(ctx, x + sp, top + sp * 1.5, sp, INK);
    ctx.globalAlpha = 1;
  }
}

function lowerBound(items, beat) {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (items[mid].it.beat < beat) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function drawBrace(ctx, x, y0, y1, sp, color) {
  const mid = (y0 + y1) / 2;
  const w = sp * 0.9;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y0);
  ctx.bezierCurveTo(x - w * 1.4, y0 + (mid - y0) * 0.15, x + w * 0.3, mid - (mid - y0) * 0.35, x - w, mid);
  ctx.bezierCurveTo(x + w * 0.3, mid + (y1 - mid) * 0.35, x - w * 1.4, y1 - (y1 - mid) * 0.15, x, y1);
  ctx.bezierCurveTo(x - w * 0.9, y1 - (y1 - mid) * 0.2, x + w * 0.7, mid + (y1 - mid) * 0.3, x - w * 0.55, mid);
  ctx.bezierCurveTo(x + w * 0.7, mid - (mid - y0) * 0.3, x - w * 0.9, y0 + (mid - y0) * 0.2, x, y0);
  ctx.fill();
}

export { secAt };

// --- Partition en pages (pupitre) ---
// Systèmes de quelques mesures empilés sur toute la hauteur de l'écran, justifiés en largeur.
// Tourne-page progressif : dès qu'un système est joué, sa place reçoit le système suivant
// de la page d'après (le système en cours ne bouge jamais).
export class PageView extends ScoreView {
  constructor(canvas) {
    super(canvas);
    this.zoom = 1; // taille de la partition : 0,8 = petite, 1 = moyenne, 1,25 = grande
  }

  layout() {
    this.setSize(Math.max(5, Math.min(14, (this.w / 140) * (this.zoom || 1))));
    // Écran trop bas pour une seule ligne entière : notes plus petites
    const room = this.h / (this.sysH + this.sp);
    if (room < 1 && this.sp > 5) this.setSize(Math.max(5, this.sp * room));
    const { sp } = this;
    this.slots = Math.max(1, Math.floor((this.h - sp) / this.sysH));
    this.slotGap = this.slots > 1 ? (this.h - sp - this.slots * this.sysH) / this.slots : 0;
  }

  // Hauteur d'une ligne : 3,7 interlignes (clé de sol comprise) + les deux portées (15) + 1,5, ou plus si les notes d'une ligne
  // montent ou descendent davantage. Dans cette hauteur, chaque ligne se décale juste de ce qu'il lui faut.
  setSize(sp) {
    this.sp = sp;
    this.margin = sp * 1.6;
    this.sysH = sp * 20.2;
    if (!this.score) return;
    this.paginate();
    for (const sys of this.systems) {
      const reach = staffReach(this.score, sp, sys.beat0, sys.beat1);
      sys.above = Math.max(3.7, reach.above) * sp;
      sys.below = Math.max(1.5, reach.below) * sp;
      this.sysH = Math.max(this.sysH, sys.above + sp * 15 + sys.below);
    }
    for (const sys of this.systems) sys.above = Math.max(sys.above, Math.min(sp * 3.7 + (this.sysH - sp * 20.2) / 2, this.sysH - sp * 15 - sys.below));
  }

  headerWidth(sf, first) {
    return this.sp * (5.6 + Math.abs(sf) * 1.25 + (first ? 3.4 : 0.6));
  }

  // Découpe en systèmes : autant de mesures que la largeur permet, puis justification
  paginate() {
    const { sp, score } = this;
    const bars = score.bars;
    this.pxBeat = Math.max(sp * 4, Math.min(sp * 16, (sp * 3.2) / score.pxBeat));
    const systems = [];
    let cur = null;
    bars.forEach((bar, i) => {
      const fixed = bar.lead * sp + sp * 0.9;
      const flex = bar.len * this.pxBeat;
      const sf = keyAt(score.meta, bar.beat + 1e-6);
      const headerW = this.headerWidth(sf, !systems.length || (bar.num !== bars[i - 1]?.num || bar.den !== bars[i - 1]?.den));
      const avail = this.w - this.margin * 2 - (cur ? cur.headerW : headerW);
      if (!cur || (cur.fixed + cur.flex + fixed + flex > avail && cur.bars.length)) {
        cur = { bars: [], fixed: 0, flex: 0, headerW, sf, first: !systems.length };
        systems.push(cur);
      }
      cur.bars.push(i);
      cur.fixed += fixed;
      cur.flex += flex;
    });
    this.barSystem = new Array(bars.length);
    systems.forEach((sys, k) => {
      const avail = this.w - this.margin * 2 - sys.headerW;
      const last = k === systems.length - 1;
      sys.scale = Math.max(0.5, (avail - sys.fixed) / Math.max(1, sys.flex));
      if (last) sys.scale = Math.min(sys.scale, 1.3); // dernière ligne : pas d'étirement excessif
      sys.x0 = this.margin + sys.headerW;
      sys.barX = [];
      let x = sys.x0;
      for (const i of sys.bars) {
        sys.barX.push(x);
        this.barSystem[i] = k;
        x += bars[i].lead * sp + sp * 0.9 + bars[i].len * this.pxBeat * sys.scale;
      }
      sys.x1 = last ? Math.min(this.w - this.margin, x) : this.w - this.margin;
      sys.beat0 = bars[sys.bars[0]].beat;
      const lb = bars[sys.bars[sys.bars.length - 1]];
      sys.beat1 = lb.beat + lb.len;
    });
    this.systems = systems;
  }

  barIndexAt(beat) {
    const bars = this.score.bars;
    let lo = 0;
    let hi = bars.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (bars[mid].beat <= beat + 1e-6) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  systemAt(beat) {
    return this.barSystem[this.barIndexAt(Math.max(0, beat))] ?? 0;
  }

  // Abscisse d'un temps dans un système (hors du système : rejeté à gauche ou à droite)
  xIn(sys, k, beat) {
    const bars = this.score.bars;
    const j = this.barIndexAt(beat);
    const sj = this.barSystem[j];
    if (sj < k) return sys.x0 - this.sp; // liaison venant de la ligne précédente
    if (sj > k) return sys.x1 + this.sp * 1.5; // liaison vers la ligne suivante
    const bar = bars[j];
    const pos = sys.bars.indexOf(j);
    return sys.barX[pos] + bar.lead * this.sp + (beat - bar.beat) * this.pxBeat * sys.scale;
  }

  // Systèmes visibles : { k (système), slot (place à l'écran) }
  visible(nowBeat) {
    const cur = this.systemAt(nowBeat);
    const n = this.systems.length;
    const first = Math.min(cur, Math.max(0, n - this.slots));
    const out = [];
    for (let k = first; k < Math.min(n, first + this.slots); k++) out.push({ k, slot: k % this.slots, ahead: k % this.slots < cur % this.slots && k > cur });
    return { cur, out };
  }

  slotTop(slot) {
    return this.sp * 0.5 + slot * (this.sysH + this.slotGap) + this.slotGap / 2;
  }

  // Mesure touchée (pour s'y rendre)
  barAtPoint(x, y, nowSec) {
    if (!this.score || !this.systems) return null;
    const { out } = this.visible(beatAt(this.score.meta, nowSec));
    for (const { k, slot } of out) {
      const top = this.slotTop(slot);
      if (y < top || y > top + this.sysH) continue;
      const sys = this.systems[k];
      let pos = 0;
      sys.barX.forEach((bx, p) => {
        if (x >= bx) pos = p;
      });
      const bar = this.score.bars[sys.bars[pos]];
      return { ...bar, sec: secAt(this.score.meta, bar.beat) };
    }
    return null;
  }

  // Note dont la tête est sous le doigt (la plus proche, à moins d'un interligne et demi)
  noteAt(x, y) {
    let best = null;
    let bestD = (this.sp * 1.5) ** 2;
    for (const h of this.hits || []) {
      const d = (h.x - x) ** 2 + ((h.y - y) * 1.2) ** 2;
      if (d < bestD) {
        bestD = d;
        best = h.note;
      }
    }
    return best;
  }

  // Début du système situé `pages` écrans plus loin (pédale « page suivante / précédente »)
  pageJump(nowSec, pages) {
    if (!this.systems) return null;
    const cur = this.systemAt(beatAt(this.score.meta, nowSec));
    const k = Math.max(0, Math.min(this.systems.length - 1, cur + pages * this.slots));
    return secAt(this.score.meta, this.systems[k].beat0);
  }

  draw(s) {
    const { ctx, w, h, sp } = this;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, w, h);
    if (!this.score || !this.systems) return;
    const score = this.score;
    const now = beatAt(score.meta, s.time);
    this.now = now;
    this.hits = []; // têtes de notes dessinées, pour les toucher (correction)
    const { cur, out } = this.visible(now);
    for (const { k, slot, ahead } of out) {
      const top = this.slotTop(slot);
      this.trebleTop = top + this.systems[k].above;
      this.bassTop = this.trebleTop + sp * 11;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, top, w, this.sysH);
      ctx.clip();
      if (ahead) {
        // Page suivante déjà affichée à la place des lignes jouées
        ctx.fillStyle = 'rgba(94,92,230,0.045)';
        ctx.fillRect(0, top, w, this.sysH);
      }
      this.drawSystem(this.systems[k], k, s, k === cur);
      ctx.restore();
    }
  }

  drawSystem(sys, k, s, isCurrent) {
    const { ctx, sp, score } = this;
    const X = (beat) => this.xIn(sys, k, beat);
    const yTop = this.trebleTop;
    const yBot = this.bassTop + sp * 4;
    const lineW = Math.max(1, sp * 0.13);

    // Boucle A → B
    if (s.loop) {
      const xa = Math.max(sys.x0, X(beatAt(score.meta, s.loop.a)));
      const xb = Math.min(sys.x1, X(beatAt(score.meta, s.loop.b)));
      if (xb > xa) {
        ctx.fillStyle = 'rgba(255,204,0,0.16)';
        ctx.fillRect(xa, yTop - sp * 3, xb - xa, yBot - yTop + sp * 6);
      }
    }
    // Carte des erreurs : mesures teintées selon leurs erreurs
    if (s.barHeat) {
      sys.bars.forEach((i, p) => {
        const l = s.barHeat.get(i);
        if (!l) return;
        const xa = sys.barX[p];
        const xb = p + 1 < sys.barX.length ? sys.barX[p + 1] : sys.x1;
        ctx.fillStyle = `rgba(229,54,44,${0.05 + 0.17 * Math.min(1, l)})`;
        ctx.fillRect(xa, yTop - sp * 2.5, xb - xa, yBot - yTop + sp * 5);
      });
    }
    for (const clef of ['treble', 'bass']) drawStaff(ctx, this.margin, sys.x1, this.topOf(clef), sp, INK);

    // Accolade, clés, armure, chiffrage
    const x0 = this.margin;
    ctx.fillStyle = INK;
    ctx.fillRect(x0, yTop, Math.max(1.5, sp * 0.16), yBot - yTop);
    drawBrace(ctx, x0 - sp * 0.35, yTop, yBot, sp, INK);
    const bar0 = score.bars[sys.bars[0]];
    const prevBar = score.bars[sys.bars[0] - 1];
    const showTime = sys.first || (prevBar && (prevBar.num !== bar0.num || prevBar.den !== bar0.den));
    for (const clef of ['treble', 'bass']) {
      const top = this.topOf(clef);
      drawClef(ctx, clef, x0 + sp * 0.8, top, sp, INK);
      const kw = drawKeySignature(ctx, x0 + sp * 4.6, keySignatureSteps(sys.sf, clef), sys.sf > 0 ? 1 : -1, clef, top, sp, INK);
      if (showTime) drawTimeSignature(ctx, x0 + sp * 5.6 + Math.max(kw, sp * 0.2), bar0.num, bar0.den, top, sp, INK);
    }

    // Barres de mesure, numéro en début de ligne
    sys.bars.forEach((i, p) => {
      const x = sys.barX[p];
      if (p > 0) {
        ctx.fillStyle = INK;
        ctx.fillRect(x - lineW / 2, yTop, lineW, yBot - yTop);
      }
      if (p === 0 && !(i === 0 && score.bars[0].pickup)) {
        ctx.fillStyle = MUTED;
        ctx.font = `italic 600 ${sp * 1.15}px Georgia, serif`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(String(score.bars[0].pickup ? i : i + 1), this.margin, yTop - sp * 2.2);
      }
    });
    const isLast = k === this.systems.length - 1;
    ctx.fillStyle = INK;
    if (isLast) {
      ctx.fillRect(sys.x1 - sp * 0.7, yTop, lineW, yBot - yTop);
      ctx.fillRect(sys.x1 - sp * 0.4, yTop, sp * 0.4, yBot - yTop);
    } else ctx.fillRect(sys.x1 - lineW, yTop, lineW, yBot - yTop);

    // Notes et silences du système
    const items = this.items;
    const visibleBeams = new Set();
    for (let i = lowerBound(items, sys.beat0 - 1e-6); i < items.length && items[i].it.beat < sys.beat1 - 1e-6; i++) {
      const { clef, it } = items[i];
      if (it.kind === 'rest') this.drawRestItem(it, clef, X, s);
      else {
        this.drawChord(it, clef, X, s);
        if (it.beam) visibleBeams.add(it.beam);
      }
    }
    for (const id of visibleBeams) this.drawBeamGroup(this.beams.get(id), X, s);

    // Nuances
    const marks = score.meta.dynamics || [];
    ctx.fillStyle = INK;
    ctx.font = `italic 700 ${sp * 1.9}px Georgia, "Times New Roman", serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const d of marks) {
      if (d.beat < sys.beat0 || d.beat >= sys.beat1) continue;
      ctx.fillText(d.mark, X(d.beat) - sp * 0.8, (this.trebleTop + sp * 4 + this.bassTop) / 2 + sp * 0.3);
    }

    // Curseur de lecture
    if (isCurrent && !s.still) {
      const cx = X(this.now) + sp * 0.4;
      const c = s.waiting ? '255,159,10' : '94,92,230';
      ctx.fillStyle = `rgba(${c},0.12)`;
      ctx.fillRect(cx - sp * 1.6, yTop - sp * 3, sp * 1.6, yBot - yTop + sp * 6);
      ctx.fillStyle = `rgba(${c},0.85)`;
      ctx.fillRect(cx - 1, yTop - sp * 3, 2, yBot - yTop + sp * 6);
    }
  }
}
