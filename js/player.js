// Lecture du morceau, mode attente et suivi des notes jouées.
// Modes : 'listen' (écouter), 'wait' (apprendre : attend vos notes), 'rhythm' (en rythme).

const CHORD_GAP = 0.04; // notes à moins de 40 ms d'écart = même accord
const EARLY = 0.3; // on peut jouer une note jusqu'à 0,3 s avant son arrivée (mode attente)
const RHYTHM_TOL = 0.25; // tolérance de justesse rythmique (mode en rythme)
const LEAD_IN = 2.5; // secondes de décompte avant la première note

export class Player {
  constructor({ onNoteOn, onNoteOff, onEnd }) {
    this.onNoteOn = onNoteOn;
    this.onNoteOff = onNoteOff;
    this.onEnd = onEnd;
    this.song = null;
    this.mode = 'wait';
    this.hands = { R: true, L: true };
    this.speed = 1;
    this.playing = false;
    this.waiting = false;
    this.time = 0;
    this.groups = [];
    this.active = [];
  }

  load(song) {
    this.pause();
    this.song = song;
    this.rebuild();
    this.restart();
  }

  get startTime() {
    return this.song ? Math.min(0, this.song.firstStart - LEAD_IN) : 0;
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
    this.seek(this.startTime);
  }

  seek(t) {
    this.stopAuto();
    this.time = Math.max(this.startTime, Math.min(t, this.endTime));
    this.waiting = false;
    if (!this.song) return;
    const notes = this.song.notes;
    this.autoIdx = 0;
    while (this.autoIdx < notes.length && notes[this.autoIdx].start < this.time - 0.001) this.autoIdx++;
    for (let i = this.autoIdx; i < notes.length; i++) {
      notes[i].hit = false;
      notes[i].missed = false;
    }
    this.groupIdx = 0;
    while (this.groupIdx < this.groups.length && this.groups[this.groupIdx].time < this.time - 0.001) this.groupIdx++;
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
      this.waiting = !!g && next >= g.time;
      if (this.waiting) next = g.time;
    }
    this.time = next;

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
      while (this.groupIdx < this.groups.length && this.time > this.groups[this.groupIdx].time + RHYTHM_TOL) {
        for (const n of this.groups[this.groupIdx].notes) {
          if (!n.hit) {
            n.missed = true;
            this.stats.missed++;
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
  userNoteOn(midi) {
    if (!this.playing || this.mode === 'listen' || !this.song) return 'free';

    if (this.mode === 'wait') {
      const g = this.groups[this.groupIdx];
      if (g && g.time - this.time <= EARLY) {
        const n = g.notes.find((x) => x.midi === midi && !x.hit);
        if (n) {
          n.hit = true;
          this.stats.correct++;
          if (g.notes.every((x) => x.hit)) {
            this.groupIdx++;
            this.waiting = false;
          }
          return 'good';
        }
      }
      this.stats.wrong++;
      return 'wrong';
    }

    // Mode en rythme
    for (let i = this.groupIdx; i < this.groups.length; i++) {
      const g = this.groups[i];
      if (g.time > this.time + RHYTHM_TOL) break;
      const n = g.notes.find((x) => x.midi === midi && !x.hit && !x.missed);
      if (n) {
        n.hit = true;
        this.stats.correct++;
        return 'good';
      }
    }
    this.stats.wrong++;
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
}
