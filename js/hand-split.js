// Répartition automatique entre main gauche et main droite, quand le fichier ne l'indique pas.
//
// Principe : à chaque attaque, les notes graves vont à la main gauche et les autres à la main droite ;
// on cherche où couper, sur tout le morceau, pour que les deux mains aient le jeu le plus facile
// (recherche en faisceau). Le coût tient compte de l'écart de chaque main, des notes encore tenues,
// des déplacements, des croisements, et de la hauteur du passage. Une main qui revient à une position
// récente (basse puis accord, basse d'Alberti…) se déplace à moindre coût : c'est le geste habituel
// des accompagnements. Un accord qui tient dans une main n'est pas coupé en deux, pour que chaque main
// garde son rythme (valse : basse, puis accord entier à la main gauche).

const CHORD_GAP = 0.04; // comme le lecteur : moins de 40 ms d'écart = même accord
const HELD = 0.09; // une note qui dépasse de plus de 90 ms sur la suivante est encore tenue
const BEAM = 32; // répartitions suivies en parallèle
const TWO_HANDS = 7; // demi-tons entre grave et aigu à partir desquels deux mains jouent sûrement
const LOOK = 2; // attaques suivantes prises en compte pour juger si une note est douteuse
const DOUBT = 1.5; // surcoût de l'autre main en dessous duquel le choix est douteux
const SAME_END = 0.06; // s : notes relâchées ensemble
const CHORD_STEP = 9; // demi-tons entre deux notes voisines d'un même accord
const WINDOW = 4; // s : passage examiné de chaque côté pour situer les deux mains

// Poids réglés sur les morceaux du catalogue, dont les mains sont connues
export const SPLIT_WEIGHTS = {
  span: 2.67, // accord plus large qu'une octave
  held: 0.38, // note tenue hors de portée (souvent la pédale)
  move: 0.19, // déplacement, par demi-ton…
  time: 1.5, // … moins gênant quand la main a le temps
  free: 3, // demi-tons sans déplacer la main
  back: 0.5, // part du coût gardée quand la main revient à sa position précédente
  home: 0.063, // éloignement de la zone habituelle de la main
  local: 0.62, // zone habituelle : 0 = autour de Do3, 1 = autour du passage en cours
  wide: 3.5, // demi-tons entre le milieu et la zone de chaque main
  sep: 6.2, // écart minimal entre les deux mains
  cross: 0.215, // mains trop proches ou croisées
  gap: 0.18, // couper un accord là où l'écart entre deux notes est le plus grand
  whole: 2, // couper un accord qu'une seule main peut jouer (notes de même durée, dans une octave)
  leap: 0.3, // part du coût gardée quand la main gauche saute de la basse à l'accord, ou l'inverse
  solo: 0.047, // une main joue plusieurs notes pendant que l'autre ne fait rien
};

// Zone habituelle autour de chaque attaque : milieu entre le grave et l'aigu du passage. Si une seule
// ligne se joue (mélodie sans accompagnement), le passage ne dit rien des deux mains : on revient à Do3.
function centers(slices, local) {
  let active = [];
  const reach = slices.map((s) => {
    active = active.filter((n) => n.end > s.time + HELD);
    active.push(...s.notes);
    let lo = 127;
    let hi = 0;
    for (const n of active) {
      lo = Math.min(lo, n.midi);
      hi = Math.max(hi, n.midi);
    }
    return [lo, hi];
  });
  let from = 0;
  let to = 0;
  return slices.map((s) => {
    while (slices[from].time < s.time - WINDOW) from++;
    while (to < slices.length && slices[to].time <= s.time + WINDOW) to++;
    let low = 0;
    let high = 0;
    for (let i = from; i < to; i++) {
      low += reach[i][0];
      high += reach[i][1];
    }
    const width = (high - low) / (to - from);
    return 60 + ((low + high) / (2 * (to - from)) - 60) * local * Math.min(1, width / TWO_HANDS);
  });
}

// Rangs où couper séparerait un accord fait pour une main : notes voisines de même durée, dans une octave
function chordCuts(notes) {
  const cuts = new Set();
  for (let i = 0; i < notes.length; ) {
    let j = i + 1;
    while (j < notes.length && Math.abs(notes[j].end - notes[i].end) < SAME_END && notes[j].midi - notes[j - 1].midi <= CHORD_STEP) j++;
    if (j - i <= 5 && notes[j - 1].midi - notes[i].midi <= 12) for (let k = i + 1; k < j; k++) cuts.add(k);
    i = j;
  }
  return cuts;
}

// Coût pour une main de jouer `notes` (du grave à l'aigu) à l'instant t, et sa nouvelle position
function play(h, notes, t, home, W, leap = 1) {
  const held = h.held.filter((n) => n.end > t + HELD);
  if (!notes.length) return { cost: 0, hand: held.length === h.held.length ? h : { ...h, held } };
  const lo = notes[0].midi;
  const hi = notes[notes.length - 1].midi;
  let cost = Math.max(0, hi - lo - 12) * W.span + Math.max(0, notes.length - 5) * 10;
  for (const n of held) {
    const d = Math.max(hi, n.midi) - Math.min(lo, n.midi) - 12;
    if (d > 0) cost += Math.min(6, d * W.held);
  }
  const pos = (lo + hi) / 2;
  if (h.pos !== null) {
    const far = (p) => Math.max(0, Math.abs(pos - p) - W.free);
    const d = h.before === null ? far(h.pos) : Math.min(far(h.pos), far(h.pos) * W.back + far(h.before));
    cost += (d * W.move * leap) / (1 + Math.max(0.08, t - h.time) * W.time);
  }
  cost += Math.abs(pos - home) * W.home;
  const moved = h.pos !== null && Math.abs(pos - h.pos) > W.free;
  return { cost, hand: { pos, time: t, before: moved ? h.pos : h.before, held: [...held, ...notes], size: notes.length } };
}

/**
 * Main de chaque note : renvoie une Map note → 'L' ou 'R'.
 * Une note qui porte déjà `hand` ('L' ou 'R') garde sa main, et le reste s'y adapte.
 * doubts (Set, facultatif) reçoit les notes que l'autre main jouerait presque aussi bien.
 */
export function splitHands(allNotes, W = SPLIT_WEIGHTS, doubts = null) {
  const out = new Map();
  const slices = [];
  let cur = null;
  for (const n of [...allNotes].sort((a, b) => a.start - b.start || a.midi - b.midi)) {
    if (!cur || n.start - cur.time > CHORD_GAP) slices.push((cur = { time: n.start, notes: [] }));
    cur.notes.push(n);
  }
  if (!slices.length) return out;
  for (const s of slices) s.notes.sort((a, b) => a.midi - b.midi);
  const mid = centers(slices, W.local);
  const rest = { pos: null, before: null, time: 0, held: [], size: 0 };
  let beam = [{ cost: 0, L: rest, R: rest, prev: null, left: null }];

  // Notes jouées `back` attaques plus tôt : meilleur coût connu avec chaque main
  const judge = (back) => {
    const low = new Map();
    for (const last of beam) {
      let b = last;
      for (let k = 0; k < back; k++) b = b.prev;
      for (const [hand, list] of [['L', b.left], ['R', b.right]]) {
        for (const n of list) {
          if (!low.has(n)) low.set(n, { L: Infinity, R: Infinity });
          low.get(n)[hand] = Math.min(low.get(n)[hand], last.cost);
        }
      }
    }
    for (const [n, c] of low) if (Math.abs(c.L - c.R) <= DOUBT) doubts.add(n);
  };

  slices.forEach((s, i) => {
    const all = s.notes;
    const fixedL = all.filter((n) => n.hand === 'L');
    const fixedR = all.filter((n) => n.hand === 'R');
    const open = all.filter((n) => n.hand !== 'L' && n.hand !== 'R');
    const byPitch = (a, b) => a.midi - b.midi;
    const cuts = [];
    const chord = chordCuts(open);
    for (let k = 0; k <= open.length; k++) {
      cuts.push({
        L: fixedL.length ? [...open.slice(0, k), ...fixedL].sort(byPitch) : open.slice(0, k),
        R: fixedR.length ? [...open.slice(k), ...fixedR].sort(byPitch) : open.slice(k),
        gap: k > 0 && k < open.length ? Math.min(12, open[k].midi - open[k - 1].midi) : 0,
        whole: chord.has(k) ? 1 : 0,
      });
    }
    const center = mid[i];
    const best = new Map(); // même situation des deux mains : seule la moins coûteuse compte
    for (const b of beam) {
      for (const c of cuts) {
        const l = play(b.L, c.L, s.time, center - W.wide, W, c.L.length !== b.L.size && (c.L.length === 1 || b.L.size === 1) ? W.leap : 1);
        const r = play(b.R, c.R, s.time, center + W.wide, W);
        let cost = b.cost + l.cost + r.cost + (c.whole ? W.whole : -c.gap * W.gap);
        if (l.hand.pos !== null && r.hand.pos !== null) cost += Math.max(0, l.hand.pos - r.hand.pos + W.sep) * W.cross;
        if (all.length > 1 && (!c.L.length || !c.R.length)) cost += W.solo;
        const sum = (h) => `${h.pos},${h.before},${h.time},${h.held.length},${h.size}`;
        const key = `${sum(l.hand)}|${sum(r.hand)}`;
        if (!(best.get(key)?.cost <= cost)) best.set(key, { cost, L: l.hand, R: r.hand, prev: b, left: c.L, right: c.R });
      }
    }
    beam = [...best.values()].sort((a, b) => a.cost - b.cost).slice(0, BEAM);
    if (doubts && i >= LOOK) judge(LOOK);
  });

  if (doubts) for (let k = Math.min(LOOK, slices.length) - 1; k >= 0; k--) judge(k);

  for (let b = beam[0]; b.prev; b = b.prev) {
    for (const n of b.left) out.set(n, 'L');
    for (const n of b.right) out.set(n, 'R');
  }
  return out;
}

const PASSAGE_GAP = 1.2; // s : notes douteuses plus proches que cela = même passage
const PASSAGE_MAX = 5; // s

/** Regroupe les notes marquées `doubt` en passages à vérifier : { start, end, notes }. */
export function doubtPassages(notes) {
  const out = [];
  let cur = null;
  for (const n of notes.filter((x) => x.doubt).sort((a, b) => a.start - b.start)) {
    if (cur && n.start - cur.end < PASSAGE_GAP && n.start - cur.start < PASSAGE_MAX) {
      cur.end = n.start;
      cur.notes.push(n);
    } else out.push((cur = { start: n.start, end: n.start, notes: [n] }));
  }
  return out;
}
