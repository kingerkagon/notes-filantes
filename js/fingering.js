// Doigtés et positions de main calculés automatiquement.
//
// Principe : pour chaque main, on cherche la suite de doigtés la moins coûteuse sur tout le morceau
// (programmation dynamique). Le coût reprend les idées du modèle de Parncutt et al. (1997) : écarts
// confortables entre deux doigts, passages du pouce, touches noires, déplacements de la main.
// Les doigtés déjà écrits (partition, corrections de l'utilisateur) sont respectés et le reste s'y adapte.

const CHORD_GAP = 0.04; // comme le lecteur : moins de 40 ms d'écart = même accord
const HELD = 0.09; // une note qui dépasse de plus de 90 ms sur la suivante est encore tenue
const isBlack = (m) => [1, 3, 6, 8, 10].includes(m % 12);

// Position d'une touche en largeurs de touche blanche (Do = entier, noires entre deux blanches)
const WHITE_POS = [0, 0.5, 1, 1.5, 2, 3, 3.5, 4, 4.5, 5, 5.5, 6];
export const keyPos = (m) => Math.floor(m / 12) * 7 + WHITE_POS[m % 12];

// Poids du modèle, réglés sur les airs du catalogue doigtés à la main et sur les gammes usuelles
export const WEIGHTS = {
  narrow: 0.75, // doigts plus serrés que la position détendue
  wide: 1.05, // doigts plus écartés que la position détendue
  hard: 0.9, // écart inconfortable
  thumb: 0.95, // le pouce s'écarte plus facilement que les autres
  four: 0.8, // annulaire
  five: 0.3, // auriculaire
  thumbBlack: 2.5, // pouce sur une touche noire
  fiveBlack: 0.9,
  change: 6, // changer de doigt sur une note répétée
  same: 8, // même doigt sur deux touches de suite
  pass: 4.4, // passage du pouce
  passBlack: 6.2, // passage avec le pouce sur une noire
  shiftOn: 0.6, // déplacement de la main : fixe…
  shift: 0.35, // … et par touche blanche
  spread: 0.4, // part du déplacement absorbée par l'ouverture de la main
};
const W = WEIGHTS;

// Écarts en demi-tons entre deux doigts (main droite, du plus petit au plus grand doigt) :
// [minimum possible, minimum confortable, minimum détendu, maximum détendu, maximum confortable, maximum possible]
const SPANS = {
  12: [-5, -3, 1, 5, 8, 10],
  13: [-4, -2, 3, 7, 10, 12],
  14: [-3, -1, 5, 9, 12, 14],
  15: [-1, 1, 7, 10, 13, 15],
  23: [1, 1, 1, 2, 3, 5],
  24: [1, 1, 3, 4, 5, 7],
  25: [2, 2, 5, 6, 8, 10],
  34: [1, 1, 1, 2, 2, 4],
  35: [1, 1, 3, 4, 5, 7],
  45: [1, 1, 1, 2, 3, 5],
};

// Gêne d'un écart : 0 dans la zone détendue, puis de plus en plus forte
function spanCost(f1, f2, semis) {
  if (f1 > f2) return spanCost(f2, f1, -semis);
  const [minP, minC, minR, maxR, maxC, maxP] = SPANS[f1 * 10 + f2];
  let c = 0;
  if (semis < minR) c += (minR - semis) * W.narrow * (f1 === 1 ? W.thumb : 1);
  if (semis > maxR) c += (semis - maxR) * W.wide * (f1 === 1 ? W.thumb : 1);
  if (semis < minC) c += (minC - semis) * W.hard;
  if (semis > maxC) c += (semis - maxC) * W.hard;
  if (semis < minP) c += (minP - semis) * 8;
  if (semis > maxP) c += (semis - maxP) * 8;
  return c;
}

// Toutes les façons de poser k notes (du pouce vers l'auriculaire) sur 5 doigts, dans l'ordre
const COMBOS = [];
for (let mask = 0; mask < 32; mask++) {
  const c = [1, 2, 3, 4, 5].filter((f) => mask & (1 << (f - 1)));
  (COMBOS[c.length] ||= []).push(c);
}

// Découpe les notes d'une main en appuis : notes attaquées ensemble + notes encore tenues.
// keys : hauteurs du pouce vers l'auriculaire (main gauche : de l'aigu au grave)
function slicesOf(notes, dir) {
  const slices = [];
  let cur = null;
  for (const n of notes) {
    if (!cur || n.start - cur.time > CHORD_GAP) slices.push((cur = { time: n.start, notes: [] }));
    cur.notes.push(n);
  }
  let active = [];
  for (const s of slices) {
    active = active.filter((n) => n.end > s.time + HELD);
    const fresh = [...new Set(s.notes.map((n) => n.midi))].sort((a, b) => a - b);
    const freshSet = new Set(fresh);
    // Plus de 5 notes : l'extérieur de l'accord d'abord, le reste n'est pas doigté
    while (fresh.length > 5) fresh.splice(fresh.length >> 1, 1);
    const heldKeys = [...new Set(active.map((n) => n.midi))].filter((m) => !freshSet.has(m));
    // Note tenue seulement si la main peut encore la couvrir (sinon : pédale)
    const held = [];
    for (const m of heldKeys.sort((a, b) => Math.abs(a - fresh[0]) - Math.abs(b - fresh[0]))) {
      const all = [...fresh, ...held, m];
      if (all.length <= 5 && Math.max(...all) - Math.min(...all) <= 14) held.push(m);
    }
    s.held = new Set(held);
    s.ends = new Map(); // touche -> fin de la note
    for (const n of [...active, ...s.notes]) s.ends.set(n.midi, Math.max(s.ends.get(n.midi) || 0, n.end));
    s.keys = [...fresh, ...held].sort((a, b) => (a - b) * dir);
    s.end = Math.max(...s.notes.map((n) => n.end));
    active.push(...s.notes);
  }
  return slices;
}

// Place de la main : abscisse du majeur, si les cinq doigts reposaient sur des touches voisines
const anchorOf = (s, fingers, dir) =>
  s.keys.reduce((sum, m, i) => sum + keyPos(m) * dir - (fingers[i] - 3), 0) / s.keys.length;

// Coût d'un appui pris seul
function poseCost(s, fingers, dir) {
  let c = 0;
  const k = s.keys;
  for (let i = 0; i < k.length; i++) {
    const f = fingers[i];
    if (s.held.has(k[i])) continue;
    if (f === 4) c += W.four;
    if (f === 5) c += W.five;
    if (isBlack(k[i])) c += f === 1 ? W.thumbBlack : f === 5 ? W.fiveBlack : 0;
    for (let j = i + 1; j < k.length; j++) c += spanCost(f, fingers[j], (k[j] - k[i]) * dir) * 1.3;
  }
  for (let i = 0; i < k.length; i++) {
    if (!s.held.has(k[i])) continue;
    for (let j = 0; j < k.length; j++) {
      if (j === i || (s.held.has(k[j]) && j < i)) continue;
      c += spanCost(fingers[i], fingers[j], (k[j] - k[i]) * dir) * 1.3;
    }
  }
  // Doigtés écrits : quasi obligatoires
  for (const [i, f] of s.fixed) if (fingers[i] !== f) c += 200;
  return c;
}

// Coût du passage d'un appui au suivant
function moveCost(a, af, aAnchor, b, bf, bAnchor, dir) {
  let c = 0;
  let pairs = 0;
  let sum = 0;
  // Temps disponible pour se déplacer : une main libre et sans hâte bouge sans effort
  const gap = b.time - a.time;
  const rest = Math.max(0, b.time - a.end);
  const ease = rest > 0.6 ? 0.25 : rest > 0.25 ? 0.6 : gap > 1.2 ? 0.8 : 1;
  for (let i = 0; i < a.keys.length; i++) {
    const ma = a.keys[i];
    for (let j = 0; j < b.keys.length; j++) {
      const mb = b.keys[j];
      if (ma === mb) {
        if (b.held.has(mb)) {
          if (af[i] !== bf[j]) c += 40; // une note tenue garde son doigt
        } else if (af[i] !== bf[j]) sum += W.change;
        pairs++;
        continue;
      }
      if (b.held.has(mb)) continue;
      pairs++;
      const d = (mb - ma) * dir;
      if (af[i] === bf[j]) {
        // Même doigt sur deux touches de suite : le jeu n'est plus lié
        sum += (a.keys.length > 1 && b.keys.length > 1 ? 0.6 : W.same) + Math.min(3, Math.abs(d) * 0.15);
        continue;
      }
      const lo = Math.min(af[i], bf[j]);
      const semis = af[i] < bf[j] ? d : -d;
      if (semis < 0) {
        // Croisement : naturel autour du pouce, à éviter ailleurs
        if (lo !== 1) sum += 9;
        else {
          const thumbKey = af[i] === 1 ? ma : mb;
          const other = af[i] === 1 ? mb : ma;
          const top = Math.max(af[i], bf[j]);
          sum += W.pass + (isBlack(thumbKey) ? W.passBlack : 0) - (isBlack(other) && !isBlack(thumbKey) ? 0.5 : 0) + (top === 5 ? 6 : top === 2 ? 0.4 : 0);
        }
      }
      // Un grand saut se fait en l'air : l'écart entre les doigts ne compte plus au-delà d'un certain point
      sum += Math.min(9, spanCost(af[i], bf[j], (mb - ma) * dir));
    }
  }
  if (pairs) c += (sum / pairs) * ease;
  // S'ouvrir dans le sens des doigts (arpège 1-2-3) n'est pas vraiment se déplacer
  let shift = Math.abs(bAnchor - aAnchor);
  if (a.keys.length === 1 && b.keys.length === 1) {
    const open = (bf[0] - af[0]) * Math.sign(bAnchor - aAnchor);
    if (open > 0) shift = Math.max(0, shift - open * W.spread);
  }
  c += (shift > 0.3 ? W.shiftOn + Math.min(shift, 8) * W.shift : 0) * ease;
  return c;
}

/**
 * Doigtés d'une main. Renvoie les appuis : { time, end, keys, fingers, held, notes }
 * et écrit `autoFinger` sur chaque note.
 */
export function planHand(allNotes, hand) {
  const dir = hand === 'L' ? -1 : 1;
  const notes = allNotes.filter((n) => n.hand === hand && !n.hidden).sort((a, b) => a.start - b.start || a.midi - b.midi);
  const slices = slicesOf(notes, dir);
  if (!slices.length) return [];

  let prev = null;
  const back = [];
  for (const s of slices) {
    s.fixed = [];
    for (const n of s.notes) {
      const i = s.keys.indexOf(n.midi);
      if (i >= 0 && n.finger >= 1 && n.finger <= 5) s.fixed.push([i, n.finger]);
    }
    const states = COMBOS[s.keys.length].map((fingers) => ({
      fingers,
      anchor: anchorOf(s, fingers, dir),
      cost: poseCost(s, fingers, dir),
      from: null,
    }));
    if (prev) {
      for (const st of states) {
        let best = Infinity;
        for (const p of prev.states) {
          const c = p.cost + moveCost(prev.s, p.fingers, p.anchor, s, st.fingers, st.anchor, dir);
          if (c < best) {
            best = c;
            st.from = p;
          }
        }
        st.cost += best;
      }
    }
    prev = { s, states };
    back.push(states);
  }

  let st = prev.states.reduce((a, b) => (b.cost < a.cost ? b : a));
  for (let i = slices.length - 1; i >= 0; i--) {
    slices[i].fingers = st.fingers;
    st = st.from;
  }
  for (const s of slices) {
    for (const n of s.notes) {
      const i = s.keys.indexOf(n.midi);
      if (i >= 0) n.autoFinger = n.finger >= 1 && n.finger <= 5 ? n.finger : s.fingers[i];
      else delete n.autoFinger;
    }
  }
  return slices;
}

const LOOK = 12; // appuis examinés autour de l'appui courant pour placer les doigts libres

// La touche m peut-elle être tenue par le doigt f avec cette main ? (ordre des doigts et écarts confortables)
function fitsHand(map, f, m, dir, relaxed = false) {
  for (const [g, k] of map) {
    const [a, b, d] = g < f ? [g, f, (m - k) * dir] : [f, g, (k - m) * dir];
    const sp = SPANS[a * 10 + b];
    if (d < Math.max(1, sp[1]) || d > (relaxed ? sp[3] + 1 : sp[4])) return false;
  }
  return true;
}

/**
 * Pose complète des cinq doigts à chaque appui : tips[f] = abscisse (en touches blanches), keys[f] = touche visée.
 * Un doigt libre se place sur la touche qu'il va jouer (ou vient de jouer) si la main ne se déplace pas d'ici là.
 */
export function handPoses(slices, hand) {
  const dir = hand === 'L' ? -1 : 1;
  const placed = slices.map((s) => {
    const map = new Map();
    s.keys.forEach((m, i) => map.set(s.fingers[i], m));
    return map;
  });
  const fits = (map, f, m, relaxed) => fitsHand(map, f, m, dir, relaxed);
  return slices.map((s, i) => {
    const map = new Map(placed[i]);
    for (const step of [1, -1]) {
      const cur = new Map(placed[i]);
      for (let j = i + step, k = 0; k < LOOK && j >= 0 && j < slices.length && map.size < 5; j += step, k++) {
        if (Math.abs(slices[j].time - s.time) > 4) break;
        // La main s'est déplacée : la suite appartient à une autre position
        let moved = false;
        for (const [f, m] of placed[j]) {
          if (cur.has(f) ? cur.get(f) !== m : !fits(cur, f, m)) moved = true;
        }
        if (moved) break;
        for (const [f, m] of placed[j]) {
          cur.set(f, m);
          if (!map.has(f) && fits(map, f, m, true)) map.set(f, m); // au repos : sans s'étirer
        }
      }
    }
    // Doigts encore libres : au repos à côté de leurs voisins
    const tips = [];
    const known = [...map.keys()].sort((a, b) => a - b);
    const pos = (f) => keyPos(map.get(f)) * dir;
    for (let f = 1; f <= 5; f++) {
      if (map.has(f)) {
        tips[f] = pos(f);
        continue;
      }
      const lo = known.filter((g) => g < f).pop();
      const hi = known.find((g) => g > f);
      if (lo && hi) tips[f] = pos(lo) + ((pos(hi) - pos(lo)) * (f - lo)) / (hi - lo);
      else if (lo) tips[f] = pos(lo) + (f - lo) * 0.95;
      else tips[f] = pos(hi) - (hi - f) * (f === 1 ? 1.05 : 0.95);
    }
    // Avancée sur les touches noires (1) ; un doigt au repos suit en partie ses voisins
    const depth = [];
    const on = (f) => (isBlack(map.get(f)) ? 1 : 0);
    for (let f = 1; f <= 5; f++) {
      if (map.has(f)) depth[f] = on(f);
      else {
        const near = known.filter((g) => g > 1 && Math.abs(g - f) <= 2);
        depth[f] = f === 1 || !near.length ? 0 : (near.reduce((a, g) => a + on(g), 0) / near.length) * 0.8;
      }
    }
    return { time: s.time, end: s.end, tips: tips.map((x) => x * dir), depth, free: [0, 1, 2, 3, 4, 5].map((f) => (placed[i].has(f) ? 0 : map.has(f) ? 0.5 : 1)), keys: map, playing: placed[i], held: s.held, dir, ends: new Map([...placed[i]].map(([f, m]) => [f, s.ends.get(m)])) };
  });
}

// Calcule tout pour un morceau : { R: poses, L: poses }
export function planSong(notes) {
  const out = {};
  for (const hand of ['R', 'L']) out[hand] = handPoses(planHand(notes, hand), hand);
  return out;
}

// Mouvement mesuré sur des mains de pianiste filmées : entre deux appuis, la paume part aussitôt et a
// presque fini son trajet bien avant la note suivante. Elle glisse en continu pendant que les doigts tiennent leur touche.
const PALM_TRAVEL = 0.85; // part du temps disponible
const PALM_MAX = 1.2; // secondes
const PALM_BLUR = 0.15; // lissage (écart type, en secondes) : enchaîne les déplacements sans à-coups
const BLUR = [-2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2].map((x) => [x * PALM_BLUR, Math.exp((-x * x) / 2)]);
const BLUR_SUM = BLUR.reduce((a, [, w]) => a + w, 0);

const smooth = (x) => {
  const k = Math.max(0, Math.min(1, x));
  return k * k * (3 - 2 * k);
};

// Dernier appui commencé à l'instant t
function indexAt(poses, t) {
  let lo = 0;
  let hi = poses.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (poses[mid].time <= t + 0.001) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

// Doigts que la paume cherche à couvrir : { tips, depth, free }, lissés dans le temps
function palmAt(poses, t) {
  const out = { tips: [undefined, 0, 0, 0, 0, 0], depth: [undefined, 0, 0, 0, 0, 0], free: [undefined, 0, 0, 0, 0, 0] };
  for (const [dt, weight] of BLUR) {
    const i = indexAt(poses, t + dt);
    const a = poses[i];
    const b = poses[i + 1] || a;
    const k = b === a ? 0 : smooth((t + dt - a.time) / Math.max(0.01, Math.min(PALM_MAX, (b.time - a.time) * PALM_TRAVEL)));
    const w = weight / BLUR_SUM;
    for (const name of ['tips', 'depth', 'free']) {
      for (let f = 1; f <= 5; f++) out[name][f] += (a[name][f] + (b[name][f] - a[name][f]) * k) * w;
    }
  }
  return out;
}

// Appuis successifs de chaque doigt : { t, end, tip, depth, key, fade }, une note tenue ne comptant qu'une fois
const tracks = new WeakMap();
function tracksOf(poses) {
  let out = tracks.get(poses);
  if (out) return out;
  out = [[], [], [], [], [], []];
  for (const p of poses) {
    // La main part hors de portée d'une touche (note finie, ou tenue à la pédale) : le doigt la quitte à temps
    for (let f = 1; f <= 5; f++) {
      const last = out[f][out[f].length - 1];
      if (!last || last.end + last.fade < p.time || p.playing.has(f)) continue;
      if (last.end <= p.time && fitsHand(p.playing, f, last.key, p.dir)) continue;
      const gap = p.time - last.t;
      last.end = Math.min(last.end, Math.max(last.t + gap * 0.3, p.time - Math.min(gap * 0.6, 0.16)));
      last.fade = Math.min(last.fade, Math.max(0.05, p.time - last.end));
    }
    for (const [f, key] of p.playing) {
      const last = out[f][out[f].length - 1];
      if (last && last.key === key && p.held.has(key)) last.end = Math.max(last.end, p.ends.get(f));
      else out[f].push({ t: p.time, end: Math.max(p.ends.get(f), p.time + 0.05), tip: p.tips[f], depth: p.depth[f], key, fade: REACH_OUT });
    }
  }
  for (const list of out) {
    // Le doigt lâche sa touche assez tôt pour rejoindre la suivante
    for (let i = 0; i + 1 < list.length; i++) {
      const [a, b] = [list[i], list[i + 1]];
      const gap = b.t - a.t;
      a.end = Math.min(a.end, Math.max(a.t + gap * 0.3, b.t - Math.min(gap * 0.6, 0.12 + 0.02 * Math.abs(b.tip - a.tip))));
    }
  }
  tracks.set(poses, out);
  return out;
}

const REACH_IN = 0.32; // un doigt quitte le repos pour viser sa touche (secondes avant la note)…
const REACH_OUT = 0.36; // … et y retourne après l'avoir lâchée
const LEAVE = 0.18; // durée minimale pour quitter une touche
const HOLD_FADE = 0.2; // un doigt retient la paume progressivement, avant et après avoir tenu sa touche
const STRIKE = 0.06; // durée de la frappe
const RELEASE = 0.1;
const bump = (x) => Math.exp((-x * x) / 2);

/**
 * Main à l'instant t. La paume entraîne les doigts libres ; un doigt s'en détache pour viser sa touche, s'arme, frappe,
 * tient la note, puis se relâche.
 * Renvoie { tips, depth (1 = sur une touche noire), free (0 = sur sa touche, 1 = au repos), press (1 = touche enfoncée),
 * lift (doigt levé), wind (doigt allongé avant la frappe), playing : doigt → touche, palm : place de la paume } ou null.
 */
export function handAt(poses, t) {
  if (!poses?.length) return null;
  const list = tracksOf(poses);
  const zero = () => [undefined, 0, 0, 0, 0, 0];
  const palm = { ...palmAt(poses, t), hold: zero() };
  const [tips, depth, free, press, lift, wind] = [zero(), zero(), zero(), zero(), zero(), zero()];
  const playing = new Map();
  for (let f = 1; f <= 5; f++) {
    const own = list[f];
    let lo = -1;
    for (let a = 0, b = own.length - 1; a <= b; ) {
      const mid = (a + b) >> 1;
      if (own[mid].t <= t + 0.001) a = (lo = mid) + 1;
      else b = mid - 1;
    }
    const a = own[lo];
    const b = own[lo + 1];
    // Une touche à quitter vite : le doigt commence à s'en détacher juste avant, plutôt que de bondir ensuite
    const early = a ? Math.min(Math.max(0, LEAVE - a.fade), (a.end - a.t) * 0.5) : 0;
    const out = a ? smooth(1 - (t - a.end + early) / (a.fade + early)) : 0;
    const into = b ? smooth(1 - (b.t - 0.02 - t) / REACH_IN) : 0;
    // Touche visée : en chemin de l'une à l'autre quand elles se suivent de près
    const k = !a ? 1 : !b ? 0 : smooth((t - a.end) / Math.max(0.01, b.t - 0.02 - a.end));
    const from = a || b;
    const to = b || a;
    const on = Math.max(out, into);
    if (from) {
      tips[f] = palm.tips[f] + (from.tip + (to.tip - from.tip) * k - palm.tips[f]) * on;
      depth[f] = palm.depth[f] + (from.depth + (to.depth - from.depth) * k - palm.depth[f]) * on;
    } else {
      tips[f] = palm.tips[f];
      depth[f] = palm.depth[f];
    }
    free[f] = 1 - on;
    palm.hold[f] = Math.max(a ? smooth(1 - (t - a.end) / Math.min(HOLD_FADE, a.fade)) : 0, b ? smooth(1 - (b.t - t) / HOLD_FADE) : 0);
    press[f] = Math.max(a ? smooth(1 - (t - a.end) / Math.min(RELEASE, a.fade)) : 0, b ? smooth(1 - (b.t - t) / STRIKE) : 0);
    // Élan avant la frappe, moindre quand les notes s'enchaînent vite
    const room = b ? Math.min(1, (b.t - (a ? a.end : b.t - 1)) / 0.3) : 0;
    wind[f] = b ? bump((b.t - 0.15 - t) / 0.06) * room : 0;
    const travel = a && b ? 4 * k * (1 - k) * Math.min(1, Math.max(0.3, Math.abs(b.tip - a.tip))) * on : 0;
    lift[f] = Math.max(travel, wind[f] * 0.5) * (1 - press[f]);
    if (a && t < a.end) playing.set(f, a.key);
  }
  return { tips, depth, free, press, lift, wind, playing, palm };
}
