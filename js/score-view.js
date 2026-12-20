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

export class ScoreView {
  constructor(canvas) {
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
    // Hauteur : 4,5 interlignes de marge + portée de sol + 7 + portée de fa + 4
    const sp = Math.max(5, Math.min(13, this.h / 23.5, this.w / 60));
    this.sp = sp;
    const used = sp * 23.5;
    const top = (this.h - used) / 2;
    this.trebleTop = top + sp * 4.5;
    this.bassTop = this.trebleTop + sp * 4 + sp * 7;
    this.headerW = sp * 11.5;
    this.cursorX = Math.min(this.w * 0.3, this.headerW + sp * 8);
    // Espacement proportionnel : au moins ~3,4 interlignes entre les notes rapprochées les plus courantes
    const minDur = this.score ? this.score.pxBeat : 0.5;
    this.pxBeat = Math.max(sp * 5, Math.min(sp * 26, (sp * 3.4) / minDur));
  }

  topOf(clef) {
    return clef === 'treble' ? this.trebleTop : this.bassTop;
  }

  // Temps musical correspondant à un point de l'écran (pour se déplacer en touchant la partition)
  beatAtX(x, nowSec) {
    if (!this.score) return null;
    return beatAt(this.score.meta, nowSec) + (x - this.cursorX) / this.pxBeat;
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
    const passed = it.beat + it.value.beats < this.now - 0.01;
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

    const passed = chords[chords.length - 1].beat < this.now - 0.01;
    ctx.globalAlpha = passed ? 0.45 : 1;
    const colorOf = (c) => this.colorFor(c.heads[c.heads.length - 1].note, s, c.beat + c.value.beats < this.now - 0.01);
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
    const passed = it.beat + it.value.beats < this.now - 0.01;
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
