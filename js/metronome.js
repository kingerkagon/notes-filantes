// Métronome (pulsations calées sur la mesure du morceau) et tempo progressif.
import { buildBars, beatAt, secAt, defaultMeta } from './score.js';

// Unité de pulsation d'une mesure, en noires : 1 en 4/4, 2 en 2/2, 1,5 (noire pointée) en 6/8, 9/8, 12/8
export function pulseUnit(num, den) {
  const unit = 4 / den;
  return den >= 8 && num % 3 === 0 && num > 3 ? unit * 3 : unit;
}

// Grille de pulsations d'un morceau. Avant la première mesure complète (anacrouse, décompte),
// les pulsations continuent à rebours, alignées sur cette mesure.
export class PulseGrid {
  constructor(meta, endSec, pickup = 0) {
    this.meta = meta || defaultMeta(0.5);
    const endBeat = beatAt(this.meta, endSec) + 1;
    const bars = buildBars(this.meta, endBeat, pickup);
    this.pulses = []; // { beat, accent, index } triées
    const first = bars.find((b) => !b.pickup) || bars[0];
    const u0 = pulseUnit(first.num, first.den);
    const per0 = Math.max(1, Math.round(first.len / u0));
    this.anchor = { beat: first.beat, unit: u0, per: per0 };
    for (const bar of bars) {
      if (bar.pickup) continue;
      const u = pulseUnit(bar.num, bar.den);
      for (let k = 0; bar.beat + k * u < bar.beat + bar.len - 1e-6; k++) {
        this.pulses.push({ beat: bar.beat + k * u, accent: k === 0, index: k });
      }
    }
  }

  // Pulsations dont l'instant (en secondes du morceau) est dans ]from, to]
  between(from, to) {
    const out = [];
    const { beat: A, unit, per } = this.anchor;
    const b0 = beatAt(this.meta, from);
    const b1 = beatAt(this.meta, to);
    // Partie avant la première mesure complète
    if (b0 < A) {
      let j = Math.floor((b0 - A) / unit + 1e-9) + 1;
      for (; A + j * unit < Math.min(A, b1 + 1e-9) + 1e-9 && j < 0; j++) {
        const beat = A + j * unit;
        if (beat > b0 + 1e-9 && beat <= b1 + 1e-9) {
          const index = ((j % per) + per) % per;
          out.push({ sec: secAt(this.meta, beat), beat, accent: index === 0, index });
        }
      }
    }
    // Mesures du morceau (recherche dichotomique)
    let lo = 0;
    let hi = this.pulses.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.pulses[mid].beat <= b0 + 1e-9) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < this.pulses.length && this.pulses[i].beat <= b1 + 1e-9; i++) {
      const p = this.pulses[i];
      out.push({ sec: secAt(this.meta, p.beat), beat: p.beat, accent: p.accent, index: p.index });
    }
    return out;
  }

  // Durée d'une mesure complète au début du morceau (pour le décompte)
  barSeconds() {
    const { beat, unit, per } = this.anchor;
    return secAt(this.meta, beat + unit * per) - secAt(this.meta, beat);
  }
}

// Tempo progressif : on part lentement et on accélère à chaque tour réussi.
// Après plusieurs tours ratés d'affilée, on ralentit d'un cran.
export class TempoRamp {
  constructor({ start = 60, step = 5, target = 100, slowAfter = 3 } = {}) {
    Object.assign(this, { start, step, target, slowAfter });
    this.on = false;
    this.pct = start;
    this.fails = 0;
  }

  begin(opts = {}) {
    Object.assign(this, opts);
    this.on = true;
    this.pct = Math.min(this.start, this.target);
    this.fails = 0;
    return this.pct;
  }

  stop() {
    this.on = false;
  }

  // Résultat d'un tour : renvoie { pct, change: 'up' | 'down' | 'done' | null }
  pass(clean) {
    if (!this.on) return { pct: this.pct, change: null };
    if (clean) {
      this.fails = 0;
      if (this.pct >= this.target) {
        this.on = false;
        return { pct: this.pct, change: 'done' };
      }
      this.pct = Math.min(this.target, this.pct + this.step);
      return { pct: this.pct, change: 'up' };
    }
    this.fails++;
    if (this.fails >= this.slowAfter && this.pct > this.start) {
      this.fails = 0;
      this.pct = Math.max(this.start, this.pct - this.step);
      return { pct: this.pct, change: 'down' };
    }
    return { pct: this.pct, change: null };
  }
}
