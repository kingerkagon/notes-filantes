// Primitives de dessin de la notation musicale sur canvas.
// Unité : sp = interligne (distance entre deux lignes de la portée), en pixels.

export const STAFF = {
  treble: { top: 38, bottom: 30 }, // Fa5 (ligne du haut) … Mi4 (ligne du bas)
  bass: { top: 26, bottom: 18 }, // La3 … Sol2
};

// Ordonnée d'une position diatonique sur une portée dont la ligne du haut est en y = topY
export const stepY = (step, clef, topY, sp) => topY + ((STAFF[clef].top - step) * sp) / 2;

export function drawStaff(ctx, x0, x1, topY, sp, color) {
  ctx.fillStyle = color;
  const t = Math.max(1, sp * 0.1);
  for (let i = 0; i < 5; i++) ctx.fillRect(x0, Math.round(topY + i * sp - t / 2), x1 - x0, t);
}

export function drawLedgers(ctx, x, step, clef, topY, sp, color, halfWidth) {
  const { top, bottom } = STAFF[clef];
  ctx.fillStyle = color;
  const t = Math.max(1, sp * 0.12);
  const line = (s) => ctx.fillRect(x - halfWidth, stepY(s, clef, topY, sp) - t / 2, halfWidth * 2, t);
  for (let s = top + 2; s <= step; s += 2) line(s);
  for (let s = bottom - 2; s >= step; s -= 2) line(s);
}

// Tête de note : pleine (noire et plus court), creuse (blanche), ronde
export function drawHead(ctx, x, y, sp, type, color) {
  const rx = sp * 0.66;
  const ry = sp * 0.46;
  ctx.fillStyle = color;
  ctx.beginPath();
  if (type === 'w') {
    ctx.ellipse(x, y, rx * 1.12, ry * 1.05, 0, 0, Math.PI * 2);
    ctx.ellipse(x, y, rx * 0.42, ry * 0.78, 0.9, 0, Math.PI * 2);
    ctx.fill('evenodd');
    return;
  }
  ctx.ellipse(x, y, rx, ry, -0.38, 0, Math.PI * 2);
  if (type === 'h') {
    ctx.ellipse(x, y, rx * 0.78, ry * 0.42, -0.6, 0, Math.PI * 2);
    ctx.fill('evenodd');
  } else ctx.fill();
}
export const headRx = (sp) => sp * 0.66;

export function drawStem(ctx, x, y1, y2, sp, color) {
  ctx.fillStyle = color;
  const w = Math.max(1, sp * 0.12);
  ctx.fillRect(x - w / 2, Math.min(y1, y2), w, Math.abs(y2 - y1));
}

// Crochets d'une note isolée (1 pour croche, 2 pour double, 3 pour triple)
export function drawFlags(ctx, x, tipY, count, up, sp, color) {
  ctx.fillStyle = color;
  const dir = up ? 1 : -1;
  for (let i = 0; i < count; i++) {
    const y = tipY + dir * i * sp * 0.85;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.bezierCurveTo(x + sp * 0.1, y + dir * sp * 0.9, x + sp * 1.25, y + dir * sp * 1.2, x + sp * 0.95, y + dir * sp * 2.6);
    ctx.bezierCurveTo(x + sp * 1.05, y + dir * sp * 1.65, x + sp * 0.35, y + dir * sp * 1.25, x, y + dir * sp * 1.05);
    ctx.closePath();
    ctx.fill();
  }
}

export function drawBeam(ctx, x1, y1, x2, y2, sp, color) {
  const h = sp * 0.48;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x1, y1 - h / 2);
  ctx.lineTo(x2, y2 - h / 2);
  ctx.lineTo(x2, y2 + h / 2);
  ctx.lineTo(x1, y1 + h / 2);
  ctx.closePath();
  ctx.fill();
}

// Altérations : 1 dièse, -1 bémol, 0 bécarre, 2 double dièse, -2 double bémol. (x, y) = centre.
export function accidentalWidth(alter, sp) {
  return { 1: 1.1, '-1': 0.9, 0: 0.75, 2: 1, '-2': 1.6 }[alter] * sp;
}

export function drawAccidental(ctx, x, y, alter, sp, color) {
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  const thin = Math.max(1, sp * 0.11);
  const thick = sp * 0.36;
  const slant = (xa, xb, yc) => {
    ctx.beginPath();
    ctx.moveTo(xa, yc + sp * 0.12 - thick / 2);
    ctx.lineTo(xb, yc - sp * 0.12 - thick / 2);
    ctx.lineTo(xb, yc - sp * 0.12 + thick / 2);
    ctx.lineTo(xa, yc + sp * 0.12 + thick / 2);
    ctx.closePath();
    ctx.fill();
  };
  if (alter === 1) {
    ctx.fillRect(x - sp * 0.24 - thin / 2, y - sp * 1.2, thin, sp * 2.5);
    ctx.fillRect(x + sp * 0.24 - thin / 2, y - sp * 1.35, thin, sp * 2.5);
    slant(x - sp * 0.52, x + sp * 0.52, y - sp * 0.4);
    slant(x - sp * 0.52, x + sp * 0.52, y + sp * 0.4);
  } else if (alter === -1 || alter === -2) {
    const flat = (fx) => {
      ctx.fillRect(fx - sp * 0.3 - thin / 2, y - sp * 1.75, thin, sp * 2.25);
      ctx.beginPath();
      ctx.moveTo(fx - sp * 0.3, y + sp * 0.5);
      ctx.bezierCurveTo(fx + sp * 0.2, y + sp * 0.15, fx + sp * 0.75, y - sp * 0.3, fx + sp * 0.35, y - sp * 0.55);
      ctx.bezierCurveTo(fx + sp * 0.05, y - sp * 0.72, fx - sp * 0.25, y - sp * 0.35, fx - sp * 0.3, y - sp * 0.25);
      ctx.lineTo(fx - sp * 0.3, y - sp * 0.05);
      ctx.bezierCurveTo(fx - sp * 0.1, y - sp * 0.4, fx + sp * 0.35, y - sp * 0.5, fx + sp * 0.2, y - sp * 0.15);
      ctx.bezierCurveTo(fx + sp * 0.1, y + sp * 0.1, fx - sp * 0.1, y + sp * 0.25, fx - sp * 0.3, y + sp * 0.3);
      ctx.closePath();
      ctx.fill();
    };
    if (alter === -2) {
      flat(x - sp * 0.35);
      flat(x + sp * 0.4);
    } else flat(x);
  } else if (alter === 0) {
    ctx.fillRect(x - sp * 0.26 - thin / 2, y - sp * 1.25, thin, sp * 1.95);
    ctx.fillRect(x + sp * 0.26 - thin / 2, y - sp * 0.7, thin, sp * 1.95);
    slant(x - sp * 0.26, x + sp * 0.26, y - sp * 0.38);
    slant(x - sp * 0.26, x + sp * 0.26, y + sp * 0.38);
  } else if (alter === 2) {
    ctx.lineWidth = sp * 0.22;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x - sp * 0.35, y - sp * 0.35);
    ctx.lineTo(x + sp * 0.35, y + sp * 0.35);
    ctx.moveTo(x + sp * 0.35, y - sp * 0.35);
    ctx.lineTo(x - sp * 0.35, y + sp * 0.35);
    ctx.stroke();
  }
}

export function drawDot(ctx, x, y, sp, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, sp * 0.2, 0, Math.PI * 2);
  ctx.fill();
}

// Silences. (x, topY) : centre horizontal et ligne du haut de la portée.
export function drawRest(ctx, x, topY, type, sp, color) {
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  const mid = topY + sp * 2;
  if (type === 'w') {
    ctx.fillRect(x - sp * 0.65, topY + sp, sp * 1.3, sp * 0.5); // pendue sous la 4e ligne
  } else if (type === 'h') {
    ctx.fillRect(x - sp * 0.65, mid - sp * 0.5, sp * 1.3, sp * 0.5); // posée sur la 3e ligne
  } else if (type === 'q') {
    ctx.lineWidth = sp * 0.3;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x - sp * 0.25, mid - sp * 1.45);
    ctx.lineTo(x + sp * 0.35, mid - sp * 0.7);
    ctx.lineTo(x - sp * 0.2, mid - sp * 0.05);
    ctx.lineTo(x + sp * 0.35, mid + sp * 0.6);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x + sp * 0.3, mid + sp * 0.62);
    ctx.quadraticCurveTo(x - sp * 0.55, mid + sp * 0.4, x - sp * 0.05, mid + sp * 1.3);
    ctx.stroke();
  } else {
    const n = type === '8' ? 1 : type === '16' ? 2 : 3;
    ctx.lineWidth = Math.max(1, sp * 0.14);
    for (let i = 0; i < n; i++) {
      const y = mid - sp * 0.5 + i * sp;
      const xx = x - i * sp * 0.22;
      ctx.beginPath();
      ctx.arc(xx - sp * 0.3, y, sp * 0.24, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(xx - sp * 0.3, y + sp * 0.15);
      ctx.quadraticCurveTo(xx + sp * 0.05, y + sp * 0.2, xx + sp * 0.4, y - sp * 0.15);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(x + sp * 0.4, mid - sp * 0.65);
    ctx.lineTo(x - sp * 0.1 - (n - 1) * sp * 0.22, mid + sp * (n - 1) + sp * 0.9);
    ctx.stroke();
  }
}

// --- Clés ---
let glyphSupport = null;
const MUSIC_FONT = '"Noto Music", "Segoe UI Symbol", "Apple Symbols", "Bravura Text", serif';

// Vérifie que l'appareil sait afficher les symboles de clé (U+1D11E, U+1D122)
function clefGlyphsAvailable() {
  if (glyphSupport !== null) return glyphSupport;
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 40;
    const g = c.getContext('2d');
    const render = (ch) => {
      g.clearRect(0, 0, 40, 40);
      g.font = `30px ${MUSIC_FONT}`;
      g.fillText(ch, 5, 32);
      return g.getImageData(0, 0, 40, 40).data.join(',');
    };
    const clef = render('\u{1D11E}');
    glyphSupport = clef !== render('\u{10FFFD}') && clef !== render('\uFFFF') && /[^0,]/.test(clef);
  } catch {
    glyphSupport = false;
  }
  return glyphSupport;
}

// Pour les tests : forcer les clés dessinées à la main (true) ou revenir à la détection (undefined)
export function forceClefFallback(v) {
  glyphSupport = v === undefined ? null : !v;
}

// Dessine un symbole mis à l'échelle de sa boîte réelle (indépendant de la police)
function drawGlyphFit(ctx, ch, x, top, height, color) {
  ctx.save();
  ctx.font = `100px ${MUSIC_FONT}`;
  const m = ctx.measureText(ch);
  const h = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
  if (!h) {
    ctx.restore();
    return false;
  }
  const k = height / h;
  ctx.font = `${100 * k}px ${MUSIC_FONT}`;
  ctx.fillStyle = color;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillText(ch, x - m.actualBoundingBoxLeft * k, top + m.actualBoundingBoxAscent * k);
  ctx.restore();
  return true;
}

export function drawClef(ctx, clef, x, topY, sp, color) {
  if (clefGlyphsAvailable()) {
    const ok = clef === 'treble'
      ? drawGlyphFit(ctx, '\u{1D11E}', x, topY - sp * 1.6, sp * 7.4, color)
      : drawGlyphFit(ctx, '\u{1D122}', x, topY - sp * 0.05, sp * 3.3, color);
    if (ok) return;
  }
  drawClefPath(ctx, clef, x, topY, sp, color);
}

// Clés dessinées à la main, si la police de l'appareil n'a pas les symboles
function drawClefPath(ctx, clef, x, topY, sp, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (clef === 'bass') {
    const y = topY + sp; // ligne du Fa
    ctx.beginPath();
    ctx.arc(x + sp * 0.45, y, sp * 0.42, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = sp * 0.32;
    ctx.beginPath();
    ctx.moveTo(x + sp * 0.3, y - sp * 0.2);
    ctx.bezierCurveTo(x + sp * 0.5, y - sp * 1.2, x + sp * 2.6, y - sp * 1.3, x + sp * 2.5, y + sp * 0.4);
    ctx.bezierCurveTo(x + sp * 2.4, y + sp * 1.8, x + sp * 1.2, y + sp * 2.6, x + sp * 0.1, y + sp * 3.1);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x + sp * 3.05, y - sp * 0.5, sp * 0.2, 0, Math.PI * 2);
    ctx.arc(x + sp * 3.05, y + sp * 0.5, sp * 0.2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    const gy = topY + sp * 3; // ligne du Sol
    const cx = x + sp * 1.3;
    ctx.lineWidth = sp * 0.22;
    ctx.beginPath();
    ctx.moveTo(cx + sp * 0.15, gy + sp * 0.4);
    ctx.bezierCurveTo(cx - sp * 0.7, gy + sp * 0.4, cx - sp * 0.7, gy - sp * 0.9, cx + sp * 0.2, gy - sp * 0.95);
    ctx.bezierCurveTo(cx + sp * 1.2, gy - sp * 1, cx + sp * 1.3, gy + sp * 1.1, cx + sp * 0.1, gy + sp * 1.15);
    ctx.bezierCurveTo(cx - sp * 1.4, gy + sp * 1.2, cx - sp * 1.4, gy - sp * 1.2, cx - sp * 0.2, gy - sp * 2.1);
    ctx.bezierCurveTo(cx + sp * 0.8, gy - sp * 2.9, cx + sp * 0.9, gy - sp * 4.2, cx + sp * 0.35, gy - sp * 4.6);
    ctx.bezierCurveTo(cx - sp * 0.2, gy - sp * 4.6, cx - sp * 0.35, gy - sp * 3.6, cx - sp * 0.1, gy - sp * 2.6);
    ctx.lineTo(cx + sp * 0.45, gy + sp * 2.3);
    ctx.bezierCurveTo(cx + sp * 0.55, gy + sp * 3.1, cx - sp * 0.35, gy + sp * 3.2, cx - sp * 0.45, gy + sp * 2.6);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx - sp * 0.15, gy + sp * 2.55, sp * 0.33, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// Armure : dièses ou bémols aux positions données ; renvoie la largeur occupée
export function drawKeySignature(ctx, x, steps, alter, clef, topY, sp, color) {
  const w = accidentalWidth(alter, sp) + sp * 0.15;
  steps.forEach((s, i) => drawAccidental(ctx, x + w * i + w / 2, stepY(s, clef, topY, sp), alter, sp, color));
  return steps.length * w;
}

export function drawTimeSignature(ctx, x, num, den, topY, sp, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.font = `800 ${sp * 2.35}px Georgia, "Times New Roman", serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(num), x, topY + sp * 1.02);
  ctx.fillText(String(den), x, topY + sp * 3.02);
  ctx.restore();
}
