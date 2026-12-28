// Enregistrement de ce que joue l'utilisateur (notes et pédale), en temps réel.

export class Recorder {
  constructor(now = () => performance.now() / 1000) {
    this.now = now;
    this.active = false;
  }

  start() {
    this.t0 = this.now();
    this.notes = [];
    this.controls = [];
    this.open = new Map();
    this.active = true;
  }

  get elapsed() {
    return this.active ? this.now() - this.t0 : 0;
  }

  // late : temps écoulé (s) depuis que la note a vraiment été jouée
  noteOn(midi, velocity, late = 0) {
    if (!this.active) return;
    if (this.open.has(midi)) this.noteOff(midi);
    const note = { midi, velocity, start: Math.max(0, this.now() - this.t0 - late), end: null };
    this.open.set(midi, note);
    this.notes.push(note);
  }

  noteOff(midi) {
    if (!this.active) return;
    const note = this.open.get(midi);
    if (!note) return;
    note.end = this.now() - this.t0;
    this.open.delete(midi);
  }

  pedal(down) {
    if (!this.active) return;
    this.controls.push({ time: this.now() - this.t0, controller: 64, value: down ? 127 : 0 });
  }

  // Termine l'enregistrement. Le silence du début est retiré (0,5 s gardée avant la 1re note).
  stop() {
    if (!this.active) return null;
    const end = this.now() - this.t0;
    for (const n of this.open.values()) n.end = end;
    this.active = false;
    if (!this.notes.length) return { notes: [], controls: [], duration: 0 };

    const shift = Math.max(0, this.notes[0].start - 0.5);
    const notes = this.notes.map((n) => ({ ...n, start: n.start - shift, end: Math.max(n.start + 0.05, n.end) - shift }));
    const controls = this.controls.map((c) => ({ ...c, time: Math.max(0, c.time - shift) }));
    // Si la pédale est restée enfoncée, on la relâche à la fin
    const lastPedal = controls[controls.length - 1];
    const duration = Math.max(...notes.map((n) => n.end));
    if (lastPedal && lastPedal.value >= 64) controls.push({ time: duration, controller: 64, value: 0 });
    return { notes, controls, duration };
  }
}
