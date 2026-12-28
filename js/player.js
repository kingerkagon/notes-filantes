// Lecture du morceau, mode attente et suivi des notes jouées.
// Modes : 'listen' (écouter), 'wait' (apprendre : attend vos notes), 'rhythm' (en rythme).

const CHORD_GAP = 0.04; // notes à moins de 40 ms d'écart = même accord
const EARLY = 0.3; // on peut jouer une note jusqu'à 0,3 s avant son arrivée (mode attente)
const RHYTHM_TOL = 0.25; // tolérance de justesse rythmique (mode en rythme)
const LEAD_IN = 2.5; // secondes de décompte avant la première note
const LOOP_PREROLL = 1.5; // secondes affichées avant le début de la boucle (les notes arrivent)
// Note attendue jouée ? (accompagnement : n'importe quelle octave d'une note de l'accord convient)
const matches = (x, midi) => x.midi === midi || (x.pcMatch && x.midi % 12 === midi % 12);

export class Player {
  constructor({ onNoteOn, onNoteOff, onEnd, onLoop }) {
    this.onNoteOn = onNoteOn;
    this.onNoteOff = onNoteOff;
    this.onEnd = onEnd;
    this.onLoop = onLoop;
    this.loop = { a: null, b: null, on: false, pass: 1 };
    this.song = null;
    this.mode = 'wait';
    this.hands = { R: true, L: true };
    this.speed = 1;
    this.playing = false;
    this.waiting = false;
    this.time = 0;
    this.groups = [];
    this.active = [];
    this.waitedFor = 0;
    this.lastHit = null;
    this.inputLag = 0; // retard des notes reçues (s) : le micro met un instant à les reconnaître
    this.leadIn = LEAD_IN; // décompte avant la première note (allongé à une mesure avec le métronome)
  }

  load(song) {
    this.pause();
    this.song = song;
    this.clearLoop();
    this.rebuild();
    this.restart();
  }

  // --- Boucle A → B ---
  get loopActive() {
    const { a, b, on } = this.loop;
    return on && a !== null && b !== null && b > a;
  }

  setLoopA(t = this.time) {
    this.loop.a = Math.max(this.startTime, t);
    if (this.loop.b !== null && this.loop.b <= this.loop.a + 0.2) this.loop.b = null;
    this.loop.on = this.loop.b !== null;
    this.loop.pass = 1;
  }

  setLoopB(t = this.time) {
    if (this.loop.a === null) this.loop.a = this.startTime;
    if (t <= this.loop.a + 0.2) return false;
    this.loop.b = Math.min(t, this.endTime);
    this.loop.on = true;
    this.loop.pass = 1;
    this.passStart = { ...this.stats };
    return true;
  }

  toggleLoop() {
    if (this.loop.a === null || this.loop.b === null) return false;
    this.loop.on = !this.loop.on;
    this.loop.pass = 1;
    return true;
  }

  clearLoop() {
    this.loop = { a: null, b: null, on: false, pass: 1 };
  }

  // Revient au début de la boucle, avec quelques secondes d'avance pour voir les notes arriver.
  jumpToLoopStart() {
    this.seek(this.loop.a - LOOP_PREROLL);
  }

  finishLoopPass() {
    const s = this.stats;
    const p = this.passStart || { correct: 0, wrong: 0, missed: 0 };
    const pass = {
      number: this.loop.pass,
      correct: s.correct - p.correct,
      wrong: s.wrong - p.wrong,
      missed: s.missed - p.missed,
    };
    pass.clean = this.mode !== 'listen' && pass.correct > 0 && pass.wrong === 0 && pass.missed === 0;
    this.loop.pass++;
    this.jumpToLoopStart();
    this.onLoop?.(pass);
  }

  get startTime() {
    return this.song ? Math.min(0, this.song.firstStart - this.leadIn) : 0;
  }

  get endTime() {
    return this.song ? this.song.duration + 1 : 0;
  }

  isPracticed(note) {
    return this.mode !== 'listen' && (note.hand === 'R' || note.hand === 'L') && this.hands[note.hand];
  }

  setMode(mode) {
    this.mode = mode;
    this.rebuild();
    this.seek(this.time);
  }

  setHands(hands) {
    this.hands = hands;
    this.rebuild();
    this.seek(this.time);
  }

  rebuild() {
    this.groups = [];
    if (!this.song) return;
    let current = null;
    for (const n of this.song.notes) {
      if (!this.isPracticed(n)) continue;
      if (!current || n.start - current.time > CHORD_GAP) {
        current = { time: n.start, notes: [] };
        this.groups.push(current);
      }
      current.notes.push(n);
    }
  }

  resetStats() {
    this.stats = { correct: 0, wrong: 0, missed: 0 };
  }

  restart() {
    this.resetStats();
    if (this.loopActive) {
      this.loop.pass = 1;
      this.jumpToLoopStart();
    } else this.seek(this.startTime);
  }

  seek(t) {
    this.stopAuto();
    this.time = Math.max(this.startTime, Math.min(t, this.endTime));
    this.waiting = false;
    this.passStart = { ...this.stats };
    if (!this.song) return;
    // Avec une boucle active, les notes situées avant A ne sont ni jouées ni attendues.
    const from = this.loopActive ? Math.max(this.time, this.loop.a) : this.time;
    const notes = this.song.notes;
    this.autoIdx = 0;
    while (this.autoIdx < notes.length && notes[this.autoIdx].start < from - 0.001) this.autoIdx++;
    for (let i = this.autoIdx; i < notes.length; i++) {
      notes[i].hit = false;
      notes[i].missed = false;
    }
    this.groupIdx = 0;
    while (this.groupIdx < this.groups.length && this.groups[this.groupIdx].time < from - 0.001) this.groupIdx++;
  }

  play() {
    if (!this.song) return;
    if (this.time >= this.endTime) this.restart();
    this.playing = true;
  }

  pause() {
    this.playing = false;
    this.waiting = false;
    this.stopAuto();
  }

  stopAuto() {
    for (const n of this.active) this.onNoteOff(n);
    this.active = [];
  }

  update(dt) {
    if (!this.playing || !this.song) return;
    let next = this.time + dt * this.speed;

    if (this.mode === 'wait') {
      const g = this.groups[this.groupIdx];
      const afterLoop = g && this.loopActive && g.time >= this.loop.b;
      this.waiting = !!g && !afterLoop && next >= g.time;
      if (this.waiting) {
        next = g.time;
        this.waitedFor += dt; // temps réel passé à attendre l'utilisateur
      } else this.waitedFor = 0;
    }
    this.time = next;

    if (this.loopActive && this.time >= this.loop.b) {
      this.finishLoopPass();
      return;
    }

    // Notes jouées automatiquement (accompagnement, autre main, mode écoute)
    const notes = this.song.notes;
    while (this.autoIdx < notes.length && notes[this.autoIdx].start <= this.time) {
      const n = notes[this.autoIdx++];
      if (!this.isPracticed(n)) {
        this.onNoteOn(n);
        this.active.push(n);
      }
    }
    if (this.active.length) {
      this.active = this.active.filter((n) => {
        if (n.end > this.time) return true;
        this.onNoteOff(n);
        return false;
      });
    }

    // Mode en rythme : les notes non jouées à temps sont comptées comme ratées
    if (this.mode === 'rhythm') {
      while (this.groupIdx < this.groups.length && this.time > this.groups[this.groupIdx].time + RHYTHM_TOL + this.inputLag * this.speed) {
        for (const n of this.groups[this.groupIdx].notes) {
          if (!n.hit) {
            n.missed = true;
            this.stats.missed++;
            this.onMiss?.(n);
          }
        }
        this.groupIdx++;
      }
    }

    if (this.time >= this.endTime) {
      this.pause();
      this.onEnd?.(this.stats);
    }
  }

  // Une touche est enfoncée par l'utilisateur. Renvoie 'good', 'wrong' ou 'free'.
  // Pour une bonne note, this.lastHit = { note, quality: 'perfect' | 'great' | 'good', chordDone }.
  // late : temps écoulé (s) depuis que la touche a vraiment été enfoncée
  userNoteOn(midi, late = 0) {
    this.lastHit = null;
    const time = this.time - late * this.speed;
    if (!this.playing || this.mode === 'listen' || !this.song) return 'free';

    if (this.mode === 'wait') {
      const g = this.groups[this.groupIdx];
      if (g && g.time - this.time <= EARLY) {
        const n = g.notes.find((x) => matches(x, midi) && !x.hit);
        if (n) {
          n.hit = true;
          this.stats.correct++;
          const wait = this.waiting ? Math.max(0, this.waitedFor - late) : 0;
          const quality = wait < 0.15 ? 'perfect' : wait < 0.6 ? 'great' : 'good';
          this.lastHit = { note: n, quality, chordDone: g.notes.every((x) => x.hit) };
          if (g.notes.every((x) => x.hit)) {
            this.groupIdx++;
            this.waiting = false;
          }
          return 'good';
        }
      }
      this.stats.wrong++;
      // Fausse note : comptée sur l'accord attendu (là où l'on bute)
      if (g && g.time - this.time <= EARLY) this.onWrong?.(g.notes.filter((x) => !x.hit));
      return 'wrong';
    }

    // Mode en rythme
    for (let i = this.groupIdx; i < this.groups.length; i++) {
      const g = this.groups[i];
      if (g.time > time + RHYTHM_TOL) break;
      const n = g.notes.find((x) => matches(x, midi) && !x.hit && !x.missed);
      if (n) {
        n.hit = true;
        this.stats.correct++;
        const off = Math.abs(g.time - time);
        const quality = off < 0.07 ? 'perfect' : off < 0.15 ? 'great' : 'good';
        this.lastHit = { note: n, quality, chordDone: g.notes.every((x) => x.hit) };
        return 'good';
      }
    }
    this.stats.wrong++;
    // Fausse note : comptée sur l'accord le plus proche
    let near = null;
    for (let i = Math.max(0, this.groupIdx - 1); i < this.groups.length && i <= this.groupIdx + 1; i++) {
      const g = this.groups[i];
      if (Math.abs(g.time - this.time) < 1 && (!near || Math.abs(g.time - this.time) < Math.abs(near.time - this.time))) near = g;
    }
    if (near) this.onWrong?.(near.notes.filter((x) => !x.hit));
    return 'wrong';
  }

  // Notes attendues prochainement (pour éclairer les touches) : Map midi -> main
  expected() {
    const map = new Map();
    if (!this.playing || this.mode === 'listen') return map;
    const g = this.groups[this.groupIdx];
    if (g && g.time - this.time <= 0.6) {
      for (const n of g.notes) if (!n.hit) map.set(n.midi, n.hand);
    }
    return map;
  }

  // Notes de l'accord attendu (pour les surligner sur la partition)
  expectedNotes() {
    const map = this.expected();
    const g = this.groups[this.groupIdx];
    return map.size && g ? new Set(g.notes.filter((n) => !n.hit)) : new Set();
  }
}
