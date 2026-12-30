// Dessin des notes qui tombent et du clavier (canvas).

import { noteName, pcName } from './names.js';
import { drawHands } from './hands.js';
import { tr } from './i18n.js';

export { noteName };
export const isBlack = (m) => [1, 3, 6, 8, 10].includes(m % 12);

const FONT = '-apple-system, "SF Pro Text", "Segoe UI Variable Text", system-ui, sans-serif';

// Palette inspirée des couleurs système d'Apple (mode sombre)
export const HAND_COLORS = {
  R: { top: '#64D2FF', bottom: '#0A84FF', glow: 'rgba(10,132,255,1)', key: '#3aa0ff' },
  L: { top: '#FFB340', bottom: '#FF6B2C', glow: 'rgba(255,128,40,1)', key: '#ff8a3d' },
  A: { top: 'rgba(160,160,190,0.5)', bottom: 'rgba(110,110,140,0.45)', glow: 'rgba(160,160,200,1)', key: '#8e8ea8' },
  // Révision de votre jeu : à temps, décalée, fausse
  P: { top: '#7CF0A2', bottom: '#30D158', glow: 'rgba(48,209,88,1)', key: '#30D158' },
  E: { top: '#FFE27A', bottom: '#FFB800', glow: 'rgba(255,184,0,1)', key: '#FFB800' },
  X: { top: '#FF8A80', bottom: '#FF453A', glow: 'rgba(255,69,58,1)', key: '#FF453A' },
  // Improvisation : note de l'accord, note de la gamme, note hors gamme
  C: { top: '#FFE27A', bottom: '#FFB800', glow: 'rgba(255,200,0,1)', key: '#FFB800' },
  O: { top: '#D7C2FF', bottom: '#A47BFF', glow: 'rgba(170,130,255,1)', key: '#A47BFF' },
};
const MARK_COLORS = { root: '#FFD60A', blue: '#5E9BFF', scale: '#30D1A0' };
export const GOOD = { top: '#7CF0A2', bottom: '#30D158', glow: 'rgba(48,209,88,1)', key: '#30D158' };
const WRONG = '#FF453A';
const FREE = '#BF9BFF';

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

// Rectangle arrondi seulement en bas (touches de piano)
function keyShape(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.closePath();
}

// Force de la lumière selon le nombre de touches jouées : au-delà de quelques touches,
// chacune éclaire moins, pour que l'ensemble reste lisible
const FULL_LIGHT = 3;
export const crowdLight = (count) => (count <= FULL_LIGHT ? 1 : Math.max(0.25, FULL_LIGHT / count));

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.lookahead = 3; // secondes de morceau visibles au-dessus du clavier
    this.showNames = true;
    this.showFingers = true;
    this.light = 1; // force de la lumière des touches jouées (0 = aucune)
    this.autoDim = true; // l'atténuer quand beaucoup de touches sont jouées
    this.crowd = 1; // atténuation en cours
    this.noteRects = []; // rectangles des notes dessinées (toucher une note pour son doigté)
    this.range = { lo: 36, hi: 96 };
    this.topInset = 0; // hauteur des barres translucides au-dessus du canvas
    this.clipTop = 0; // rien n'est dessiné au-dessus (partition affichée)
    this.kbFrac = 0.3; // part maximale de la hauteur occupée par le clavier
    this.palm = false; // place réservée sous le clavier pour les mains
    this.palmMax = Infinity; // … limitée quand l'écran est trop bas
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
    const { lo, hi } = this.range;
    const whites = [];
    for (let m = lo; m <= hi; m++) if (!isBlack(m)) whites.push(m);
    const ww = this.w / whites.length;
    this.whiteWidth = ww;
    this.kbH = Math.max(70, Math.min(ww * 5.2, this.h * this.kbFrac, 230));
    this.palmH = this.palm ? Math.round(Math.min(this.palmMax, Math.max(40, Math.min(ww * 6.2, this.h * 0.19)))) : 0;
    this.kbTop = this.h - this.kbH - this.palmH;
    this.keys = new Map();
    whites.forEach((m, i) => this.keys.set(m, { x: i * ww, w: ww, black: false }));
    const bw = ww * 0.58;
    // Décalage léger des touches noires, comme sur un vrai piano
    const shift = { 1: -0.08, 3: 0.08, 6: -0.1, 8: 0, 10: 0.1 };
    for (let m = lo; m <= hi; m++) {
      if (!isBlack(m)) continue;
      const right = this.keys.get(m + 1);
      this.keys.set(m, { x: right.x - bw / 2 + shift[m % 12] * bw, w: bw, black: true });
    }

    // Fond pré-calculé
    const ctx = this.ctx;
    const bd = this.backdrop || { stops: ['#05060a', '#0b0d18', '#141830'], glow: 'rgba(94,92,230,0.16)' };
    this.bg = ctx.createLinearGradient(0, 0, 0, this.kbTop);
    this.bg.addColorStop(0, bd.stops[0]);
    this.bg.addColorStop(0.55, bd.stops[1]);
    this.bg.addColorStop(1, bd.stops[2]);
    this.vignette = ctx.createRadialGradient(this.w / 2, this.kbTop, 0, this.w / 2, this.kbTop, Math.max(this.w, this.kbTop) * 0.8);
    this.vignette.addColorStop(0, bd.glow);
    this.vignette.addColorStop(1, bd.glow.replace(/[\d.]+\)$/, '0)'));
  }

  // Hauteur occupée en bas de l'écran (clavier et mains)
  get bottomH() {
    return this.kbH + this.palmH;
  }

  keyCenter(m) {
    const k = this.keys.get(m);
    return k ? k.x + k.w / 2 : null;
  }

  // Note dessinée sous le point touché (la plus proche du clavier en cas de chevauchement)
  noteAt(x, y) {
    let best = null;
    for (const r of this.noteRects) {
      const slack = Math.max(0, (14 - r.w) / 2);
      if (x >= r.x - slack && x <= r.x + r.w + slack && y >= r.y - 6 && y <= r.y + r.h + 6) {
        if (!best || r.y > best.y) best = r;
      }
    }
    return best?.note || null;
  }

  keyAt(x, y) {
    if (y < this.kbTop || y > this.kbTop + this.kbH) return null;
    if (y < this.kbTop + this.kbH * 0.63) {
      for (const [m, k] of this.keys) if (k.black && x >= k.x && x < k.x + k.w) return m;
    }
    for (const [m, k] of this.keys) if (!k.black && x >= k.x && x < k.x + k.w) return m;
    return null;
  }

  draw(s, effects) {
    const { ctx, w, h, kbTop } = this;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = this.bg;
    ctx.fillRect(0, 0, w, kbTop);
    ctx.fillStyle = this.vignette;
    ctx.fillRect(0, 0, w, kbTop);

    // Couloirs discrets (une ligne par Do et par Fa)
    for (const [m, k] of this.keys) {
      if (m % 12 === 0 || m % 12 === 5) {
        ctx.fillStyle = m % 12 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.03)';
        ctx.fillRect(Math.round(k.x), 0, 1, kbTop);
      }
    }

    const keysDown = new Set([...s.pressed.keys(), ...s.auto.keys()]).size;
    const goal = this.autoDim ? crowdLight(keysDown) : 1;
    this.crowd += (goal - this.crowd) * 0.25; // en douceur, sans clignoter
    this.drawBeams(s);
    if (s.rising) this.drawRising(s);
    if (s.notes) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, this.clipTop, w, kbTop - this.clipTop);
      ctx.clip();
      this.drawNotes(s);
      ctx.restore();
    }
    this.drawHitLine(s);
    effects?.draw(ctx, w, kbTop, this.crowd);
    this.drawKeyboard(s);
    if (this.palm) {
      ctx.fillStyle = '#101014';
      ctx.fillRect(0, kbTop + this.kbH, w, this.palmH);
      if (s.hands) drawHands(this, s.hands, { time: s.time, strong: s.handStrong, numbers: this.showFingers || s.fingerEdit });
    }
  }

  // Lumière douce au-dessus des touches enfoncées
  drawBeams(s) {
    const { ctx, kbTop } = this;
    const light = this.light * this.crowd;
    if (light <= 0) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const drawBeam = (m, color, strength) => {
      const k = this.keys.get(m);
      if (!k) return;
      // Le faisceau monte jusqu'en haut de la zone des notes
      const top = this.clipTop;
      const grad = ctx.createLinearGradient(0, kbTop, 0, top);
      grad.addColorStop(0, color.replace(/[\d.]+\)$/, `${0.32 * strength * light})`));
      grad.addColorStop(0.45, color.replace(/[\d.]+\)$/, `${0.12 * strength * light})`));
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(k.x, top, k.w, kbTop - top);
    };
    for (const [m, kind] of s.pressed) {
      drawBeam(m, kind === 'good' ? GOOD.glow : kind === 'wrong' ? 'rgba(255,69,58,1)' : 'rgba(191,155,255,1)', 1);
    }
    for (const [m, hand] of s.auto) drawBeam(m, (HAND_COLORS[hand] || HAND_COLORS.A).glow, 0.6);
    ctx.restore();
  }

  get pps() {
    return Math.max(40, this.kbTop - this.topInset) / this.lookahead;
  }

  // Jeu libre : les notes jouées montent depuis le clavier
  drawRising(s) {
    const { ctx, kbTop } = this;
    const pps = this.pps;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, this.clipTop, this.w, kbTop - this.clipTop);
    ctx.clip();
    for (const n of s.rising) {
      const k = this.keys.get(n.midi);
      if (!k) continue;
      const yBottom = kbTop - (s.now - (n.t1 ?? s.now)) * pps;
      const yTop = kbTop - (s.now - n.t0) * pps;
      if (yBottom < this.clipTop) continue;
      const c = HAND_COLORS[n.hand] || HAND_COLORS.R;
      const pad = Math.max(1.5, k.w * (k.black ? 0.06 : 0.1));
      const x = k.x + pad;
      const nw = k.w - pad * 2;
      const hgt = Math.max(4, yBottom - yTop);
      ctx.globalAlpha = 0.35 + 0.65 * Math.min(1, (n.velocity ?? 90) / 110);
      ctx.shadowColor = c.glow;
      ctx.shadowBlur = n.t1 == null ? 20 * this.light * this.crowd : 10 * this.light;
      const grad = ctx.createLinearGradient(0, yBottom - hgt, 0, yBottom);
      grad.addColorStop(0, c.bottom);
      grad.addColorStop(1, c.top);
      ctx.fillStyle = grad;
      roundRect(ctx, x, yBottom - hgt, nw, hgt, Math.min(7, nw / 2.6));
      ctx.fill();
      ctx.shadowBlur = 0;
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  // Révision : notes du modèle en contour (blanc = jouée à temps, jaune = décalée, rouge = oubliée)
  drawGhosts(s, pps, horizon) {
    const { ctx, kbTop } = this;
    for (const g of s.ghosts) {
      if (g.start > horizon) break;
      if (g.end < s.time - 0.05) continue;
      const k = this.keys.get(g.midi);
      if (!k) continue;
      const yBottom = Math.min(kbTop, kbTop - (g.start - s.time) * pps);
      const yTop = kbTop - (g.end - s.time) * pps;
      const hgt = Math.max(6, yBottom - yTop);
      const pad = Math.max(1, k.w * 0.04);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = g.status === 'missed' ? 'rgba(255,69,58,0.95)' : g.status === 'ok' ? 'rgba(255,255,255,0.4)' : 'rgba(255,214,10,0.8)';
      ctx.setLineDash(g.status === 'missed' ? [4, 3] : []);
      roundRect(ctx, k.x + pad, yBottom - hgt, k.w - pad * 2, hgt, 5);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  drawNotes(s) {
    const { ctx, kbTop } = this;
    // La fenêtre d'anticipation correspond à la zone visible sous les barres translucides
    const pps = this.pps;
    const horizon = s.time + kbTop / pps + 0.1;
    if (s.ghosts) this.drawGhosts(s, pps, horizon);
    this.noteRects = [];

    for (const n of s.notes) {
      if (n.start > horizon) break;
      if (n.end < s.time - 0.05 || n.hidden) continue;
      const k = this.keys.get(n.midi);
      if (!k) continue;

      let yBottom = kbTop - (n.start - s.time) * pps;
      const yTop = kbTop - (n.end - s.time) * pps;
      if (yBottom > kbTop) yBottom = kbTop;
      const hgt = Math.max(6, yBottom - yTop);
      if (yBottom - hgt > kbTop) continue;

      const practiced = s.isPracticed(n);
      const c = n.hit ? GOOD : HAND_COLORS[n.hand] || HAND_COLORS.A;
      const pad = Math.max(1.5, k.w * (k.black ? 0.06 : 0.1));
      const x = k.x + pad;
      const nw = k.w - pad * 2;
      const y = yBottom - hgt;
      const r = Math.min(7, nw / 2.6);

      const outsideLoop = s.loop && (n.start < s.loop.a - 0.001 || n.start >= s.loop.b);
      let alpha = practiced || n.hand === 'A' ? 1 : 0.4;
      if (n.missed) alpha = 0.25;
      if (outsideLoop) alpha = 0.12;
      ctx.globalAlpha = alpha;

      // Halo sur toute la hauteur de l'écran, un peu plus intense à l'approche du clavier
      if ((practiced && !n.missed) || n.hit) {
        const near = yBottom > kbTop - pps * 0.9;
        ctx.shadowColor = c.glow;
        ctx.shadowBlur = n.hit ? 22 * this.light * this.crowd : (near ? 16 : 11) * this.light;
      }
      const grad = ctx.createLinearGradient(0, y, 0, yBottom);
      grad.addColorStop(0, c.top);
      grad.addColorStop(1, c.bottom);
      ctx.fillStyle = grad;
      roundRect(ctx, x, y, nw, hgt, r);
      ctx.fill();
      ctx.shadowBlur = 0;

      // Reflet brillant sur le bord gauche et en haut
      if (hgt > 10 && nw > 6) {
        ctx.fillStyle = 'rgba(255,255,255,0.28)';
        roundRect(ctx, x + 1.5, y + 1.5, Math.max(2, nw * 0.22), hgt - 3, r);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.35)';
        ctx.lineWidth = 1;
        roundRect(ctx, x + 0.5, y + 0.5, nw - 1, hgt - 1, r);
        ctx.stroke();
      }

      // Doigté écrit, ou proposé par le calcul en mode « Mains »
      const finger = n.finger || (s.hands && n.autoFinger);
      const fingered = !!finger && (this.showFingers || s.fingerEdit) && (practiced || s.fingerEdit);
      // Note courte : le doigté remplace le nom de la note
      const named = this.showNames && practiced && nw >= 16 && hgt >= 22 && !(fingered && hgt < 40);
      if (named) {
        ctx.fillStyle = 'rgba(255,255,255,0.95)';
        ctx.font = `600 ${Math.min(12, nw * 0.36)}px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.shadowColor = 'rgba(0,0,0,0.35)';
        ctx.shadowBlur = 3;
        ctx.fillText(pcName(n.midi), x + nw / 2, yBottom - 5);
        ctx.shadowBlur = 0;
      }
      this.noteRects.push({ note: n, x, y, w: nw, h: hgt });

      // Doigté : pastille numérotée (dans la note, ou juste au-dessus si elle est trop courte)
      if (fingered) {
        const rad = Math.max(6, Math.min(9, nw * 0.4));
        const room = hgt - (named ? 22 : 4);
        const cy = room >= rad * 2 + 4 ? yBottom - (named ? 22 : 4) - rad : y - rad - 3;
        const cx = x + nw / 2;
        ctx.fillStyle = n.finger ? 'rgba(255,255,255,0.95)' : 'rgba(18,18,24,0.72)';
        ctx.beginPath();
        ctx.arc(cx, cy, rad, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = n.finger ? c.bottom : '#ffffff';
        ctx.font = `700 ${Math.round(rad * 1.3)}px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(finger), cx, cy + 0.5);
      }
      if (s.selectedNote === n) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = '#FFD60A';
        ctx.lineWidth = 2.5;
        roundRect(ctx, x - 2, y - 2, nw + 4, hgt + 4, r + 2);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;

    if (s.loop) {
      const top = Math.max(this.topInset, kbTop - (s.loop.b - s.time) * pps);
      const low = Math.min(kbTop, kbTop - (s.loop.a - s.time) * pps);
      if (low > top) {
        ctx.fillStyle = 'rgba(255,214,10,0.07)';
        ctx.fillRect(0, top, this.w, low - top);
      }
      this.drawLoopMarker(s.loop.a, s.time, pps, tr('Début de la boucle'));
      this.drawLoopMarker(s.loop.b, s.time, pps, tr('Fin de la boucle'));
    }
  }

  drawLoopMarker(t, now, pps, label) {
    const y = this.kbTop - (t - now) * pps;
    if (y < this.topInset || y > this.kbTop) return;
    const { ctx } = this;
    ctx.strokeStyle = 'rgba(255,214,10,0.75)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(this.w, y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = `600 12px ${FONT}`;
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = 'rgba(255,214,10,0.16)';
    roundRect(ctx, 10, y - 24, tw + 16, 20, 10);
    ctx.fill();
    ctx.fillStyle = '#FFD60A';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 18, y - 14);
  }

  drawHitLine(s) {
    const { ctx, kbTop, w } = this;
    const color = s.waiting ? '255,214,10' : '125,122,255';
    const bloom = ctx.createLinearGradient(0, kbTop - 34, 0, kbTop);
    bloom.addColorStop(0, `rgba(${color},0)`);
    bloom.addColorStop(1, `rgba(${color},${s.waiting ? 0.35 : 0.22})`);
    ctx.fillStyle = bloom;
    ctx.fillRect(0, kbTop - 34, w, 34);
    ctx.fillStyle = `rgba(${color},0.9)`;
    ctx.fillRect(0, kbTop - 2, w, 2);
  }

  // Improvisation : touches hors gamme assombries, pastille sur les touches de la gamme,
  // anneau sur les notes de l'accord en cours
  markKey(s, m, x, top, w, h, r, black) {
    const { ctx } = this;
    const kind = s.marks.get(m);
    if (!kind) {
      ctx.fillStyle = black ? 'rgba(0,0,0,0.45)' : 'rgba(20,20,30,0.32)';
      keyShape(ctx, x, top, w, h, r);
      ctx.fill();
      return;
    }
    const rad = Math.max(2.5, Math.min(7, w * (black ? 0.3 : 0.26)));
    const cx = x + w / 2;
    const cy = black ? top + h - rad - 6 : top + h - rad - Math.min(24, h * 0.22);
    ctx.fillStyle = MARK_COLORS[kind];
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fill();
    if (s.chordPcs?.has(m % 12)) {
      ctx.strokeStyle = black ? 'rgba(255,255,255,0.9)' : 'rgba(40,40,50,0.85)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, rad + 3, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  drawKeyboard(s) {
    const { ctx, kbTop, kbH, w } = this;
    // Feutrine rouge entre les notes et le clavier, comme sur un vrai piano
    const felt = 5;
    const fg = ctx.createLinearGradient(0, kbTop, 0, kbTop + felt);
    fg.addColorStop(0, '#7a0f22');
    fg.addColorStop(1, '#3d0711');
    ctx.fillStyle = fg;
    ctx.fillRect(0, kbTop, w, felt);
    const top = kbTop + felt;
    const H = kbH - felt;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, top, w, H);

    const t = performance.now();
    const pulse = 0.4 + 0.3 * Math.sin(t / 170);

    // Touches blanches
    for (const [m, k] of this.keys) {
      if (k.black) continue;
      const press = s.pressed.get(m);
      const auto = s.auto.get(m);
      const down = !!(press || auto);
      const x = k.x + 0.75;
      const kw = k.w - 1.5;
      const kh = H - (down ? 1 : 4);
      const r = Math.min(6, kw / 4);

      const grad = ctx.createLinearGradient(0, top, 0, top + kh);
      if (down) {
        const col = press ? (press === 'good' ? GOOD.key : press === 'wrong' ? WRONG : FREE) : (HAND_COLORS[auto] || HAND_COLORS.A).key;
        grad.addColorStop(0, col);
        grad.addColorStop(1, '#ffffff');
      } else {
        grad.addColorStop(0, '#d9d6cf');
        grad.addColorStop(0.08, '#f7f5f0');
        grad.addColorStop(1, '#ffffff');
      }
      ctx.fillStyle = grad;
      keyShape(ctx, x, top, kw, kh, r);
      ctx.fill();

      // Épaisseur de la touche (bord avant)
      if (!down) {
        ctx.fillStyle = '#cfccc4';
        keyShape(ctx, x, top + kh - 2, kw, 6, r);
        ctx.fill();
      }
      if (s.marks) this.markKey(s, m, x, top, kw, kh, r, false);

      const exp = s.expected.get(m);
      if (exp && !down) {
        ctx.globalAlpha = pulse;
        ctx.fillStyle = (HAND_COLORS[exp] || HAND_COLORS.A).key;
        keyShape(ctx, x, top, kw, kh, r);
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      if (m % 12 === 0 && this.showNames && kw >= 14) {
        ctx.fillStyle = down ? 'rgba(0,0,0,0.6)' : 'rgba(60,60,67,0.6)';
        ctx.font = `600 ${Math.min(11, kw * 0.4)}px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(noteName(m), x + kw / 2, top + kh - 8);
      }
    }

    // Ombre portée des touches noires
    for (const [, k] of this.keys) {
      if (!k.black) continue;
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      roundRect(ctx, k.x + 2, top, k.w, H * 0.63 + 5, 4);
      ctx.fill();
    }

    // Touches noires
    for (const [m, k] of this.keys) {
      if (!k.black) continue;
      const press = s.pressed.get(m);
      const auto = s.auto.get(m);
      const down = !!(press || auto);
      const kh = H * 0.63 - (down ? 0 : 2);
      const r = Math.min(4, k.w / 4);
      const grad = ctx.createLinearGradient(0, top, 0, top + kh);
      if (down) {
        const col = press ? (press === 'good' ? GOOD.key : press === 'wrong' ? WRONG : FREE) : (HAND_COLORS[auto] || HAND_COLORS.A).key;
        grad.addColorStop(0, col);
        grad.addColorStop(1, '#1c1c1e');
      } else {
        grad.addColorStop(0, '#2c2c30');
        grad.addColorStop(1, '#0a0a0c');
      }
      ctx.fillStyle = grad;
      keyShape(ctx, k.x, top, k.w, kh, r);
      ctx.fill();

      if (!down) {
        // Reflet sur le dessus et bord avant
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        roundRect(ctx, k.x + k.w * 0.18, top + 2, k.w * 0.64, kh * 0.72, 3);
        ctx.fill();
        ctx.fillStyle = '#3a3a3f';
        keyShape(ctx, k.x + 1, top + kh - 7, k.w - 2, 7, r);
        ctx.fill();
      }

      const exp = s.expected.get(m);
      if (exp && !down) {
        ctx.globalAlpha = pulse;
        ctx.fillStyle = (HAND_COLORS[exp] || HAND_COLORS.A).key;
        keyShape(ctx, k.x, top, k.w, kh, r);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      if (s.marks) this.markKey(s, m, k.x, top, k.w, kh, r, true);
    }

    // Ombre sous la feutrine
    const sh = ctx.createLinearGradient(0, top, 0, top + 10);
    sh.addColorStop(0, 'rgba(0,0,0,0.45)');
    sh.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = sh;
    ctx.fillRect(0, top, w, 10);
  }
}
