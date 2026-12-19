// Dessin de l'exercice de lecture : une portée (ou la grande portée) et la note à lire.
import { STAFF, stepY, drawStaff, drawLedgers, drawHead, headRx, drawAccidental, accidentalWidth, drawClef } from './notation.js';
import { readingName } from './reading.js';

const INK = '#1d1d1f';
const PAPER = '#fbfaf7';
const OK = '#1f9d4c';
const BAD = '#e5362c';

export class ReadingView {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.resize();
  }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = this.canvas.getBoundingClientRect();
    this.w = Math.max(1, rect.width);
    this.h = Math.max(1, rect.height);
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /**
   * @param s { note: {clef, step, alter} | null, clef: 'treble'|'bass'|'both', state: 'idle'|'ok'|'bad',
   *            since: secondes depuis le dernier changement, hint: bool (afficher le nom) }
   */
  draw(s) {
    const { ctx, w, h } = this;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, w, h);

    const both = s.clef === 'both';
    // Hauteur : portée(s) + place pour 2 lignes supplémentaires au-dessus et en dessous
    const sp = Math.max(6, Math.min(both ? h / 18 : h / 10, w / 24, 20));
    const tops = {};
    if (both) {
      const total = sp * 13;
      tops.treble = (h - total) / 2;
      tops.bass = tops.treble + sp * 9;
    } else {
      tops[s.clef] = (h - sp * 4) / 2;
    }
    const x0 = Math.max(sp * 1.5, w / 2 - sp * 15);
    const x1 = w - x0;
    for (const clef of Object.keys(tops)) {
      drawStaff(ctx, x0, x1, tops[clef], sp, INK);
      drawClef(ctx, clef, x0 + sp * 0.6, tops[clef], sp, INK);
      // Barres de début et de fin
      ctx.fillStyle = INK;
      ctx.fillRect(x1 - Math.max(1, sp * 0.12), tops[clef], Math.max(1, sp * 0.12), sp * 4);
    }
    if (both) {
      ctx.fillStyle = INK;
      ctx.fillRect(x0, tops.treble, Math.max(1.5, sp * 0.15), tops.bass + sp * 4 - tops.treble);
    }

    const n = s.note;
    if (!n) return;
    const top = tops[n.clef];
    if (top === undefined) return;
    // Entrée : la note glisse depuis la droite ; erreur : elle tremble
    const enter = Math.min(1, s.since / 0.25);
    const ease = 1 - (1 - enter) ** 3;
    let x = w / 2 + (1 - ease) * sp * 6;
    if (s.state === 'bad' && s.since < 0.4) x += Math.sin(s.since * 60) * sp * 0.35 * (1 - s.since / 0.4);
    const color = s.state === 'ok' ? OK : s.state === 'bad' ? BAD : INK;
    ctx.globalAlpha = s.state === 'ok' ? Math.max(0.25, 1 - s.since * 1.5) : ease;

    const y = stepY(n.step, n.clef, top, sp);
    const rx = headRx(sp) * 1.15;
    if (n.step > STAFF[n.clef].top + 1 || n.step < STAFF[n.clef].bottom - 1) drawLedgers(ctx, x, n.step, n.clef, top, sp, INK, rx * 1.6);
    if (n.alter) drawAccidental(ctx, x - rx - sp * 0.4 - accidentalWidth(n.alter, sp) / 2, y, n.alter, sp, color);
    if (s.state !== 'idle' && s.since < 0.6) {
      ctx.save();
      ctx.shadowColor = color;
      ctx.shadowBlur = sp * 1.5;
      drawHead(ctx, x, y, sp, 'w', color);
      ctx.restore();
    } else drawHead(ctx, x, y, sp, 'w', color);
    ctx.globalAlpha = 1;

    if (s.hint) {
      ctx.fillStyle = BAD;
      ctx.font = `700 ${Math.max(13, sp * 1.3)}px -apple-system, "Segoe UI", system-ui, sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(readingName(n), x + rx + sp * 1.2, y);
    }
  }
}
