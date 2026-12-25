// Dessin des mains posées sur le clavier (mode « Mains »).

import { HAND_COLORS } from './renderer.js';
import { keyPos, handAt } from './fingering.js';

const FONT = '-apple-system, "SF Pro Text", "Segoe UI Variable Text", system-ui, sans-serif';
// Avancée naturelle de chaque doigt sur les touches blanches (fraction de la hauteur du clavier)
const REACH = [0, 0.86, 0.77, 0.74, 0.77, 0.83];
const REACH_BLACK = 0.5;

let layer = null; // calque : la main est dessinée opaque, puis posée en transparence

/**
 * @param r Renderer (positions des touches)
 * @param plan { R: poses, L: poses }
 * @param opts { time, strong(hand) : main travaillée ou écoutée (l'autre est estompée) }
 */
export function drawHands(r, plan, { time, strong }) {
  for (const hand of ['L', 'R']) {
    const state = handAt(plan[hand], time);
    if (state) drawHand(r, state, hand, strong(hand));
  }
}

function drawHand(r, state, hand, strong) {
  const { ctx, kbTop, kbH, palmH, whiteWidth: ww } = r;
  const side = hand === 'L' ? -1 : 1;
  const color = HAND_COLORS[hand];
  const first = keyPos(r.range.lo);
  const px = (pos) => (pos - first + 0.5) * ww;
  const H = kbH + palmH;

  const tips = [];
  for (let f = 1; f <= 5; f++) {
    const y = REACH[f] + (REACH_BLACK - REACH[f]) * state.depth[f];
    tips[f] = { x: px(state.tips[f]), y: kbH * y };
  }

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

  // Numéro de chaque doigt : plein quand il joue, discret sinon
  const rad = Math.max(5.5, Math.min(12, u * 0.36));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let f = 1; f <= 5; f++) {
    const { x } = tips[f];
    const y = kbTop + tips[f].y;
    const on = state.playing.has(f);
    ctx.globalAlpha = strong ? 1 : 0.45;
    if (on) {
      ctx.shadowColor = color.glow;
      ctx.shadowBlur = 14;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(x, y, rad * 1.12, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = 2;
      ctx.strokeStyle = color.bottom;
      ctx.stroke();
    }
    ctx.fillStyle = on ? '#1c1c1e' : 'rgba(255,255,255,0.92)';
    ctx.font = `700 ${Math.round(rad * (on ? 1.45 : 1.25))}px ${FONT}`;
    ctx.fillText(String(f), x, y + 0.5);
  }
  ctx.restore();
}
