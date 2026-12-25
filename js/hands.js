// Dessin des mains posées sur le clavier (mode « Mains »).

import { HAND_COLORS } from './renderer.js';
import { keyPos, handAt } from './fingering.js';
import { renderHand } from './hand-gl.js';

const FONT = '-apple-system, "SF Pro Text", "Segoe UI Variable Text", system-ui, sans-serif';
// Avancée naturelle de chaque doigt sur les touches blanches (fraction de la hauteur du clavier)
const REACH = [0, 0.89, 0.79, 0.76, 0.78, 0.84];
const REACH_BLACK = 0.53;

let layer = null; // calque : la main est dessinée opaque, puis posée en transparence

export const handLook = { skin: 'golden' }; // teinte choisie dans les réglages

/**
 * @param r Renderer (positions des touches)
 * @param plan { R: poses, L: poses }
 * @param opts { time, strong(hand) : main travaillée ou écoutée (l'autre est estompée) }
 */
export function drawHands(r, plan, { time, strong }) {
  for (const hand of ['L', 'R']) {
    const state = handAt(plan[hand], time);
    if (!state) continue;
    const tips = tipsOf(r, state);
    if (!drawReal(r, tips, state, hand, strong(hand))) drawSimple(r, tips, hand, strong(hand));
    drawNumbers(r, tips, state, hand, strong(hand));
  }
}

// Bouts des doigts à l'écran, y compté depuis le haut du clavier
function tipsOf(r, state) {
  const first = keyPos(r.range.lo);
  const tips = [];
  for (let f = 1; f <= 5; f++) {
    const y = REACH[f] + (REACH_BLACK - REACH[f]) * state.depth[f];
    tips[f] = { x: (state.tips[f] - first + 0.5) * r.whiteWidth, y: r.kbH * y };
  }
  return tips;
}

// Squelette : la paume suit les doigts, les articulations se placent entre la paume et les touches.
// Rayons et longueurs en largeurs de touche, d'après une main adulte (touche blanche : 23 mm).
const KNUCKLES = [null, null, [-1.28, 0.12], [-0.4, 0], [0.46, 0.16], [1.24, 0.5]];
const RADII = [null, [0.52, 0.44, 0.42, 0.36], [0.44, 0.4, 0.345, 0.3], [0.45, 0.41, 0.355, 0.31], [0.43, 0.385, 0.335, 0.295], [0.38, 0.33, 0.29, 0.255]];
function skeleton(tips, side, ww, screenW) {
  const at = (f) => ({ x: (tips[f].x / ww) * side, y: tips[f].y / ww });
  const t = [null, 1, 2, 3, 4, 5].map((f) => f && at(f));
  // Milieu des quatre doigts longs. Quand la main s'ouvre, c'est elle qui se décale vers le pouce et avance
  // sur les touches : le pouce ne s'allonge pas, l'auriculaire s'incline de l'autre côté.
  let cx = (t[2].x + t[3].x + t[4].x + t[5].x) / 4;
  const open = Math.max(0, Math.min(1, (t[5].x - t[1].x - 4.4) / 2.6));
  const thumbReach = 2.95 + 0.85 * open;
  const tooFar = cx - t[1].x - thumbReach;
  if (tooFar > 0) cx -= Math.max(0, tooFar - Math.max(0, t[5].x - (cx - tooFar) - 3.9) * 0.5);
  const ky = (t[2].y + t[3].y + t[4].y) / 3 + 2.55 - 0.55 * open;
  // L'avant-bras vient du corps, au milieu du clavier
  const mid = ((screenW / 2 / ww) * side - cx) * 0.07;
  const lean = Math.max(-0.9, Math.min(0.9, mid));
  const wrist = { x: cx - 0.1 + lean, y: ky + 4 };
  const joints = [];
  const mcp = [];
  for (let f = 1; f <= 5; f++) {
    const r = RADII[f];
    const tip = t[f];
    let pts;
    if (f === 1) {
      // Pouce : part du poignet, s'écarte puis revient vers sa touche, plus bas que les autres doigts
      const base = { x: cx - 1.75 + lean * 0.5, y: ky + 2.1 };
      const dx = tip.x - base.x;
      const dy = tip.y - base.y;
      const out = -0.34 - Math.max(0, dx) * 0.12;
      pts = [
        [base.x, base.y, 0.62],
        [base.x + dx * 0.46 + out, base.y + dy * 0.44, 0.6],
        [base.x + dx * 0.76 + out * 0.62, base.y + dy * 0.74, 0.48],
        [tip.x, tip.y, 0.26],
      ];
    } else {
      const k = KNUCKLES[f];
      const base = { x: cx + k[0] * (1 + 0.14 * open), y: ky + k[1] }; // les jointures s'écartent un peu
      const dx = tip.x - base.x;
      const dy = tip.y - base.y;
      // Doigt arrondi : plus il est tendu, plus il s'aplatit
      const curl = Math.max(0, Math.min(1, (3.9 - Math.hypot(dx, dy)) / 1.4));
      pts = [
        [base.x, base.y, 0.5],
        [base.x + dx * 0.5, base.y + dy * (0.5 + 0.03 * curl), 0.74 + 0.26 * curl],
        [base.x + dx * 0.79, base.y + dy * (0.78 + 0.03 * curl), 0.6 + 0.12 * curl],
        [tip.x, tip.y, 0.3],
      ];
    }
    mcp[f] = pts[0];
    pts.forEach((p, i) => joints.push(...p, r[i]));
  }
  const palm = [];
  const bone = (a, ra, b, rb) => palm.push(a[0], a[1], a[2], ra, b[0], b[1], b[2], rb);
  for (let f = 2; f <= 5; f++) bone([mcp[f][0], mcp[f][1], 0.68], f === 5 ? 0.46 : 0.52, [wrist.x + (f - 3.4) * 0.42, wrist.y, 0.6], 0.72);
  // Peau tendue entre le pouce et l'index
  const th = [joints[4], joints[5]];
  bone([mcp[2][0] + 0.25, mcp[2][1] + 0.95, 0.5], 0.6, [mcp[1][0] + (th[0] - mcp[1][0]) * 0.6 + 0.3, mcp[1][1] + (th[1] - mcp[1][1]) * 0.6 + 0.1, 0.36], 0.62);
  bone(mcp[1], 0.6, [wrist.x - 0.75, wrist.y, 0.45], 0.7);
  bone([wrist.x, wrist.y, 0.5], 1.22, [wrist.x + lean * 1.5, wrist.y + 5, 0.55], 1.5);
  return { joints, palm, cx };
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

function drawReal(r, tips, state, hand, strong) {
  const { ctx, kbTop, kbH, palmH, whiteWidth: ww } = r;
  const side = hand === 'L' ? -1 : 1;
  const { joints, palm } = skeleton(tips, side, ww, r.w);
  const xs = tips.slice(1).map((t) => t.x / ww);
  const c = xs.reduce((a, b) => a + b) / 5;
  // Cadre autour de la main, coupé aux bords de l'écran
  const x0 = Math.max(0, Math.min(...xs, c - 2.4) - 1.4);
  const x1 = Math.min(r.w / ww, Math.max(...xs, c + 2.4) + 1.4);
  const y0 = Math.max(0, Math.min(...tips.slice(1).map((t) => t.y / ww)) - 0.7);
  const y1 = (kbH + palmH) / ww;
  if (x1 - x0 < 0.2) return true;
  const dpr = ctx.getTransform().a || 1;
  const box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  const image = renderHand(hand, { joints, palm, box, scale: ww * dpr, skin: handLook.skin, rim: rgb(HAND_COLORS[hand].bottom) });
  if (!image) return false;
  ctx.save();
  ctx.globalAlpha = strong ? 0.96 : 0.38;
  ctx.drawImage(image, x0 * ww, kbTop + y0 * ww, image.width / dpr, image.height / dpr);
  ctx.restore();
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
    const y = kbTop + tips[f].y - u * 0.36 - rad * 1.15;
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
