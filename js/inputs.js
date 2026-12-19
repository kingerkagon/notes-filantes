// Entrées : piano via Web MIDI (USB ou Bluetooth) et clavier d'ordinateur.

export class MidiConnection {
  constructor({ onNoteOn, onNoteOff, onPedal, onChange }) {
    this.onNoteOn = onNoteOn;
    this.onNoteOff = onNoteOff;
    this.onPedal = onPedal;
    this.onChange = onChange;
    this.access = null;
    this.error = null;
    this.output = null; // MIDIOutput choisi pour l'accompagnement (ou null = synthé)
  }

  get supported() {
    return typeof navigator.requestMIDIAccess === 'function';
  }

  async connect() {
    if (!this.supported) {
      this.error = 'MIDI non disponible dans ce navigateur (utilisez Chrome).';
      this.onChange();
      return;
    }
    try {
      this.access = await navigator.requestMIDIAccess({ sysex: false });
      this.error = null;
      this.access.onstatechange = () => {
        this.bindInputs();
        this.onChange();
      };
      this.bindInputs();
    } catch (e) {
      this.error = 'Accès MIDI refusé. Autorisez-le dans les réglages du site.';
    }
    this.onChange();
  }

  bindInputs() {
    for (const input of this.inputs) {
      input.onmidimessage = (e) => this.handle(e.data);
    }
  }

  handle(data) {
    const type = data[0] & 0xf0;
    if (type === 0x90 && data[2] > 0) this.onNoteOn(data[1], data[2]);
    else if (type === 0x80 || type === 0x90) this.onNoteOff(data[1]);
    else if (type === 0xb0 && data[1] === 64) this.onPedal?.(data[2] >= 64); // pédale forte
  }

  get inputs() {
    return this.access ? [...this.access.inputs.values()].filter((p) => p.state === 'connected') : [];
  }

  get outputs() {
    return this.access ? [...this.access.outputs.values()].filter((p) => p.state === 'connected') : [];
  }

  setOutput(id) {
    this.output = this.outputs.find((o) => o.id === id) || null;
  }

  send(bytes) {
    if (this.output && this.output.state === 'connected') this.output.send(bytes);
  }
}

// Correspondance par position physique des touches (fonctionne en AZERTY comme en QWERTY).
// Rangée du milieu = touches blanches, rangée du dessus = touches noires.
const KEY_CODES = [
  'KeyA', 'KeyW', 'KeyS', 'KeyE', 'KeyD', 'KeyF', 'KeyT', 'KeyG', 'KeyY', 'KeyH',
  'KeyU', 'KeyJ', 'KeyK', 'KeyO', 'KeyL', 'KeyP', 'Semicolon',
];
const OCTAVE_DOWN = 'KeyZ';
const OCTAVE_UP = 'KeyX';

export class ComputerKeyboard {
  constructor({ onNoteOn, onNoteOff }) {
    this.onNoteOn = onNoteOn;
    this.onNoteOff = onNoteOff;
    this.base = 60;
    this.down = new Map(); // code -> midi
    window.addEventListener('keydown', (e) => this.keydown(e));
    window.addEventListener('keyup', (e) => this.keyup(e));
    window.addEventListener('blur', () => this.releaseAll());
  }

  ignore(e) {
    const tag = e.target?.tagName;
    return e.ctrlKey || e.metaKey || e.altKey || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
  }

  keydown(e) {
    if (this.ignore(e) || e.repeat) return;
    if (e.code === OCTAVE_DOWN || e.code === OCTAVE_UP) {
      this.releaseAll();
      this.base = Math.max(24, Math.min(96, this.base + (e.code === OCTAVE_UP ? 12 : -12)));
      return;
    }
    const idx = KEY_CODES.indexOf(e.code);
    if (idx < 0) return;
    e.preventDefault();
    const midi = this.base + idx;
    this.down.set(e.code, midi);
    this.onNoteOn(midi, 90);
  }

  keyup(e) {
    const midi = this.down.get(e.code);
    if (midi === undefined) return;
    this.down.delete(e.code);
    this.onNoteOff(midi);
  }

  releaseAll() {
    for (const midi of this.down.values()) this.onNoteOff(midi);
    this.down.clear();
  }

  // Libellés réels des touches selon la disposition du clavier (ex. AZERTY)
  async labels() {
    const fallback = { notes: 'Q Z S E D F T G Y H U J K', down: 'W', up: 'X' };
    try {
      if (!navigator.keyboard?.getLayoutMap) return fallback;
      const map = await navigator.keyboard.getLayoutMap();
      const get = (code) => (map.get(code) || '?').toUpperCase();
      return {
        notes: KEY_CODES.slice(0, 13).map(get).join(' '),
        down: get(OCTAVE_DOWN),
        up: get(OCTAVE_UP),
      };
    } catch {
      return fallback;
    }
  }
}
