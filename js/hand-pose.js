// Pose anatomique d'une main sur le clavier : à partir de la place des cinq bouts de doigts, trouve la
// position du poignet et l'angle de chaque articulation (cinématique inverse).
//
// Tout est calculé pour une main gauche vue de dessus, en mètres : x vers la droite, y vers le fond du
// clavier, z vers le haut. La main droite est son reflet dans un miroir.

export const KEY = 0.0218; // largeur d'une touche blanche (23,5 mm, ramenée à la taille du modèle : main de pianiste)
const JOINTS = 26; // 25 os du modèle + avant-bras
export const WRIST = 24;
export const FOREARM = 25;
// Os de chaque doigt dans le modèle : [métacarpe, 1re, 2e, 3e phalange, bout]
export const BONES = { 1: [23, 22, 21, 20], 2: [19, 18, 17, 16, 15], 3: [14, 13, 12, 11, 10], 4: [9, 8, 7, 6, 5], 5: [4, 3, 2, 1, 0] };

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => mul(a, 1 / (len(a) || 1));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Transformations 3 x 4 (lignes) : rotation puis translation
const IDENT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const apply = (m, p) => [
  m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3],
  m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7],
  m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11],
];
const unrotate = (m, v) => [
  m[0] * v[0] + m[4] * v[1] + m[8] * v[2],
  m[1] * v[0] + m[5] * v[1] + m[9] * v[2],
  m[2] * v[0] + m[6] * v[1] + m[10] * v[2],
];
function compose(a, b) {
  const o = [];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 4; c++) {
      o.push(a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c] + a[r * 4 + 2] * b[8 + c] + (c === 3 ? a[r * 4 + 3] : 0));
    }
  }
  return o;
}
// Rotation d'angle t autour de l'axe k passant par p
function around(p, k, t) {
  const c = Math.cos(t);
  const s = Math.sin(t);
  const [x, y, z] = k;
  const d = 1 - c;
  const m = [c + x * x * d, x * y * d - z * s, x * z * d + y * s, 0, y * x * d + z * s, c + y * y * d, y * z * d - x * s, 0, z * x * d - y * s, z * y * d + x * s, c + z * z * d, 0];
  const q = apply(m, p);
  m[3] = p[0] - q[0];
  m[7] = p[1] - q[1];
  m[11] = p[2] - q[2];
  return m;
}
const UP = [0, 0, 1];
// Écartement possible de chaque doigt par rapport à son axe, relevé sur de vraies mains au piano (radians) : [vers le pouce, vers l'extérieur]
const SPREAD = { 2: [0.5, 0.3], 3: [0.32, 0.32], 4: [0.3, 0.38], 5: [0.3, 0.7] };
const SIDEWAYS = 0.2; // poids de cette limite dans le choix de la place de la paume
// Longueur visible d'un doigt long, vu de dessus (1 = tendu). Un vrai doigt garde presque toujours la même, mesurée sur des
// pianistes filmés : il joue plus ou moins loin sur la touche au lieu de se replier ou de s'étirer jusqu'à un point fixe.
export const LENGTH = 0.84;
const SHORTEST = [0.44, 0.72]; // minimum quand il joue, quand il est au repos
const LONGEST = 0.95;
const GIVE = 0.02; // de combien un doigt au repos s'efface devant l'autre main (m)
const THUMB = 300; // importance de garder le pouce à portée de sa touche
const MAX_BEND = 0.38; // angle maximal entre la main et l'avant-bras (22°)

// Mesures tirées du modèle au repos. rest : position de chaque os
export function makeRig(rest) {
  const fingers = {};
  for (const f of [2, 3, 4, 5]) {
    const [, a, b, c, t] = BONES[f].map((j) => rest[j]);
    const dir = norm(sub(t, a));
    fingers[f] = { a, b, c, t, axis: norm(cross(UP, dir)), az: Math.atan2(dir[1], dir[0]), reach: len(sub(t, a)) };
  }
  const [m, p, d, t] = BONES[1].map((j) => rest[j]);
  const dir = norm(sub(t, m));
  // Dos du pouce : tourné vers le côté libre et un peu vers le haut
  const back = norm(cross(dir, cross(norm([0.75, 0, 0.66]), dir)));
  fingers[1] = { a: m, b: p, c: d, t, axis: norm(cross(back, dir)), back, reach: len(sub(p, m)) + len(sub(d, p)) + len(sub(t, d)) };
  // Pliure où le doigt est le plus long : en deçà, il se plierait à l'envers
  for (const f of [1, 2, 3, 4, 5]) {
    const long = (q) => len(bent(fingers[f], f === 1, q).tip);
    let best = f === 1 ? -0.4 : 0;
    for (let q = best; q < 0.8; q += 0.01) if (long(q) > long(best)) best = q;
    fingers[f].straight = Math.max(best, f === 1 ? -0.4 : 0.1);
  }
  return { rest, fingers, wrist: rest[WRIST] };
}

// Bout du doigt (depuis sa base) quand les deux dernières articulations sont pliées
function bent(fg, thumb, q) {
  const r1 = around(fg.b, fg.axis, thumb ? q * 0.45 : q);
  const r2 = compose(r1, around(fg.c, fg.axis, thumb ? q * 0.9 : q * 0.62));
  return { r1, r2, tip: sub(apply(r2, fg.t), fg.a) };
}

// Pliure qui met le bout à la distance voulue
function solveBend(fg, thumb, dist) {
  let lo = fg.straight;
  let hi = thumb ? 1.5 : 2;
  for (let i = 0; i < 14; i++) {
    const q = (lo + hi) / 2;
    if (len(bent(fg, thumb, q).tip) > dist) lo = q;
    else hi = q;
  }
  return bent(fg, thumb, (lo + hi) / 2);
}

// Plie et oriente un doigt pour que son bout atteigne la cible
function poseFinger(rig, bones, f, target) {
  const base = bones[WRIST];
  const fg = rig.fingers[f];
  const thumb = f === 1;
  const v = unrotate(base, sub(target, apply(base, fg.a)));
  const { r1, r2, tip } = solveBend(fg, thumb, len(v));
  let aim;
  if (thumb) {
    const a = norm(tip);
    const b = norm(v);
    const ax = cross(a, b);
    aim = len(ax) > 1e-6 ? around(fg.a, norm(ax), Math.atan2(len(ax), dot(a, b))) : IDENT;
  } else {
    // Écarter (autour de la verticale) puis fléchir (autour de l'axe de la charnière)
    const along = Math.hypot(v[0], v[1]);
    let side = Math.atan2(v[1], v[0]) - fg.az;
    if (side > Math.PI) side -= 2 * Math.PI;
    if (side < -Math.PI) side += 2 * Math.PI;
    const u = [Math.cos(fg.az), Math.sin(fg.az), 0];
    const flex = Math.atan2(-v[2], along) - Math.atan2(-tip[2], dot(tip, u));
    aim = compose(around(fg.a, UP, side), around(fg.a, fg.axis, flex));
  }
  const root = compose(base, aim);
  const ids = BONES[f];
  if (!thumb) bones[ids[0]] = base;
  const o = thumb ? 0 : 1;
  bones[ids[o]] = root;
  bones[ids[o + 1]] = compose(root, r1);
  bones[ids[o + 2]] = compose(root, r2);
  bones[ids[o + 3]] = bones[ids[o + 2]];
}

// Demi-largeur des doigts (m), pour qu'ils ne se traversent pas
const HALF = [0, 0.0095, 0.0082, 0.0084, 0.008, 0.0068];

/**
 * Écarte les doigts voisins qui se chevauchent, vus de dessus, sur toute la longueur des deux dernières phalanges.
 * Un doigt au repos cède la place ; un doigt sur sa touche peut seulement glisser dans la largeur de celle-ci.
 */
function spread(rig, bones, tips, free, black, yaw) {
  const across = [Math.cos(yaw), Math.sin(yaw)];
  const ahead = [-across[1], across[0]];
  const moved = [0, 0, 0, 0, 0, 0];
  const outline = (f) => {
    const q = BONES[f].slice(-3).map((j) => {
      const p = apply(bones[j], rig.rest[j]);
      return [p[0] * across[0] + p[1] * across[1], p[0] * ahead[0] + p[1] * ahead[1]];
    });
    const pts = [];
    for (let i = 0; i < 2; i++) for (let k = i; k <= 4; k++) pts.push([q[i][0] + ((q[i + 1][0] - q[i][0]) * k) / 4, q[i][1] + ((q[i + 1][1] - q[i][1]) * k) / 4]);
    return pts;
  };
  for (let pass = 0; pass < 6; pass++) {
    const lines = [null];
    for (let f = 1; f <= 5; f++) lines.push(outline(f));
    const shift = [0, 0, 0, 0, 0, 0];
    for (let f = 1; f < 5; f++) {
      const need = HALF[f] + HALF[f + 1];
      let lack = 0;
      for (const p of lines[f]) {
        for (const q of lines[f + 1]) {
          const d = Math.abs(p[1] - q[1]);
          if (d < need) lack = Math.max(lack, Math.sqrt(need * need - d * d) - (p[0] - q[0]));
        }
      }
      // Le pouce qui joue peut passer sous l'index
      if (f === 1) lack *= clamp(free[1] * 2, 0, 1);
      if (lack <= 0) continue;
      const a = 0.12 + free[f];
      const b = 0.12 + free[f + 1];
      shift[f] += (lack * a) / (a + b);
      shift[f + 1] -= (lack * b) / (a + b);
    }
    for (let f = 1; f <= 5; f++) {
      const room = (black[f] > 0 ? 0.0065 - 0.0035 * black[f] : 0.0065) + free[f] * 0.04;
      const to = clamp(moved[f] + shift[f] * 0.8, -room, room);
      if (Math.abs(to - moved[f]) < 1e-5) continue;
      tips[f] = [tips[f][0] + across[0] * (to - moved[f]), tips[f][1] + across[1] * (to - moved[f]), tips[f][2]];
      moved[f] = to;
      poseFinger(rig, bones, f, tips[f]);
    }
  }
}

const TILT = compose(around([0, 0, 0], [0, 1, 0], 0.08), around([0, 0, 0], [1, 0, 0], 0.06));
// Milieu des jointures, autour duquel la main pivote, vu du poignet
const hubOf = ({ fingers, wrist }) => {
  const a = apply(TILT, sub(fingers[2].a, wrist));
  const b = apply(TILT, sub(fingers[5].a, wrist));
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
};

/**
 * Place la plus confortable de la paume : { x, y (milieu des jointures), yaw, z (poignet), armYaw }.
 * @param rig makeRig()
 * @param want want[1..5] = [x, y, z] visés
 * @param free free[1..5] : 0 = le doigt doit être sur sa touche, 1 = au repos
 * @param bodyX place du corps du pianiste (x)
 * @param black black[1..5] : 1 = touche noire (plus étroite)
 * @param other autre main, du côté du pouce : { edge : sa touche la plus proche, mid : milieu entre les deux mains, k : 0 à 1 }
 * @param slack slack[1..5] = [recul, avance] possibles du bout sur sa touche (m)
 * @param palm place de la paume : { want, free, hold }, lissés dans le temps (hold : 1 = le doigt retient la paume) ; sinon déduite des doigts
 */
export function solvePalm(rig, want, free, bodyX, { other = null, palm = null, slack = null } = {}) {
  const { fingers, wrist } = rig;
  // Avancée du bout vue de la jointure, une fois le meilleur point de la touche choisi
  const settle = (f, y, ideal) => (!slack ? y : y > ideal ? Math.max(ideal, y - slack[f][0]) : Math.min(ideal, y + slack[f][1]));
  const goal = palm?.want || want; // ce que la paume cherche à couvrir confortablement
  const loose = palm?.free || free;
  const hold = palm?.hold || free.map((k) => 1 - k);
  let sum = 0;
  let mx = 0;
  let my = 0;
  let mz = 0;
  for (let f = 1; f <= 5; f++) {
    const k = 1.05 - loose[f];
    sum += k;
    mx += goal[f][0] * k;
    my += goal[f][1] * k;
    mz += goal[f][2] * k;
  }
  // Le coude est à côté du corps : la main suit en partie la direction de l'avant-bras
  const elbow = [bodyX - 0.18, my / sum - 0.46];
  const lean = Math.atan2(mx / sum - elbow[0], my / sum - elbow[1]); // > 0 : doigts vers la droite
  const armYaw = clamp(-lean, -0.6, 0.6); // direction de l'avant-bras
  const yaw0 = armYaw * 0.7;
  const height = 0.033 + (mz / sum) * 0.8; // hauteur des jointures

  // Poignet et orientation les plus confortables : chaque doigt aime tomber droit devant sa jointure, à demi plié
  const local = [];
  for (let f = 1; f <= 5; f++) local[f] = apply(TILT, sub(fingers[f].a, wrist));
  const wz = height - local[3][2];
  const thumbTip = apply(TILT, sub(fingers[1].t, wrist));
  // (x, y) : milieu des jointures. La recherche converge bien mieux que depuis le poignet
  const hub = hubOf(rig);
  const cost = (hx, hy, yaw) => {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const x = hx - c * hub[0] + s * hub[1];
    const y = hy - s * hub[0] - c * hub[1];
    // Le poignet se plie peu sur le côté : au-delà d'une dizaine de degrés, la gêne monte vite
    const bend = Math.max(0, Math.abs(yaw - armYaw) - 0.2);
    let e = ((yaw - yaw0) * 0.05) ** 2 + (bend * 0.16) ** 2;
    // Les deux paumes ne se marchent pas dessus
    if (other) e += other.k * 0.8 * Math.max(0, hx + 0.046 - other.mid) ** 2;
    for (let f = 1; f <= 5; f++) {
      const fg = fingers[f];
      // Cible vue depuis la base du doigt, dans le repère de la main
      let dx = want[f][0] - x;
      let dy = want[f][1] - y;
      const ax = c * dx + s * dy - local[f][0];
      const ay = settle(f, -s * dx + c * dy - local[f][1], f > 1 ? fg.reach * LENGTH : thumbTip[1] - local[1][1]);
      const over = Math.max(0, Math.hypot(ax, ay, want[f][2] - wz - local[f][2]) - fg.reach * 0.95);
      e += over * over * (f === 1 ? THUMB : 90) * (0.06 + hold[f]);
      if (f > 1) {
        // Touche tenue trop sur le côté pour ce doigt : la main se décale ou pivote
        const side = Math.atan2(ay, ax) - fg.az;
        const wide = Math.max(0, side - SPREAD[f][1] * 0.95, -side - SPREAD[f][0] * 0.95);
        e += wide * wide * SIDEWAYS * hold[f];
      }
      dx = goal[f][0] - x;
      dy = goal[f][1] - y;
      const lx = c * dx + s * dy - local[f][0];
      const ly = -s * dx + c * dy - local[f][1];
      const k = 1.06 - loose[f];
      if (f === 1) e += k * 0.25 * ((lx - (thumbTip[0] - local[1][0]) * 0.8) ** 2 + (ly - (thumbTip[1] - local[1][1]) * 0.95) ** 2);
      else {
        const ideal = fg.reach * LENGTH;
        const at = settle(f, ly, ideal);
        const near = Math.max(0, fg.reach * 0.66 - at);
        e += k * (0.5 * (lx - Math.cos(fg.az) * ideal) ** 2 + 0.15 * (ly - ideal) ** 2 + 0.8 * (at - ideal) ** 2 + 8 * near * near);
      }
    }
    return e;
  };
  let x = mx / sum;
  let y = my / sum - 0.065;
  let yaw = yaw0;
  let best = cost(x, y, yaw);
  for (let step = 0.04; step > 0.00004; step *= 0.6) {
    for (let r = 0; r < 30; r++) {
      let moved = false;
      for (const [dx, dy, da] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 6], [0, 0, -6], [1, 0, 6], [-1, 0, -6]]) {
        const a = clamp(yaw + da * step, -0.7, 0.7);
        const e = cost(x + dx * step, y + dy * step, a);
        if (e < best - 1e-12) {
          best = e;
          x += dx * step;
          y += dy * step;
          yaw = a;
          moved = true;
        }
      }
      if (!moved) break;
    }
  }
  return { x, y, yaw, z: wz, armYaw };
}

/**
 * Choisit où chaque doigt touche sa touche, dans la profondeur permise, pour garder sa longueur naturelle.
 * @param pose place de la paume ; slack : voir solvePalm
 * @returns want, avec les y ajustés
 */
export function settleTips(rig, want, pose, slack) {
  const hub = hubOf(rig);
  const c = Math.cos(pose.yaw);
  const s = Math.sin(pose.yaw);
  return want.map((p, f) => {
    if (!p) return p;
    const fg = rig.fingers[f];
    const a = apply(TILT, sub(fg.a, rig.wrist));
    const rx = pose.x + c * (a[0] - hub[0]) - s * (a[1] - hub[1]);
    const ry = pose.y + s * (a[0] - hub[0]) + c * (a[1] - hub[1]);
    // Le pouce ne recule vers le bord que s'il est trop court
    if (f === 1) {
      const most = Math.sqrt(Math.max(0, (fg.reach * 0.97) ** 2 - (p[0] - rx) ** 2 - (p[2] - pose.z - a[2]) ** 2));
      return [p[0], clamp(ry + most, p[1] - slack[f][0], p[1]), p[2]];
    }
    const long = fg.reach * LENGTH;
    const y = ry + Math.sqrt(Math.max((long * 0.6) ** 2, long * long - (p[0] - rx) ** 2));
    return [p[0], clamp(y, p[1] - slack[f][0], p[1] + slack[f][1]), p[2]];
  });
}

// Bouts des doigts vus de la paume : ils ne changent pas quand toute la main se déplace
export function localTips(tips, pose) {
  const c = Math.cos(pose.yaw);
  const s = Math.sin(pose.yaw);
  return tips.map((p) => p && [c * (p[0] - pose.x) + s * (p[1] - pose.y), -s * (p[0] - pose.x) + c * (p[1] - pose.y), p[2]]);
}

/**
 * Main complète. Mêmes paramètres que solvePalm, et :
 * @param pose place de la paume (solvePalm, éventuellement lissée ; roll > 0 : penchée côté pouce) ; sinon calculée ici
 * pose.calm[1..5] = [x, y, z] : bouts déjà calculés et lissés dans le temps, vus de la paume (localTips)
 * @returns { bones : 26 transformations 3x4, wrist, tips : bouts des doigts obtenus }
 */
export function solveHand(rig, want, free, bodyX, { black = [0, 0, 0, 0, 0, 0], other = null, pose = null } = {}) {
  const { fingers, wrist, rest } = rig;
  const { x, y, yaw, z: wz, armYaw, roll = 0 } = pose || solvePalm(rig, want, free, bodyX, { other });
  const hub = hubOf(rig);
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const w = [x - cy * hub[0] + sy * hub[1], y - sy * hub[0] - cy * hub[1], wz];
  const turn = compose(around([0, 0, 0], UP, yaw), roll ? compose(around([0, 0, 0], [0, 1, 0], roll), TILT) : TILT);

  // Doigts au repos : ils tombent naturellement devant la main
  const tips = [];
  for (let f = 1; f <= 5; f++) {
    const fg = fingers[f];
    const k = free[f] * 0.8;
    const ideal = fg.reach * LENGTH;
    const natural = f === 1 ? sub(fg.t, wrist) : add(sub(fg.a, wrist), [Math.cos(fg.az) * ideal, Math.sin(fg.az) * ideal, 0]);
    const p = add(w, apply(turn, natural));
    // Un doigt en l'air ne part pas de travers vers une touche lointaine : il attend que la paume l'en approche
    const dx = (want[f][0] - p[0]) * (1 - k);
    const dy = (want[f][1] - p[1]) * (1 - k);
    const near = Math.min(1, (KEY * (0.5 + 8 * (1 - free[f]) ** 3)) / (Math.hypot(dx, dy) || 1));
    tips[f] = [p[0] + dx * near, p[1] + dy * near, want[f][2] + k * 0.005];
    // … sans aller sur les touches de l'autre main
    // (il se range un peu, il ne se replie pas sous la paume)
    if (other) tips[f][0] -= GIVE * (1 - Math.exp((-other.k * free[f] * Math.max(0, tips[f][0] + 0.015 - Math.min(other.edge, other.mid + 0.004))) / GIVE));
  }

  // Aucun doigt ne s'écarte plus que ne le permet une vraie main, quitte à quitter sa touche un instant plus tôt
  for (let f = 2; f <= 5; f++) {
    const fg = fingers[f];
    const root = add(w, apply(turn, sub(fg.a, wrist)));
    const dx = tips[f][0] - root[0];
    const dy = tips[f][1] - root[1];
    const side = Math.atan2(dy, dx) - yaw - fg.az; // > 0 : vers l'extérieur (main gauche)
    const to = clamp(Math.atan2(Math.sin(side), Math.cos(side)), -SPREAD[f][0], SPREAD[f][1]) + yaw + fg.az;
    const flat = Math.hypot(dx, dy);
    const long = clamp(flat, fg.reach * (SHORTEST[0] + (SHORTEST[1] - SHORTEST[0]) * free[f]), fg.reach * LONGEST);
    if (Math.abs(to - yaw - fg.az - side) > 1e-9 || long !== flat) tips[f] = [root[0] + Math.cos(to) * long, root[1] + Math.sin(to) * long, tips[f][2]];
  }

  const bones = new Array(JOINTS);
  const base = compose([1, 0, 0, w[0], 0, 1, 0, w[1], 0, 0, 1, w[2]], compose(turn, [1, 0, 0, -wrist[0], 0, 1, 0, -wrist[1], 0, 0, 1, -wrist[2]]));
  bones[WRIST] = base;
  for (let f = 1; f <= 5; f++) {
    if (pose?.calm) {
      const [lx, ly, z] = pose.calm[f];
      tips[f] = [x + cy * lx - sy * ly, y + sy * lx + cy * ly, z];
    }
    poseFinger(rig, bones, f, tips[f]);
  }
  if (!pose?.calm) spread(rig, bones, tips, free, black, yaw);
  // Avant-bras : pivote au poignet vers le coude
  const pos = apply(base, rest[WRIST]);
  const arm = yaw + clamp(armYaw - yaw, -MAX_BEND, MAX_BEND);
  bones[FOREARM] = compose([1, 0, 0, pos[0], 0, 1, 0, pos[1], 0, 0, 1, pos[2]], compose(around([0, 0, 0], UP, arm), [1, 0, 0, -wrist[0], 0, 1, 0, -wrist[1], 0, 0, 1, -wrist[2]]));
  const reached = [null];
  for (let f = 1; f <= 5; f++) reached.push(apply(bones[BONES[f][BONES[f].length - 1]], fingers[f].t));
  return { bones, wrist: pos, tips: reached, bend: arm - yaw };
}
