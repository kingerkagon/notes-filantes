// Double toucher à gauche ou à droite de l'écran : reculer ou avancer dans le morceau.
// Après le deuxième toucher, chaque toucher de plus au même endroit saute encore une fois.

export const SKIP_SECONDS = 10;
const HOLD = 300; // ms : au-delà, c'est un appui long
const GAP = 320; // ms entre deux touchers
const CHAIN = 600; // ms pour continuer une série de sauts
const MOVE = 14; // px : au-delà, c'est un glissement
const NEAR = 70; // px entre deux touchers

export class SkipTaps {
  constructor() {
    this.reset();
  }

  reset() {
    this.cur = null; // doigt posé
    this.last = null; // dernier toucher terminé
  }

  // Doigt posé en (x, y) à l'instant t (ms), dans une zone de largeur w ; time = position dans le morceau.
  // Renvoie null pour un toucher simple, sinon { dir, from } : sens du saut et position de départ.
  down(id, x, y, t, w, time) {
    const dir = x < w / 2 ? -1 : 1;
    const l = this.last;
    const skip = !!l && l.dir === dir && t - l.t <= (l.skip ? CHAIN : GAP) && Math.hypot(x - l.x, y - l.y) <= NEAR;
    this.last = null;
    this.cur = { id, x, y, t, dir, time, skip };
    // Le premier toucher a pu déplacer la lecture (mesure touchée) : on repart d'avant lui
    return skip ? { dir, from: l.skip ? time : l.time } : null;
  }

  move(id, x, y) {
    if (this.cur?.id === id && Math.hypot(x - this.cur.x, y - this.cur.y) > MOVE) this.cur = null;
  }

  up(id, t) {
    const c = this.cur;
    if (c?.id !== id) return;
    this.cur = null;
    if (t - c.t <= HOLD) this.last = { ...c, t };
  }
}

// Pincement : écarter les doigts (ratio > 1) agrandit, sans sortir des limites
export const pinchValue = (from, ratio, min, max) => Math.max(min, Math.min(max, from * ratio));

// Valeur proposée la plus proche
export const nearest = (list, v) => list.reduce((a, b) => (Math.abs(Math.log(b / v)) < Math.abs(Math.log(a / v)) ? b : a));

// Mesures choisies en glissant de l'une à l'autre, dans un sens ou dans l'autre
export function barSpan(from, to, first, last) {
  const fit = (n) => Math.max(first, Math.min(last, n));
  return { from: fit(Math.min(from, to)), to: fit(Math.max(from, to)) };
}

// Position dans le morceau, sans en sortir ni quitter la boucle A-B
export function clampTime(t, start, end, loop = null) {
  const lo = loop ? Math.max(start, loop.a) : start;
  const hi = loop ? Math.max(lo, Math.min(end, loop.b - 0.1)) : end;
  return Math.max(lo, Math.min(hi, t));
}

// Position après le saut, sans sortir du morceau ni de la boucle A-B
export function skipTarget(from, dir, start, end, loop = null) {
  return clampTime(from + dir * SKIP_SECONDS, start, end, loop);
}
