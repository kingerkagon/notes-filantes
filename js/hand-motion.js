// Mouvement des mains : où se trouvent les doigts et la paume à chaque instant, sans dessin.
//
// La paume est calculée sur une grille de temps, gardée en mémoire, puis lissée : sans cela, un doigt qui lâche une
// touche éloignée ferait sauter ou pivoter tout le poignet en une image. Longueurs en mètres, x depuis le Do le plus
// grave du calcul (keyPos = 0), y depuis le bord avant du clavier.

import { keyPos, handAt } from './fingering.js';
import { KEY, solvePalm, settleTips, solveHand, localTips } from './hand-pose.js';

// Avancée naturelle de chaque doigt sur les touches blanches (fraction de la hauteur du clavier)
const REACH = [0, 0.93, 0.75, 0.71, 0.74, 0.81];
const REACH_BLACK = [0, 0.58, 0.46, 0.43, 0.45, 0.51];
export const BODY = (keyPos(63) + 0.5) * KEY; // le pianiste est assis au milieu du piano

const STEP = 1 / 30; // pas de la grille (secondes)
const BLUR = 0.08; // lissage du poignet (écart type, secondes)
const SPAN = 2.5 * BLUR;

const TIP_BLUR = 0.05; // lissage des doigts : aucun ne se plie ni ne se déplie en une image

const xOf = (tip) => (tip + 0.5) * KEY;
// Pouce sur une noire : toute la main avance, les autres doigts jouent plus loin sur les blanches
function yOf(f, depth, kb) {
  const white = REACH[f] - (f > 1 ? 0.13 * depth[1] : 0);
  return kb * (1 - white - (REACH_BLACK[f] - white) * depth[f]);
}

// Où le doigt peut jouer autour de ce point, [vers le bord, vers le fond] : sur une blanche, puis sur une noire
const SLACK = [[0.13, 0.15], [0.09, 0.17]];
const THUMB = [[0.05, 0.2], [0.04, 0.12]];
const slackOf = (depth, kb) => depth.map((d, f) => {
  const [white, black] = f === 1 ? THUMB : SLACK;
  return white.map((v, i) => kb * (v + (black[i] - v) * d));
});

const STAY = 0.7; // attachement de la paume aux touches tenues (0 : aucun, 1 : total)
const LINK = 0.7; // part du geste d'un doigt qui entraîne son voisin (tendons communs)

// Bouts des doigts visés, et doigts que la paume cherche à couvrir
function targets(state, kb) {
  const { tips, depth, free, press, lift, wind, palm } = state;
  const want = [null];
  const under = [null];
  const loose = [0];
  // Un doigt libre suit un peu ses voisins ; le pouce est plus indépendant
  const linked = (list, f) => {
    let v = 0;
    for (const g of [f - 1, f + 1]) if (g >= 1 && g <= 5) v = Math.max(v, list[g] * (f === 1 || g === 1 ? LINK * 0.4 : LINK));
    return list[f] + Math.max(0, v - list[f]) * free[f];
  };
  for (let f = 1; f <= 5; f++) {
    // Doigt qui joue : touche enfoncée ; les autres, au-dessus des touches
    const z = 0.0105 + depth[f] * 0.011 - linked(press, f) * 0.007 + linked(lift, f) * 0.016;
    want.push([xOf(tips[f]), yOf(f, depth, kb) + linked(wind, f) * 0.25 * KEY, z]);
    // La paume glisse déjà vers la suite, mais reste au-dessus des touches encore tenues
    const stay = palm.hold[f] * STAY;
    const ahead = [xOf(palm.tips[f]), yOf(f, palm.depth, kb), 0.0085 + palm.depth[f] * 0.011];
    under.push(ahead.map((v, i) => v + (want[f][i] - v) * stay));
    loose.push(Math.min(palm.free[f], 1 - stay));
  }
  return { state, want, under, loose };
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
  if (!g || g.kb !== kb || g.rig !== rig || g.poses.size > 3000) grids.set(plan, (g = { kb, rig, poses: new Map(), tips: new Map() }));
  let p = g.poses.get(i);
  if (!p) {
    p = {};
    const both = instant(plan, i * STEP, kb);
    for (const [hand, { state, want, under, loose, other }] of Object.entries(both)) {
      const s = hand === 'R' ? -1 : 1; // calcul en main gauche, la droite dans un miroir
      const flip = (q) => q && [q[0] * s, q[1], q[2]];
      p[hand] = solvePalm(rig, want.map(flip), state.free, BODY * s, {
        other: other && { edge: other.edge * s, mid: other.mid * s, k: other.k },
        slack: slackOf(state.palm.depth, kb),
        palm: { want: under.map(flip), free: loose, hold: state.palm.hold },
      });
      // Appui : la main descend un peu et se penche du côté des doigts qui jouent
      const down = state.press.slice(1);
      p[hand].load = Math.max(...down);
      p[hand].side = down.reduce((a, v, k) => a + v * (2 - k), 0) / 2 / Math.max(1, down.reduce((a, v) => a + v, 0));
    }
    g.poses.set(i, p);
  }
  return p;
}

// Ce qui rend le geste vivant : la main s'allège en se déplaçant, pèse et se penche en jouant, et n'est jamais figée.
// La dérive ne dépend que de l'instant du morceau : en pause, la main est immobile.
function alive({ x, y, yaw, z, armYaw, load, side, speed }, t, seed) {
  const wave = (period, phase) => Math.sin((t / period) * 2 * Math.PI + phase + seed);
  const arc = 1 - Math.exp(-((speed / 0.25) ** 2));
  return {
    x: x + 0.05 * KEY * (wave(3.7, 0) + 0.6 * wave(2.3, 2)),
    y: y + 0.09 * KEY * (wave(4.9, 1) + 0.6 * wave(2.9, 4)),
    yaw: yaw + 0.012 * wave(5.3, 3),
    z: z + arc * 0.009 - load * 0.004 + 0.0008 * wave(3.1, 5),
    roll: side * 0.13 + 0.012 * wave(4.3, 2),
    armYaw,
  };
}

// Mains à l'instant t, paume lissée, doigts pas encore
function posed(plan, t, kb, rig) {
  const both = instant(plan, t, kb);
  const sum = {};
  let total = 0;
  let skew = 0; // grille décalée par rapport à t : à retirer de la vitesse
  for (let i = Math.ceil((t - SPAN) / STEP); i * STEP <= t + SPAN; i++) {
    const w = Math.exp(-(((i * STEP - t) / BLUR) ** 2) / 2);
    total += w;
    skew += w * (i * STEP - t);
    const p = gridAt(plan, i, kb, rig);
    for (const hand of Object.keys(both)) {
      const o = (sum[hand] ||= { x: 0, y: 0, yaw: 0, z: 0, armYaw: 0, load: 0, side: 0, speed: 0 });
      for (const k of Object.keys(o)) if (k !== 'speed') o[k] += p[hand][k] * w;
      o.speed += (p[hand].x * w * (i * STEP - t)) / BLUR ** 2; // dérivée du lissage
    }
  }
  for (const hand of Object.keys(both)) {
    for (const k of Object.keys(sum[hand])) sum[hand][k] /= total;
    sum[hand].speed -= (sum[hand].x * skew) / total / BLUR ** 2;
    const h = both[hand];
    h.pose = alive(sum[hand], t, hand === 'R' ? 1.7 : 0);
    const flip = (p) => p && (hand === 'R' ? [-p[0], p[1], p[2]] : p);
    h.want = settleTips(rig, h.want.map(flip), h.pose, slackOf(h.state.depth, kb)).map(flip);
  }
  return both;
}

// Bouts des doigts vus de la paume, sur la même grille de temps
function tipsAt(plan, i, kb, rig) {
  gridAt(plan, i, kb, rig);
  const { tips } = grids.get(plan);
  let p = tips.get(i);
  if (!p) {
    p = {};
    for (const [hand, { state, want, other, pose }] of Object.entries(posed(plan, i * STEP, kb, rig))) {
      const s = hand === 'R' ? -1 : 1;
      const o = other && { edge: other.edge * s, mid: other.mid * s, k: other.k };
      p[hand] = localTips(solveHand(rig, want.map((q) => q && [q[0] * s, q[1], q[2]]), state.free, BODY * s, { black: state.depth, other: o, pose }).tips, pose);
    }
    tips.set(i, p);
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
  if (!rig) return instant(plan, t, kb);
  const both = posed(plan, t, kb, rig);
  for (const { pose } of Object.values(both)) pose.calm = [null, ...[1, 2, 3, 4, 5].map(() => [0, 0, 0])];
  let total = 0;
  for (let i = Math.ceil((t - 2.5 * TIP_BLUR) / STEP); i * STEP <= t + 2.5 * TIP_BLUR; i++) {
    const w = Math.exp(-(((i * STEP - t) / TIP_BLUR) ** 2) / 2);
    total += w;
    const tips = tipsAt(plan, i, kb, rig);
    for (const [hand, { pose }] of Object.entries(both)) for (let f = 1; f <= 5; f++) for (let c = 0; c < 3; c++) pose.calm[f][c] += tips[hand][f][c] * w;
  }
  for (const { pose } of Object.values(both)) for (let f = 1; f <= 5; f++) for (let c = 0; c < 3; c++) pose.calm[f][c] /= total;
  return both;
}
