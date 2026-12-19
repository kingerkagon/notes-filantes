// Détection du tempo, des temps, de la mesure et de la tonalité d'un jeu non quantifié
// (transcription audio, enregistrement), pour en tirer une partition lisible.
//
// Principe (suivi de temps par programmation dynamique, d'après D. Ellis, 2007) :
//  1. courbe d'attaques à 100 images/s, à partir des débuts de notes (pondérés par la force) ;
//  2. période moyenne par autocorrélation, avec une préférence pour les tempos usuels ;
//  3. placement des temps qui suit les attaques tout en gardant une pulsation régulière (rubato permis) ;
//  4. mesure (3 ou 4 temps) et premier temps d'après les accents : basses et notes longues sur les temps forts.

const FPS = 100;

function onsetEnvelope(notes) {
  const end = Math.max(...notes.map((n) => n.start)) + 3;
  const len = Math.ceil(end * FPS) + 1;
  const raw = new Float32Array(len);
  for (const n of notes) {
    const i = Math.round(n.start * FPS);
    if (i >= 0 && i < len) raw[i] += (n.velocity ?? 80) / 127;
  }
  // Les notes d'un même accord comptent pour une seule attaque, un peu plus forte
  for (let i = 0; i < len; i++) raw[i] = Math.sqrt(raw[i]);
  // Lissage gaussien (σ = 20 ms) : tolère les petits décalages entre les doigts
  const k = [0.05, 0.24, 0.42, 0.24, 0.05];
  const env = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    let s = 0;
    for (let j = -2; j <= 2; j++) if (i + j >= 0 && i + j < len) s += raw[i + j] * k[j + 2];
    env[i] = s;
  }
  let mean = 0;
  for (const v of env) mean += v;
  mean /= len;
  let sd = 0;
  for (const v of env) sd += (v - mean) ** 2;
  sd = Math.sqrt(sd / len) || 1;
  for (let i = 0; i < len; i++) env[i] /= sd;
  return env;
}

// Période des temps, en images (préférence vers 100 à la noire)
function globalPeriod(env, minBpm = 45, maxBpm = 200) {
  const lo = Math.floor((60 / maxBpm) * FPS);
  const hi = Math.ceil((60 / minBpm) * FPS);
  const ac = new Float64Array(2 * hi + 2);
  for (let lag = lo; lag <= Math.min(2 * hi + 1, env.length - 1); lag++) {
    let s = 0;
    for (let i = lag; i < env.length; i++) s += env[i] * env[i - lag];
    ac[lag] = s / (env.length - lag);
  }
  let best = lo;
  let bestScore = -Infinity;
  for (let lag = lo; lag <= hi; lag++) {
    const prior = Math.exp(-0.5 * (Math.log2(lag / (0.6 * FPS)) / 0.9) ** 2);
    const score = prior * (ac[lag] + 0.5 * (ac[2 * lag] || 0) + 0.25 * (ac[Math.round(lag / 2)] || 0));
    if (score > bestScore) {
      bestScore = score;
      best = lag;
    }
  }
  return best;
}

// Placement des temps : maximise attaques sur les temps − écarts à la période
function trackBeats(env, period, tightness = 100) {
  const n = env.length;
  const score = new Float64Array(n);
  const back = new Int32Array(n).fill(-1);
  const lo = Math.round(period / 2);
  const hi = Math.round(period * 2);
  for (let t = 0; t < n; t++) {
    let best = 0;
    let arg = -1;
    for (let tau = t - hi; tau <= t - lo; tau++) {
      if (tau < 0) continue;
      const v = score[tau] - tightness * Math.log((t - tau) / period) ** 2;
      if (arg < 0 || v > best) {
        best = v;
        arg = tau;
      }
    }
    score[t] = env[t] + (arg >= 0 ? Math.max(0, best) : 0);
    back[t] = arg >= 0 && best > 0 ? arg : -1;
  }
  // Dernier temps : meilleur score dans la dernière période
  let t = n - 1;
  for (let i = Math.max(0, n - period); i < n; i++) if (score[i] > score[t]) t = i;
  const beats = [];
  while (t >= 0) {
    beats.push(t / FPS);
    t = back[t];
  }
  return beats.reverse();
}

// Temps (en secondes) d'un jeu, régularisés et limités à la durée des notes
export function detectBeats(notes) {
  if (notes.length < 4) return null;
  const env = onsetEnvelope(notes);
  const period = globalPeriod(env);
  let beats = trackBeats(env, period);
  const first = Math.min(...notes.map((n) => n.start));
  const last = Math.max(...notes.map((n) => n.start));
  const P = period / FPS;
  beats = beats.filter((b) => b >= first - P * 0.45 && b <= last + P * 0.55);
  // Le premier temps est recalé sur la première note quand elle en est proche
  if (beats.length && Math.abs(beats[0] - first) < P * 0.3) beats[0] = first;
  if (beats.length < 2) return null;
  return { beats, period: P };
}

// Accent de chaque temps : attaques proches, renforcées par les basses et les notes longues
function beatAccents(notes, beats) {
  const acc = new Array(beats.length).fill(0);
  const lowest = Math.min(...notes.map((n) => n.midi));
  let j = 0;
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  for (let i = 0; i < beats.length; i++) {
    const p = i + 1 < beats.length ? beats[i + 1] - beats[i] : beats[i] - beats[i - 1];
    const tol = p * 0.18;
    while (j < sorted.length && sorted[j].start < beats[i] - tol) j++;
    for (let k = j; k < sorted.length && sorted[k].start <= beats[i] + tol; k++) {
      const n = sorted[k];
      const bass = n.midi < 55 || n.midi <= lowest + 7 ? 1.6 : 1;
      const long = Math.min(2, (n.end - n.start) / p);
      acc[i] += ((n.velocity ?? 80) / 127) * bass * (0.6 + long);
    }
  }
  return acc;
}

// Mesure à 3 ou 4 temps, et rang du premier temps fort (0 = le premier temps détecté)
export function detectMeter(notes, beats) {
  const acc = beatAccents(notes, beats);
  const mean = acc.reduce((s, v) => s + v, 0) / acc.length || 1;
  let best = { num: 4, phase: 0, score: -Infinity };
  for (const num of [4, 3]) {
    for (let phase = 0; phase < num; phase++) {
      let s = 0;
      let c = 0;
      for (let i = phase; i < acc.length; i += num) {
        s += acc[i];
        c++;
      }
      if (!c) continue;
      // Le 4/4 est plus courant : le 3/4 doit être nettement plus marqué
      const score = (s / c / mean) * (num === 4 ? 1.08 : 1);
      if (score > best.score) best = { num, phase, score };
    }
  }
  return { num: best.num, phase: best.phase };
}

// Tonalité : profils de Krumhansl-Kessler (corrélation avec les durées de chaque note)
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const sfOfMajor = (pc) => {
  const sf = (pc * 7) % 12;
  return sf > 6 ? sf - 12 : sf;
};

export function detectKey(notes) {
  const w = new Array(12).fill(0);
  for (const n of notes) w[n.midi % 12] += Math.min(2, n.end - n.start) * ((n.velocity ?? 80) / 127) + 0.05;
  const corr = (profile, tonic) => {
    const x = w;
    const y = x.map((_, i) => profile[(i - tonic + 12) % 12]);
    const mx = x.reduce((s, v) => s + v, 0) / 12;
    const my = y.reduce((s, v) => s + v, 0) / 12;
    let num = 0;
    let dx = 0;
    let dy = 0;
    for (let i = 0; i < 12; i++) {
      num += (x[i] - mx) * (y[i] - my);
      dx += (x[i] - mx) ** 2;
      dy += (y[i] - my) ** 2;
    }
    return num / Math.sqrt(dx * dy || 1);
  };
  let best = { sf: 0, minor: false, r: -Infinity };
  for (let tonic = 0; tonic < 12; tonic++) {
    const rM = corr(MAJOR_PROFILE, tonic);
    if (rM > best.r) best = { sf: sfOfMajor(tonic), minor: false, r: rM, tonic };
    const rm = corr(MINOR_PROFILE, tonic);
    if (rm > best.r) best = { sf: sfOfMajor((tonic + 3) % 12), minor: true, r: rm, tonic };
  }
  return { sf: best.sf, minor: best.minor, tonic: best.tonic };
}

// Analyse complète d'un jeu
export function analyseTiming(notes) {
  const tb = detectBeats(notes);
  if (!tb) return null;
  const { num, phase } = detectMeter(notes, tb.beats);
  return { beats: tb.beats, num, phase, key: detectKey(notes) };
}

export const bpmOf = (beats) => {
  if (beats.length < 2) return 0;
  const gaps = beats.slice(1).map((b, i) => b - beats[i]).sort((a, b) => a - b);
  return Math.round(60 / gaps[Math.floor(gaps.length / 2)]);
};

// Tempo deux fois plus rapide (un temps de plus entre chaque temps) ou plus lent (un temps sur deux)
export function doubleBeats(beats) {
  const out = [];
  beats.forEach((b, i) => {
    out.push(b);
    if (i + 1 < beats.length) out.push((b + beats[i + 1]) / 2);
  });
  return out;
}
export const halveBeats = (beats, offset = 0) => beats.filter((_, i) => i % 2 === offset % 2);

/**
 * Informations de partition à partir des temps détectés.
 * Des temps sont ajoutés avant le premier pour que la 1re mesure commence pile au début (temps 0 = 0 s) ;
 * renvoie aussi le décalage (s) à ajouter à toutes les notes.
 */
export function buildTimingMeta(beats, { num = 4, phase = 0, key = null } = {}, endSec = 0, firstSec = beats[0]) {
  const P0 = beats[1] - beats[0];
  let extra = (num - (phase % num)) % num; // temps vides avant la levée
  let start = beats[0] - extra * P0;
  // Des notes avant la première mesure : une mesure vide de plus devant
  while (firstSec < start - 0.03) {
    extra += num;
    start -= num * P0;
  }
  const shift = -start;
  const list = [];
  for (let i = extra; i > 0; i--) list.push(beats[0] - i * P0 + shift);
  for (const b of beats) list.push(b + shift);
  // Prolonge la pulsation jusqu'à la fin des notes
  const Pn = beats[beats.length - 1] - beats[beats.length - 2];
  while (list[list.length - 1] < endSec + shift + Pn) list.push(list[list.length - 1] + Pn);
  const tempo = list.slice(0, -1).map((sec, i) => ({ beat: i, sec, spb: list[i + 1] - sec }));
  const meta = {
    tempo,
    time: [{ beat: 0, num, den: 4 }],
    key: key ? [{ beat: 0, sf: key.sf, minor: !!key.minor }] : [],
  };
  return { meta, shift, beats: list };
}

// Temps (secondes) d'une partition existante, un par noire, pour l'éditeur
export function beatsFromMeta(meta, endSec) {
  if (!meta?.tempo?.length) return null;
  const secAt = (beat) => {
    let s = meta.tempo[0];
    for (const x of meta.tempo) if (x.beat <= beat + 1e-6) s = x;
    return s.sec + (beat - s.beat) * s.spb;
  };
  const out = [];
  for (let b = 0; secAt(b) <= endSec + 1 && b < 20000; b++) out.push(secAt(b));
  return out.length >= 2 ? out : null;
}
