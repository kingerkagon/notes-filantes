// Dessin des mains posées sur le clavier (mode « Mains »).

import { HAND_COLORS } from './renderer.js';
import { keyPos } from './fingering.js';
import { renderHand, loadHands, handRig, handFailed } from './hand-gl.js';
import { KEY } from './hand-pose.js';
import { handFrame, BODY } from './hand-motion.js';

const FONT = '-apple-system, "SF Pro Text", "Segoe UI Variable Text", system-ui, sans-serif';
let layer = null; // calque : la main est dessinée opaque, puis posée en transparence

export const handLook = { skin: 'golden' }; // teinte choisie dans les réglages

/**
 * @param r Renderer (positions des touches)
 * @param plan { R: poses, L: poses }
 * @param opts { time, strong(hand) : main travaillée ou écoutée (l'autre est estompée),
 *   numbers : afficher le numéro des doigts }
 */
export function drawHands(r, plan, { time, strong, numbers }) {
  const m = KEY / r.whiteWidth; // mètres par pixel
  const left = keyPos(r.range.lo) * KEY; // bord gauche de l'écran sur le clavier
  const frame = handFrame(plan, time, r.kbH * m, handRig());
  if (!handRig()) loadHands();
  for (const hand of ['L', 'R']) {
    const h = frame[hand];
    if (!h) continue;
    const tips = h.want.map((p) => p && { x: (p[0] - left) / m, y: r.kbH - p[1] / m });
    if (!drawReal(r, tips, h, left, hand, strong(hand))) drawSimple(r, tips, hand, strong(hand));
    if (numbers) drawNumbers(r, tips, h.state, hand, strong(hand));
  }
}

// Main en 3D. Renvoie false si l'appareil ne le permet pas (dessin simplifié à la place)
function drawReal(r, tips, { state, want, other, pose }, left, hand, strong) {
  const { ctx, kbTop, kbH, palmH, whiteWidth: ww } = r;
  const m = KEY / ww;
  if (!pose && !handFailed()) return true; // modèle en cours de chargement
  const points = want.map((p) => p && [p[0] - left, p[1], p[2]]);
  const xs = points.slice(1).map((t) => t[0]);
  // Cadre : la main et l'avant-bras, coupés aux bords de l'écran
  const x0 = Math.max(0, Math.min(...xs) - 0.13);
  const x1 = Math.min(r.w * m, Math.max(...xs) + 0.13);
  const y0 = -palmH * m;
  const y1 = kbH * m + 0.03;
  if (x1 - x0 < 0.005) return true;
  const dpr = ctx.getTransform().a || 1;
  const image = renderHand(hand, {
    tips: points,
    free: state.free,
    black: state.depth,
    pose: pose && { ...pose, x: pose.x - (hand === 'R' ? -left : left) },
    other: other && { ...other, edge: other.edge - left, mid: other.mid - left },
    bodyX: BODY - left,
    box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 },
    scale: dpr / m,
    skin: handLook.skin,
  });
  if (image === null) return false;
  if (!image) return true; // modèle en cours de chargement
  ctx.save();
  ctx.globalAlpha = strong ? 1 : 0.4;
  ctx.drawImage(image.canvas, x0 / m, kbTop + kbH - y1 / m, (x1 - x0) / m, (y1 - y0) / m);
  ctx.restore();
  // Numéros : au bout des doigts tels qu'ils sont dessinés (vue inclinée de 14 %)
  for (let f = 1; f <= 5; f++) tips[f] = { x: image.tips[f][0] / m, y: kbH - (image.tips[f][1] + image.tips[f][2] * 0.14) / m };
  return true;
}

// Numéro de chaque doigt, juste devant l'ongle : plein quand il joue, discret sinon
function drawNumbers(r, tips, state, hand, strong) {
  const { ctx, kbTop, whiteWidth: ww } = r;
  const color = HAND_COLORS[hand];
  const u = Math.min(ww, 40);
  const rad = Math.max(5, Math.min(12, u * 0.34));
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let f = 1; f <= 5; f++) {
    const on = state.playing.has(f);
    const x = tips[f].x;
    const y = kbTop + tips[f].y - u * 0.3 - rad * 1.2;
    ctx.globalAlpha = strong ? 1 : 0.45;
    ctx.shadowColor = color.glow;
    ctx.shadowBlur = on ? 14 : 0;
    ctx.fillStyle = on ? color.bottom : 'rgba(28,28,34,0.62)';
    ctx.beginPath();
    ctx.arc(x, y, on ? rad * 1.12 : rad * 0.82, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    if (on) {
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${Math.round(rad * (on ? 1.45 : 1.1))}px ${FONT}`;
    ctx.fillText(String(f), x, y + 0.5);
  }
  ctx.restore();
}

// Dessin simplifié, pour les appareils sans WebGL
function drawSimple(r, tips, hand, strong) {
  const { ctx, kbTop, kbH, palmH, whiteWidth: ww } = r;
  const side = hand === 'L' ? -1 : 1;
  const color = HAND_COLORS[hand];
  const H = kbH + palmH;

  // Paume : centrée sous les quatre doigts longs, sans s'élargir quand la main s'ouvre
  const u = Math.min(ww, 40);
  const palmX = (tips[2].x + tips[3].x + tips[4].x + tips[5].x) / 4;
  const knuckleY = kbH + palmH * 0.42;
  const knuckle = (f) => ({ x: palmX + (f - 3.5) * u * 0.8 * side, y: knuckleY + (f === 5 ? palmH * 0.12 : f === 3 ? -palmH * 0.05 : 0) });
  const thumbBase = { x: palmX - 1.75 * u * side, y: H + palmH * 0.1 };

  const dpr = ctx.getTransform().a || 1;
  layer ||= document.createElement('canvas');
  const lw = Math.ceil(r.w * dpr);
  const lh = Math.ceil(H * dpr);
  if (layer.width !== lw || layer.height !== lh) {
    layer.width = lw;
    layer.height = lh;
  }
  const g = layer.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, r.w, H);
  g.lineCap = 'round';
  g.lineJoin = 'round';

  const thick = u * 0.66;
  const silhouette = (grow) => {
    for (let f = 1; f <= 5; f++) {
      const base = f === 1 ? thumbBase : knuckle(f);
      const tip = tips[f];
      g.lineWidth = thick * (f === 1 ? 1.12 : f === 5 ? 0.88 : 1) + grow;
      g.beginPath();
      g.moveTo(base.x, base.y);
      // Phalanges : le doigt part droit de la paume puis rejoint sa touche
      g.quadraticCurveTo(f === 1 ? tip.x - side * u * 0.25 : base.x + (tip.x - base.x) * 0.55, (base.y + tip.y) / 2, tip.x, tip.y);
      g.stroke();
    }
    g.lineWidth = u * 0.9 + grow;
    g.beginPath();
    g.moveTo(knuckle(2).x, knuckleY + u * 0.3);
    g.lineTo(knuckle(5).x, knuckleY + palmH * 0.12 + u * 0.3);
    g.lineTo(palmX + 0.95 * u * side, H + u);
    g.lineTo(palmX - 1.25 * u * side, H + u);
    g.closePath();
    g.fill();
    g.stroke();
  };
  g.strokeStyle = g.fillStyle = '#ffffff';
  silhouette(3);
  const grad = g.createLinearGradient(0, kbH * 0.4, 0, H);
  grad.addColorStop(0, color.bottom);
  grad.addColorStop(1, color.bottom);
  g.strokeStyle = g.fillStyle = grad;
  silhouette(0);

  ctx.save();
  ctx.globalAlpha = strong ? 0.74 : 0.25;
  ctx.drawImage(layer, 0, kbTop, r.w, H);
  ctx.restore();
}
