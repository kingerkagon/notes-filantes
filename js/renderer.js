// Dessin des notes qui tombent et du clavier (canvas).

const NAMES = ['Do', 'Do♯', 'Ré', 'Ré♯', 'Mi', 'Fa', 'Fa♯', 'Sol', 'Sol♯', 'La', 'La♯', 'Si'];
export const isBlack = (m) => [1, 3, 6, 8, 10].includes(m % 12);
export const noteName = (m) => `${NAMES[m % 12]}${Math.floor(m / 12) - 2}`; // Do3 = do central

const COLORS = {
  R: { main: '#3fc5f0', dark: '#1f8fb8', glow: 'rgba(63,197,240,0.55)' },
  L: { main: '#ff8a4c', dark: '#d0602a', glow: 'rgba(255,138,76,0.55)' },
  A: { main: 'rgba(170,170,210,0.35)', dark: 'rgba(130,130,170,0.35)', glow: 'rgba(170,170,210,0.2)' },
};
const PRESS = { good: '#4ee08a', wrong: '#ff5468', free: '#9fb3ff' };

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

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.lookahead = 3; // secondes de morceau visibles au-dessus du clavier
    this.showNames = true;
    this.range = { lo: 36, hi: 96 };
    this.resize();
  }

  setRange(lo, hi) {
    lo = Math.max(21, lo);
    hi = Math.min(108, hi);
    while (hi - lo < 24) {
      if (lo > 21) lo--;
      if (hi < 108) hi++;
    }
    while (isBlack(lo)) lo--;
    while (isBlack(hi)) hi++;
    this.range = { lo, hi };
    this.layout();
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    const rect = this.canvas.getBoundingClientRect();
    this.w = Math.max(1, rect.width);
    this.h = Math.max(1, rect.height);
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.layout();
  }

  layout() {
    const { lo, hi } = this.range;
    const whites = [];
    for (let m = lo; m <= hi; m++) if (!isBlack(m)) whites.push(m);
    const ww = this.w / whites.length;
    this.whiteWidth = ww;
    this.kbH = Math.max(60, Math.min(ww * 5, this.h * 0.3, 210));
    this.kbTop = this.h - this.kbH;
    this.keys = new Map();
    whites.forEach((m, i) => this.keys.set(m, { x: i * ww, w: ww, black: false }));
    const bw = ww * 0.6;
    for (let m = lo; m <= hi; m++) {
      if (!isBlack(m)) continue;
      const right = this.keys.get(m + 1);
      this.keys.set(m, { x: right.x - bw / 2, w: bw, black: true });
    }
  }

  keyAt(x, y) {
    if (y < this.kbTop) return null;
    if (y < this.kbTop + this.kbH * 0.62) {
      for (const [m, k] of this.keys) if (k.black && x >= k.x && x < k.x + k.w) return m;
    }
    for (const [m, k] of this.keys) if (!k.black && x >= k.x && x < k.x + k.w) return m;
    return null;
  }

  draw(s) {
    const { ctx, w, h, kbTop } = this;
    ctx.clearRect(0, 0, w, h);

    // Fond et repères d'octave
    const bg = ctx.createLinearGradient(0, 0, 0, kbTop);
    bg.addColorStop(0, '#0d0f1e');
    bg.addColorStop(1, '#181c36');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, kbTop);
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    for (const [m, k] of this.keys) {
      if (m % 12 === 0) ctx.fillRect(Math.round(k.x), 0, 1, kbTop);
      else if (m % 12 === 5) ctx.fillRect(Math.round(k.x), 0, 1, kbTop);
    }

    if (s.notes) this.drawNotes(s);

    // Ligne de jeu
    const line = ctx.createLinearGradient(0, kbTop - 10, 0, kbTop);
    line.addColorStop(0, 'rgba(120,160,255,0)');
    line.addColorStop(1, s.waiting ? 'rgba(255,214,102,0.55)' : 'rgba(120,160,255,0.45)');
    ctx.fillStyle = line;
    ctx.fillRect(0, kbTop - 10, w, 10);

    this.drawKeyboard(s);
  }

  drawNotes(s) {
    const { ctx, kbTop } = this;
    const pps = kbTop / this.lookahead;
    const horizon = s.time + this.lookahead;

    for (const n of s.notes) {
      if (n.start > horizon) break;
      if (n.end < s.time) continue;
      const k = this.keys.get(n.midi);
      if (!k) continue;

      let yBottom = kbTop - (n.start - s.time) * pps;
      const yTop = kbTop - (n.end - s.time) * pps;
      if (yBottom > kbTop) yBottom = kbTop;
      const hgt = Math.max(4, yBottom - yTop);

      const practiced = s.isPracticed(n);
      const c = COLORS[n.hand] || COLORS.A;
      const pad = Math.max(1, k.w * 0.08);
      const x = k.x + pad;
      const nw = k.w - pad * 2;

      const outsideLoop = s.loop && (n.start < s.loop.a - 0.001 || n.start >= s.loop.b);
      ctx.globalAlpha = outsideLoop ? 0.15 : n.missed ? 0.3 : practiced || n.hand === 'A' ? 1 : 0.45;
      if (n.hit) {
        ctx.shadowColor = PRESS.good;
        ctx.shadowBlur = 14;
      } else if (practiced) {
        ctx.shadowColor = c.glow;
        ctx.shadowBlur = 8;
      }
      ctx.fillStyle = n.hit ? PRESS.good : k.black ? c.dark : c.main;
      roundRect(ctx, x, yBottom - hgt, nw, hgt, Math.min(6, nw / 3));
      ctx.fill();
      ctx.shadowBlur = 0;

      if (this.showNames && practiced && nw >= 16 && hgt >= 18) {
        ctx.fillStyle = 'rgba(10,12,25,0.8)';
        ctx.font = `600 ${Math.min(12, nw * 0.38)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(NAMES[n.midi % 12], x + nw / 2, yBottom - 3);
      }
    }
    ctx.globalAlpha = 1;

    if (s.loop) {
      this.drawLoopMarker(s.loop.a, s.time, pps, 'Début de la boucle');
      this.drawLoopMarker(s.loop.b, s.time, pps, 'Fin de la boucle');
    }
  }

  drawLoopMarker(t, now, pps, label) {
    const y = this.kbTop - (t - now) * pps;
    if (y < 0 || y > this.kbTop) return;
    const { ctx } = this;
    ctx.strokeStyle = 'rgba(255,214,102,0.8)';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(this.w, y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#ffd666';
    ctx.font = '600 12px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(label, 8, y - 4);
  }

  keyColor(m, s) {
    const press = s.pressed.get(m);
    if (press) return PRESS[press];
    const auto = s.auto.get(m);
    if (auto) return (COLORS[auto] || COLORS.A).main;
    return null;
  }

  drawKeyboard(s) {
    const { ctx, kbTop, kbH } = this;
    ctx.fillStyle = '#05060c';
    ctx.fillRect(0, kbTop, this.w, kbH);
    const pulse = 0.35 + 0.25 * Math.sin(performance.now() / 160);

    for (const pass of [false, true]) {
      for (const [m, k] of this.keys) {
        if (k.black !== pass) continue;
        const kh = k.black ? kbH * 0.62 : kbH;
        const x = k.black ? k.x : k.x + 0.5;
        const kw = k.black ? k.w : k.w - 1;
        const color = this.keyColor(m, s);

        ctx.fillStyle = color || (k.black ? '#1c1d26' : '#f3f0e8');
        roundRect(ctx, x, kbTop, kw, kh, Math.min(4, kw / 4));
        ctx.fill();
        if (!color && k.black) {
          ctx.fillStyle = 'rgba(255,255,255,0.08)';
          ctx.fillRect(x + kw * 0.2, kbTop + 2, kw * 0.6, kh * 0.8);
        }

        const exp = s.expected.get(m);
        if (exp && !color) {
          ctx.globalAlpha = pulse;
          ctx.fillStyle = (COLORS[exp] || COLORS.A).main;
          roundRect(ctx, x, kbTop, kw, kh, Math.min(4, kw / 4));
          ctx.fill();
          ctx.globalAlpha = 1;
        }

        if (!k.black && m % 12 === 0 && this.showNames && kw >= 14) {
          ctx.fillStyle = color ? 'rgba(0,0,0,0.7)' : '#8a8578';
          ctx.font = `600 ${Math.min(11, kw * 0.42)}px system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillText(noteName(m), x + kw / 2, kbTop + kh - 4);
        }
      }
    }
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(0, kbTop, this.w, 3);
  }
}
