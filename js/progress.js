// Suivi de progression : temps de pratique par jour, série de jours, objectif quotidien, résultats.
// Tout reste sur l'appareil (localStorage).

const KEY = 'notes-filantes-progress';
const MAX_HISTORY = 600;
export const STREAK_MIN_SECONDS = 60; // une journée compte dans la série à partir d'une minute de pratique

export const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function addDays(d, n) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() + n);
  return x;
}

export class Progress {
  constructor(storage = globalThis.localStorage, now = () => new Date()) {
    this.storage = storage;
    this.now = now;
    this.data = { days: {}, goal: 15, history: [] };
    try {
      const saved = JSON.parse(storage?.getItem(KEY) || 'null');
      if (saved && typeof saved === 'object') Object.assign(this.data, saved);
    } catch {
      /* données illisibles : on repart de zéro */
    }
    this.dirty = false;
  }

  save() {
    if (!this.dirty) return;
    try {
      this.storage?.setItem(KEY, JSON.stringify(this.data));
      this.dirty = false;
    } catch {
      /* stockage plein ou indisponible */
    }
  }

  day(key = dayKey(this.now())) {
    if (!this.data.days[key]) this.data.days[key] = { seconds: 0, notes: 0 };
    return this.data.days[key];
  }

  get goal() {
    return this.data.goal;
  }

  set goal(min) {
    this.data.goal = min;
    this.dirty = true;
  }

  // Ajoute du temps de pratique ; renvoie true au moment où l'objectif du jour vient d'être atteint
  addTime(seconds) {
    const d = this.day();
    const before = d.seconds;
    d.seconds += seconds;
    this.dirty = true;
    const goal = this.data.goal * 60;
    if (before < goal && d.seconds >= goal && !d.goalReached) {
      d.goalReached = true;
      return true;
    }
    return false;
  }

  addNotes(n = 1) {
    this.day().notes += n;
    this.dirty = true;
  }

  // Résultat d'une séance : { kind: 'song' | 'sight' | 'reading', ... }
  record(result) {
    this.data.history.push({ t: this.now().getTime(), ...result });
    if (this.data.history.length > MAX_HISTORY) this.data.history.splice(0, this.data.history.length - MAX_HISTORY);
    this.dirty = true;
    this.save();
  }

  secondsOn(date) {
    return this.data.days[dayKey(date)]?.seconds || 0;
  }

  // Jours consécutifs de pratique (aujourd'hui compte s'il est déjà commencé, sinon on part d'hier)
  streak() {
    let d = this.now();
    if (this.secondsOn(d) < STREAK_MIN_SECONDS) d = addDays(d, -1);
    let n = 0;
    while (this.secondsOn(d) >= STREAK_MIN_SECONDS && n < 3650) {
      n++;
      d = addDays(d, -1);
    }
    return n;
  }

  bestStreak() {
    const keys = Object.keys(this.data.days).filter((k) => this.data.days[k].seconds >= STREAK_MIN_SECONDS).sort();
    let best = 0;
    let run = 0;
    let prev = null;
    for (const k of keys) {
      const [y, m, d] = k.split('-').map(Number);
      const date = new Date(y, m - 1, d);
      run = prev && dayKey(addDays(prev, 1)) === k ? run + 1 : 1;
      best = Math.max(best, run);
      prev = date;
    }
    return best;
  }

  // n derniers jours, du plus ancien au plus récent : [{ date, key, seconds, notes }]
  lastDays(n) {
    const today = this.now();
    const out = [];
    for (let i = n - 1; i >= 0; i--) {
      const date = addDays(today, -i);
      const key = dayKey(date);
      const d = this.data.days[key];
      out.push({ date, key, seconds: d?.seconds || 0, notes: d?.notes || 0 });
    }
    return out;
  }

  totals() {
    let seconds = 0;
    let notes = 0;
    let days = 0;
    for (const d of Object.values(this.data.days)) {
      seconds += d.seconds;
      notes += d.notes;
      if (d.seconds >= STREAK_MIN_SECONDS) days++;
    }
    return { seconds, notes, days };
  }

  // Morceaux travaillés : meilleur score, évolution, dernière séance
  songs() {
    const map = new Map();
    for (const h of this.data.history) {
      if (h.kind !== 'song') continue;
      const key = h.id || h.title;
      if (!map.has(key)) map.set(key, { id: h.id, title: h.title, plays: 0, best: 0, last: 0, series: [] });
      const s = map.get(key);
      s.title = h.title;
      s.plays++;
      s.best = Math.max(s.best, h.pct);
      s.last = Math.max(s.last, h.t);
      s.series.push(h.pct);
    }
    return [...map.values()].sort((a, b) => b.last - a.last);
  }

  // Lecture de notes et lecture à vue : séances par niveau
  byLevel(kind) {
    const map = new Map();
    for (const h of this.data.history) {
      if (h.kind !== kind) continue;
      // Lecture : par clé et niveau ; lecture à vue : par niveau ; exercices : par type d'exercice et niveau
      const key = kind === 'reading' ? `${h.clef}-${h.level}` : kind === 'sight' ? String(h.level) : `${h.mode ?? ''}-${h.level}`;
      if (!map.has(key)) map.set(key, { key, clef: h.clef, mode: h.mode ?? null, level: h.level, sessions: 0, best: 0, series: [], times: [] });
      const s = map.get(key);
      s.sessions++;
      s.best = Math.max(s.best, h.pct);
      s.series.push(h.pct);
      if (h.avgTime) s.times.push(h.avgTime);
    }
    return [...map.values()];
  }

  recent(n = 8) {
    return this.data.history.slice(-n).reverse();
  }
}
