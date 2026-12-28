// Écoute d'un piano non connecté : reconnaît les notes jouées à partir du son du micro.
//
// 1. Repérer les attaques (le spectre s'enrichit d'un coup).
// 2. Comparer le spectre juste après et juste avant l'attaque : ce qui est nouveau vient des touches qu'on vient
//    d'enfoncer, pas des notes encore tenues.
// 3. Expliquer cette différence comme un mélange de notes de piano (décomposition en modèles harmoniques).
// 4. Décider, en tenant compte des notes attendues : on cherche surtout à vérifier qu'elles sont là. Une note
//    inattendue n'est annoncée que si elle est nette, car les harmoniques imitent d'autres notes.
//
// Aucun son n'est enregistré ni envoyé : seules les dernières fractions de seconde restent en mémoire.

const LOW = 28; // mi grave (41 Hz) : en dessous, un micro de téléphone n'entend presque rien
const HIGH = 100;
const NOTES = HIGH - LOW + 1;
const PER_SEMI = 3;
const BAND_LOW = 38;
const BANDS = (113 - BAND_LOW) * PER_SEMI;
const HOP = 256;
const FLUX = 1024;
const POWER = 0.7; // compression du spectre, pour que les partiels faibles comptent aussi
const NOISES = [[46, 9], [60, 9], [74, 9], [88, 9], [102, 9], [75, 60]]; // [centre, largeur] en demi-tons
const hz = (m, a4 = 440) => a4 * 2 ** ((m - 69) / 12);

// --- Transformée de Fourier (amplitudes) ---
class Spectrum {
  constructor(win, size) {
    this.win = win;
    this.size = size;
    this.re = new Float32Array(size);
    this.im = new Float32Array(size);
    this.hann = Float32Array.from({ length: win }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / win));
    this.cos = Float32Array.from({ length: size / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / size));
    this.sin = Float32Array.from({ length: size / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / size));
    const bits = Math.log2(size);
    this.rev = Uint16Array.from({ length: size }, (_, i) => {
      let r = 0;
      for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
      return r;
    });
  }

  // read(i) : échantillon i de la fenêtre
  run(read, out = new Float32Array(this.size / 2)) {
    const { re, im, size, win, hann, cos, sin, rev } = this;
    re.fill(0);
    im.fill(0);
    for (let i = 0; i < win; i++) re[rev[i]] = read(i) * hann[i];
    for (let len = 2; len <= size; len <<= 1) {
      const half = len >> 1;
      const step = size / len;
      for (let i = 0; i < size; i += len) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const a = i + j;
          const b = a + half;
          const xr = re[b] * cos[k] + im[b] * sin[k];
          const xi = im[b] * cos[k] - re[b] * sin[k];
          re[b] = re[a] - xr;
          im[b] = im[a] - xi;
          re[a] += xr;
          im[a] += xi;
        }
      }
    }
    const g = 4 / win;
    for (let i = 0; i < size / 2; i++) out[i] = Math.hypot(re[i], im[i]) * g;
    return out;
  }
}

// Spectre → bandes d'un tiers de demi-ton
function toBands(mag, df, a4, out = new Float32Array(BANDS)) {
  for (let b = 0; b < BANDS; b++) {
    const mid = hz(BAND_LOW + b / PER_SEMI, a4) / df;
    const lo = mid * 2 ** (-0.5 / PER_SEMI / 12);
    const hi = mid * 2 ** (0.5 / PER_SEMI / 12);
    const i = Math.floor(mid);
    let v = i + 1 < mag.length ? mag[i] + (mag[i + 1] - mag[i]) * (mid - i) : 0;
    for (let k = Math.ceil(lo); k <= hi && k < mag.length; k++) if (mag[k] > v) v = mag[k];
    out[b] = v;
  }
  return out;
}

// Modèle d'une note : partiels légèrement trop hauts (raideur des cordes), graves affaiblis par le micro
function templates(sp, rate, a4) {
  const df = rate / sp.size;
  const width = sp.size / sp.win; // largeur d'un pic, en cases
  const all = [];
  for (let m = LOW; m <= HIGH; m++) {
    const mag = new Float32Array(sp.size / 2);
    const f0 = hz(m, a4);
    const stiff = 0.00035 * 2 ** ((m - 60) / 12) + 0.0001;
    for (let h = 1; h <= 24; h++) {
      const f = f0 * h * Math.sqrt(1 + stiff * h * h);
      if (f > 6000) break;
      const amp = (h ** -(0.7 + Math.max(0, m - 48) * 0.022) * f) / (f + 160);
      const c = f / df;
      for (let k = Math.max(0, Math.ceil(c - 2 * width)); k <= c + 2 * width && k < mag.length; k++) {
        mag[k] += amp * (0.5 + 0.5 * Math.cos((Math.PI * (k - c)) / (2 * width)));
      }
    }
    const t = toBands(mag, df, a4);
    let sum = 0;
    for (let b = 0; b < BANDS; b++) sum += t[b] = t[b] ** POWER;
    for (let b = 0; b < BANDS; b++) t[b] /= sum;
    all.push(t);
  }
  // Bruits (choc du marteau, clavier, pièce) : bosses larges, sans hauteur précise
  for (const [centre, spread] of NOISES) {
    const t = Float32Array.from({ length: BANDS }, (_, b) => Math.exp(-(((b / PER_SEMI + BAND_LOW - centre) / spread) ** 2)) + 1e-4);
    const sum = t.reduce((a, b) => a + b, 0);
    all.push(t.map((x) => x / sum));
  }
  return all;
}

// Décomposition : v ≈ somme de activation[n] × modèle[n], activations positives (divergence de Kullback-Leibler)
function decompose(v, W, iterations = 35) {
  const h = new Float32Array(W.length);
  let total = 0;
  for (let b = 0; b < BANDS; b++) total += v[b];
  h.fill(total / W.length);
  const ratio = new Float32Array(BANDS);
  for (let it = 0; it < iterations; it++) {
    ratio.fill(1e-9);
    for (let n = 0; n < W.length; n++) {
      const g = h[n];
      if (g < total * 1e-5) continue;
      const w = W[n];
      for (let b = 0; b < BANDS; b++) ratio[b] += g * w[b];
    }
    for (let b = 0; b < BANDS; b++) ratio[b] = v[b] / ratio[b];
    for (let n = 0; n < W.length; n++) {
      if (h[n] < total * 1e-5) continue;
      const w = W[n];
      let s = 0;
      for (let b = 0; b < BANDS; b++) s += w[b] * ratio[b];
      h[n] *= s;
    }
  }
  return h;
}

export class PianoEar {
  /**
   * @param sampleRate du micro
   * @param context () => { expected: Set, app: Set } : notes attendues, et notes que l'appli vient de jouer elle-même
   * @param onNoteOn (midi, velocity, late) : late = secondes écoulées depuis l'attaque
   * @param onNoteOff (midi)
   */
  constructor({ sampleRate, context, onNoteOn, onNoteOff }) {
    this.step = sampleRate > 30000 ? 2 : 1; // la moitié des échantillons suffit
    this.rate = sampleRate / this.step;
    this.context = context;
    this.onNoteOn = onNoteOn;
    this.onNoteOff = onNoteOff;
    this.buf = new Float32Array(32768);
    this.mask = this.buf.length - 1;
    this.n = 0; // échantillons reçus
    this.tail = new Float32Array(10);
    this.a4 = 440;
    this.cents = [];
    this.fluxSp = new Spectrum(FLUX, FLUX);
    this.short = new Spectrum(2048, 4096);
    this.long = new Spectrum(4096, 8192);
    this.prev = new Float32Array(FLUX / 2);
    this.cur = new Float32Array(FLUX / 2);
    this.fluxes = [];
    this.floor = 1e-4; // bruit de fond
    this.level = 0;
    this.events = [];
    this.active = new Map(); // notes annoncées : midi → { at, peak }
    this.lastOnset = -1e9;
    this.tune();
  }

  tune() {
    this.Wshort = templates(this.short, this.rate, this.a4);
    this.Wlong = templates(this.long, this.rate, this.a4);
  }

  get time() {
    return this.n / this.rate;
  }

  push(block) {
    if (this.step === 1) for (let i = 0; i < block.length; i++) this.add(block[i]);
    else {
      // Filtre passe-bas court avant de garder un échantillon sur deux
      const t = this.tail;
      const x = new Float32Array(t.length + block.length);
      x.set(t);
      x.set(block, t.length);
      this.phase ||= 0;
      let i = this.phase;
      for (; i + 10 < x.length; i += 2) {
        this.add(0.5 * x[i + 5] + 0.3 * (x[i + 4] + x[i + 6]) - 0.06 * (x[i + 2] + x[i + 8]) + 0.01 * (x[i] + x[i + 10]));
      }
      this.phase = i - (x.length - 10);
      t.set(x.subarray(x.length - 10));
    }
  }

  add(v) {
    this.buf[this.n++ & this.mask] = v;
    if (this.n % HOP === 0 && this.n > FLUX) this.hop();
  }

  read(from) {
    const { buf, mask } = this;
    return (i) => (from + i < 0 ? 0 : buf[(from + i) & mask]);
  }

  hop() {
    const mag = this.fluxSp.run(this.read(this.n - FLUX), this.cur);
    let flux = 0;
    let level = 0;
    const lo = Math.round(70 / (this.rate / FLUX));
    const hi = Math.round(4500 / (this.rate / FLUX));
    const gate = this.floor * 1.5;
    for (let k = lo; k < hi; k++) {
      level += mag[k] * mag[k];
      const d = Math.log1p(mag[k] / gate) - Math.log1p(this.prev[k] / gate);
      if (d > 0) flux += d;
    }
    flux /= hi - lo;
    level = Math.sqrt(level);
    this.level = level;
    // Bruit de fond : suit vite vers le bas, lentement vers le haut
    const noise = level / Math.sqrt(hi - lo);
    this.floor = Math.max(2e-6, noise < this.floor ? this.floor * 0.9 + noise * 0.1 : this.floor * 1.0015);
    [this.prev, this.cur] = [this.cur, this.prev];

    const f = this.fluxes;
    f.push(flux);
    if (f.length > 48) f.shift();
    const n = f.length;
    if (n > 6) {
      // Attaque : pic net au-dessus de l'activité récente
      const p = f[n - 2];
      const sorted = [...f].sort((a, b) => a - b);
      const limit = sorted[n >> 1] * 1.8 + 0.07;
      if (p > limit && p >= f[n - 1] && p > f[n - 3] && this.n - this.lastOnset > 0.055 * this.rate) {
        this.lastOnset = this.n;
        this.events.push({ at: this.n - HOP - FLUX * 0.55, stage: 0, found: new Set(), weak: new Map(), strength: p });
      }
    }
    this.analyse();
    if (this.active.size && this.n % (HOP * 6) === 0) this.checkReleases();
  }

  analyse() {
    for (const e of this.events) {
      const heard = this.n - e.at;
      if (e.stage === 0 && heard >= 2048) {
        this.judge(e, this.short, this.Wshort, false);
        e.stage = 1;
      } else if (e.stage === 1 && heard >= 4096) {
        this.judge(e, this.long, this.Wlong, true);
        e.stage = 2;
      }
    }
    this.events = this.events.filter((e) => e.stage < 2);
  }

  // Ce qui est apparu à l'attaque, en bandes
  fresh(e, sp) {
    const df = this.rate / sp.size;
    const mag = sp.run(this.read(Math.round(e.at)));
    this.lastMag = mag;
    const after = toBands(mag, df, this.a4);
    const before = toBands(sp.run(this.read(Math.round(e.at - sp.win - 0.004 * this.rate))), df, this.a4);
    const v = new Float32Array(BANDS);
    let peak = 0;
    for (let b = 0; b < BANDS; b++) {
      v[b] = Math.max(0, after[b] - before[b] * 1.05 - this.floor * 2);
      if (v[b] > peak) peak = v[b];
    }
    return { v, peak };
  }

  // Part des premiers partiels d'une note réellement présents
  partials(v, peak, midi) {
    let seen = 0;
    let count = 0;
    let odd = 0;
    const max = midi > 88 ? 1 : midi > 76 ? 2 : midi > 66 ? 4 : 6; // les aigus ont peu de partiels audibles
    for (let h = 1; h <= max; h++) {
      const pos = midi + 12 * Math.log2(h);
      const f = hz(pos);
      if (f < 110 || f > 4200) continue;
      const c = Math.round((pos - BAND_LOW) * PER_SEMI);
      let x = 0;
      for (let b = c - 1; b <= c + 2; b++) if (v[b] > x) x = v[b];
      const on = x > peak * 0.012 ? 1 : 0;
      count++;
      seen += on;
      if (h % 2 && on) odd++;
    }
    return { share: count ? seen / count : 0, odd };
  }

  // La note a-t-elle un partiel bien à elle, que les autres notes n'expliquent pas ?
  proves(v, peak, midi, others) {
    let own = 0;
    let could = 0;
    for (const d of [0, 19.02, 27.86]) {
      const pos = midi + d;
      if (hz(pos) < 105 || hz(pos) > 4000) continue;
      const shared = others.some((o) => {
        for (let h = 1; h <= 10; h++) if (Math.abs(o + 12 * Math.log2(h) - pos) < 0.8) return true;
        return false;
      });
      if (shared) continue;
      could++;
      const c = Math.round((pos - BAND_LOW) * PER_SEMI);
      if (Math.max(v[c - 1] || 0, v[c] || 0, v[c + 1] || 0) > peak * 0.06) own++;
    }
    return own >= Math.min(2, could) && own > 0;
  }

  judge(e, sp, W, last) {
    const { v, peak } = this.fresh(e, sp);
    if (peak < this.floor * 8) return;
    const x = new Float32Array(BANDS);
    for (let b = 0; b < BANDS; b++) x[b] = v[b] ** POWER;
    const h = decompose(x, W);
    let top = 0;
    let total = 0;
    for (let n = 0; n < NOTES; n++) {
      top = Math.max(top, h[n]);
      total += h[n];
    }
    if (!top) return;
    const { expected, app } = this.context();
    const act = (m) => (m >= LOW && m <= HIGH ? h[m - LOW] / top : 0);
    const chord = [...expected].filter((m) => !e.found.has(m));
    const late = (this.n - e.at) / this.rate;
    const fromApp = app.size > 0;
    const ok = [];
    // Même attente, plusieurs essais sans succès ni fausse note : on devient indulgent, pour ne pas bloquer
    const wish = [...expected].sort().join();
    if (this.wish !== wish) {
      this.wish = wish;
      this.tries = 0;
    }
    const easy = this.tries >= 2;

    // Notes attendues : présentes, et mieux que leurs voisines immédiates
    for (const m of chord) {
      const a = act(m);
      const near = Math.max(act(m - 1), act(m + 1));
      const p = this.partials(v, peak, m);
      // Touche jouée une octave trop bas : ses partiels contiennent ceux de la note attendue
      const below = m - 12;
      if (!expected.has(below) && !e.found.has(below) && !app.has(below) && act(below) > a * 0.3 && this.proves(v, peak, below, [...expected, ...e.found, ...app])) continue;
      const low = m < 45;
      const min = (last ? 0.13 : 0.2) * (fromApp ? 2 : 1) * (low ? 0.7 : 1) * (easy ? 0.4 : 1);
      if (m < LOW + 5 || m > HIGH - 1) {
        // Hors de portée d'un micro de téléphone : on fait confiance
        if (last) ok.push(m);
      } else if (a > min && a > near * (easy ? 0.5 : 0.8) && p.share >= 0.5 && p.odd) ok.push(m);
      // Doublure (octave, douzième…) cachée dans les partiels d'une note plus grave de l'accord
      else if (last && p.share >= 0.66 && a > near * 0.8) e.weak.set(m, a);
    }
    for (const m of ok) this.start(e, m, late);
    if (last) {
      const hidden = (m) => [12, 19, 24, 28, 31].some((d) => e.found.has(m - d));
      for (const [m, a] of e.weak) {
        if (e.found.has(m) || !e.found.size) continue;
        // … ou accord déjà reconnu pour l'essentiel
        const most = e.found.size >= 2 && e.found.size * 2 >= e.found.size + chord.length;
        if (hidden(m) || a > 0.05 || most) this.start(e, m, late);
      }
    }

    if (last && expected.size && !e.found.size) this.tries++;

    // Autres notes : seulement les plus nettes, et jamais un harmonique d'une note déjà entendue
    if (!last && expected.size) return; // une fausse note se confirme sur la fenêtre longue
    if (last) this.follow(v, peak, e.found);
    const known = [...e.found, ...app];
    const order = [];
    for (let n = 0; n < NOTES; n++) order.push(n + LOW);
    order.sort((a, b) => act(b) - act(a));
    for (const m of order) {
      const a = act(m);
      const min = expected.size ? (e.found.size ? 0.7 : 0.55) : last ? 0.3 : 0.45;
      if (a < min || known.length > 9) break;
      if (e.found.has(m) || expected.has(m) || app.has(m)) continue;
      if (h[m - LOW] < total * (expected.size ? 0.16 : 0.08)) break;
      if (a < act(m - 1) || a < act(m + 1)) continue;
      const p = this.partials(v, peak, m);
      if (p.share < 0.6 || !p.odd) continue;
      // Une vraie note porte une bonne part de l'énergie : le reste vient du choc du marteau ou de la pièce
      const c = Math.round((m - BAND_LOW) * PER_SEMI);
      let own = 0;
      for (const d of [0, 12 * PER_SEMI, 19 * PER_SEMI]) for (let b = c + d - 1; b <= c + d + 1; b++) own = Math.max(own, v[b] || 0);
      if (own < peak * (expected.size ? 0.5 : 0.25)) continue;
      if (known.some((k) => [12, 19, 24, 28, 31, 34, 36].includes(m - k) || [12, 19, 24].includes(k - m)) && a < (expected.size ? 2 : 0.5)) continue;
      this.start(e, m, late);
      known.push(m);
    }
  }

  // Accordage du piano : écart moyen des fondamentales entendues avec un la à 440 Hz
  follow(v, peak, found) {
    if (!this.lastMag) return;
    const df = this.rate / this.long.size;
    for (const m of found) {
      if (m < 57 || m > 88) continue;
      const mid = hz(m) / df;
      let k = 0;
      for (let i = Math.floor(mid * 0.965); i <= mid * 1.036; i++) if (this.lastMag[i] > (this.lastMag[k] || 0)) k = i;
      const [a, b, c] = [this.lastMag[k - 1], this.lastMag[k], this.lastMag[k + 1]];
      if (!(b > a && b > c)) continue;
      const pos = k + (0.5 * (a - c)) / (a - 2 * b + c);
      const cents = 1200 * Math.log2((pos * df) / hz(m));
      if (Math.abs(cents) < 55) this.cents.push(cents);
    }
    if (this.cents.length < 8) return;
    const sorted = this.cents.sort((x, y) => x - y);
    const a4 = 440 * 2 ** (sorted[sorted.length >> 1] / 1200);
    this.cents = [];
    if (Math.abs(1200 * Math.log2(a4 / this.a4)) > 6) {
      this.a4 = a4;
      this.tune();
    }
  }

  start(e, midi, late) {
    e.found.add(midi);
    if (this.context().expected.has(midi)) this.tries = 0;
    if (this.active.has(midi)) this.stop(midi);
    this.active.set(midi, { at: this.n, peak: 0 });
    const velocity = Math.max(30, Math.min(110, Math.round(70 + 12 * Math.log2(this.level / 0.05 + 1e-3))));
    this.onNoteOn(midi, velocity, late);
  }

  stop(midi) {
    this.active.delete(midi);
    this.onNoteOff(midi);
  }

  // Une note s'arrête quand ses premiers partiels se sont éteints
  checkReleases() {
    const mag = this.short.run(this.read(this.n - 2048));
    const bands = toBands(mag, this.rate / this.short.size, this.a4);
    for (const [midi, s] of [...this.active]) {
      let x = 0;
      for (const pos of [midi, midi + 12]) {
        const c = Math.round((pos - BAND_LOW) * PER_SEMI);
        for (let b = Math.max(0, c - 1); b <= c + 1 && b < BANDS; b++) x = Math.max(x, bands[b]);
      }
      s.peak = Math.max(s.peak, x);
      const age = (this.n - s.at) / this.rate;
      if (age > 8 || (age > 0.12 && x < Math.max(s.peak * 0.12, this.floor * 3))) this.stop(midi);
    }
  }

  reset() {
    for (const midi of [...this.active.keys()]) this.stop(midi);
    this.events = [];
  }
}
