// Mouvement des mains : où se trouvent les doigts et la paume à chaque instant, sans dessin.
//
// La paume est calculée sur une grille de temps, gardée en mémoire, puis lissée : sans cela, un doigt qui lâche une
// touche éloignée ferait sauter ou pivoter tout le poignet en une image. Longueurs en mètres, x depuis le Do le plus
// grave du calcul (keyPos = 0), y depuis le bord avant du clavier.

import { keyPos, handAt } from './fingering.js';
import { KEY, solvePalm } from './hand-pose.js';

// Avancée naturelle de chaque doigt sur les touches blanches (fraction de la hauteur du clavier)
const REACH = [0, 0.93, 0.75, 0.71, 0.74, 0.81];
const REACH_BLACK = [0, 0.58, 0.46, 0.43, 0.45, 0.51];
export const BODY = (keyPos(63) + 0.5) * KEY; // le pianiste est assis au milieu du piano

const STEP = 1 / 30; // pas de la grille (secondes)
const BLUR = 0.06; // lissage du poignet (écart type, secondes)
const SPAN = 2.5 * BLUR;

const xOf = (tip) => (tip + 0.5) * KEY;
// Pouce sur une noire : toute la main avance, les autres doigts jouent plus loin sur les blanches
function yOf(f, depth, kb) {
  const white = REACH[f] - (f > 1 ? 0.13 * depth[1] : 0);
  return kb * (1 - white - (REACH_BLACK[f] - white) * depth[f]);
}

// Bouts des doigts visés, et doigts que la paume cherche à couvrir
function targets(state, kb) {
  const { tips, depth, playing, lift, palm } = state;
  const want = [null];
  const under = [null];
  for (let f = 1; f <= 5; f++) {
    // Doigt qui joue : touche enfoncée ; les autres, juste au-dessus de la leur
    want.push([xOf(tips[f]), yOf(f, depth, kb), 0.0065 + depth[f] * 0.011 + (playing.has(f) ? -0.003 : 0.004) + lift[f] * 0.016]);
    under.push([xOf(palm.tips[f]), yOf(f, palm.depth, kb), 0.0085 + palm.depth[f] * 0.011]);
  }
  return { state, want, under };
}

// Mains proches : où commence l'autre main (rien si elles sont croisées)
function neighbours({ L, R }) {
  if (!L || !R) return {};
  const centre = ({ state, under }) => {
    let sum = 0;
    let x = 0;
    for (let f = 1; f <= 5; f++) {
      const w = 1.02 - state.palm.free[f];
      sum += w;
      x += under[f][0] * w;
    }
    return x / sum;
  };
  const l = centre(L);
  const r = centre(R);
  const k = Math.max(0, Math.min(1, (r - l) / 0.05));
  if (!k) return {};
  const mid = (l + r) / 2;
  // Une touche seulement prévue compte moins qu'une touche jouée
  const edge = ({ want, state }, side) => Math.min(...want.slice(1).map((p, i) => p[0] * side + state.free[i + 1] * 0.04)) * side;
  return { L: { edge: edge(R, 1), mid, k }, R: { edge: edge(L, -1), mid, k } };
}

function instant(plan, t, kb) {
  const both = {};
  for (const hand of ['L', 'R']) {
    const state = handAt(plan[hand], t);
    if (state) both[hand] = targets(state, kb);
  }
  const near = neighbours(both);
  for (const hand of Object.keys(both)) both[hand].other = near[hand] || null;
  return both;
}

const grids = new WeakMap(); // plan -> { kb, rig, poses : numéro d'instant -> { L, R } }

function gridAt(plan, i, kb, rig) {
  let g = grids.get(plan);
  if (!g || g.kb !== kb || g.rig !== rig || g.poses.size > 3000) grids.set(plan, (g = { kb, rig, poses: new Map() }));
  let p = g.poses.get(i);
  if (!p) {
    p = {};
    const both = instant(plan, i * STEP, kb);
    for (const [hand, { state, want, under, other }] of Object.entries(both)) {
      const s = hand === 'R' ? -1 : 1; // calcul en main gauche, la droite dans un miroir
      const flip = (q) => q && [q[0] * s, q[1], q[2]];
      p[hand] = solvePalm(rig, want.map(flip), state.free, BODY * s, {
        other: other && { edge: other.edge * s, mid: other.mid * s, k: other.k },
        palm: { want: under.map(flip), free: state.palm.free, hold: state.palm.hold },
      });
    }
    g.poses.set(i, p);
  }
  return p;
}

/**
 * Les deux mains à l'instant t : { L, R : { state (handAt), want (doigts), other (autre main), pose (paume lissée) } }.
 * @param plan planSong()
 * @param kb profondeur du clavier affiché (mètres)
 * @param rig makeRig() ; sans lui, pas de pose
 */
export function handFrame(plan, t, kb, rig) {
  const both = instant(plan, t, kb);
  if (!rig) return both;
  const sum = {};
  let total = 0;
  for (let i = Math.ceil((t - SPAN) / STEP); i * STEP <= t + SPAN; i++) {
    const w = Math.exp(-(((i * STEP - t) / BLUR) ** 2) / 2);
    total += w;
    const p = gridAt(plan, i, kb, rig);
    for (const hand of Object.keys(both)) {
      const o = (sum[hand] ||= { x: 0, y: 0, yaw: 0, z: 0, armYaw: 0 });
      for (const k of Object.keys(o)) o[k] += p[hand][k] * w;
    }
  }
  for (const hand of Object.keys(both)) {
    for (const k of Object.keys(sum[hand])) sum[hand][k] /= total;
    both[hand].pose = sum[hand];
  }
  return both;
}
