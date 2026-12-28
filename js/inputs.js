// Entrées : piano via Web MIDI (USB) ou Bluetooth direct, et clavier d'ordinateur.

import { BleMidiPort, BLE_MIDI_SERVICE } from './ble-midi.js';
import { native, NativeMidi } from './native.js';
import { tr, lang } from './i18n.js';

export class MidiConnection {
  constructor({ onNoteOn, onNoteOff, onPedal, onChange, onProgram, onPedalCommand }) {
    this.onPedalCommand = onPedalCommand; // pédales gauche (una corda) et du milieu (sostenuto)
    this.onProgram = onProgram; // le piano annonce le son choisi sur son panneau
    this.bank = { msb: 0, lsb: 0 };
    this.onNoteOn = onNoteOn;
    this.onNoteOff = onNoteOff;
    this.onPedal = onPedal;
    this.onChange = onChange;
    this.access = null;
    this.ble = null; // piano connecté directement en Bluetooth
    // Appli mobile : câble et Bluetooth passent par le système du téléphone
    this.native = native ? new NativeMidi(() => {
      this.bindInputs();
      this.onChange();
    }) : null;
    this.error = null;
    this.output = null; // MIDIOutput choisi pour l'accompagnement (ou null = synthé)
    this.wanted = ''; // nom du piano choisi, repris dès qu'il est connecté
  }

  get supported() {
    return typeof navigator.requestMIDIAccess === 'function';
  }

  // Une liaison perdue est-elle en train d'être rétablie ?
  get reconnecting() {
    return !!(this.ble?.reconnecting || this.native?.reconnecting);
  }

  // Retour au premier plan
  resume() {
    this.ble?.resume();
    this.native?.resume();
  }

  async connect() {
    if (this.native) {
      try {
        await this.native.connect();
        this.error = null;
      } catch (e) {
        this.error = e.message || tr('MIDI indisponible sur cet appareil.');
      }
      this.onChange();
      return;
    }
    if (!this.supported) {
      this.error = tr('MIDI non disponible dans ce navigateur (utilisez Chrome).');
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
      this.error = tr('Accès MIDI refusé. Autorisez-le dans les réglages du site.');
    }
    this.onChange();
  }

  get bluetoothSupported() {
    if (this.native) return true;
    return typeof navigator.bluetooth?.requestDevice === 'function';
  }

  // Ouvre la liste des pianos Bluetooth du navigateur (à appeler depuis un appui sur un bouton).
  // Renvoie false si l'utilisateur ferme la liste ; lève une erreur si la liaison échoue.
  async connectBluetooth() {
    if (this.native) return this.native.connectBluetooth();
    let device;
    try {
      device = await navigator.bluetooth.requestDevice({
        filters: [{ services: [BLE_MIDI_SERVICE] }, { namePrefix: 'CLP' }],
        optionalServices: [BLE_MIDI_SERVICE],
      });
    } catch (e) {
      if (e.name === 'NotFoundError') return false;
      throw e;
    }
    this.ble?.close();
    const port = new BleMidiPort(device, () => {
      this.bindInputs();
      this.onChange();
    });
    this.ble = port;
    try {
      await port.open();
    } catch (e) {
      port.close();
      if (this.ble === port) this.ble = null;
      throw e;
    }
    return true;
  }

  // Ports connectés : ceux du système (Web MIDI), puis le piano Bluetooth
  ports(kind) {
    const all = this.access ? [...this.access[kind].values()] : [];
    if (this.ble) all.push(this.ble);
    if (this.native) all.push(...this.native.ports);
    return all.filter((p) => p.state === 'connected');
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
    else if (type === 0xb0 && data[1] === 67) this.onPedalCommand?.('left', data[2] >= 64);
    else if (type === 0xb0 && data[1] === 66) this.onPedalCommand?.('middle', data[2] >= 64);
    else if ((data[0] & 0x0f) === 0) {
      // Changement de son sur le canal 1 : sélection de banque puis numéro de programme
      if (type === 0xb0 && data[1] === 0) this.bank.msb = data[2];
      else if (type === 0xb0 && data[1] === 32) this.bank.lsb = data[2];
      else if (type === 0xc0) this.onProgram?.({ msb: this.bank.msb, lsb: this.bank.lsb, program: data[1] });
    }
  }

  // Sortie vers le piano lui-même (pour changer son son), même si l'accompagnement passe par le synthé :
  // la sortie choisie, sinon celle qui porte le nom d'une entrée connectée, sinon la première.
  get pianoOutput() {
    if (this.output?.state === 'connected') return this.output;
    const names = new Set(this.inputs.map((i) => i.name));
    return this.outputs.find((o) => names.has(o.name)) || this.outputs[0] || null;
  }

  // Choisit le son du piano : sélection de banque (MSB, LSB) puis programme, sur le canal 1
  setPianoVoice({ msb, lsb, program }) {
    const out = this.pianoOutput;
    if (!out) return false;
    out.send([0xb0, 0, msb]);
    out.send([0xb0, 32, lsb]);
    out.send([0xc0, program]);
    return true;
  }

  get inputs() {
    return this.ports('inputs');
  }

  get outputs() {
    return this.ports('outputs');
  }

  setOutput(id) {
    this.output = this.outputs.find((o) => o.id === id) || null;
  }

  // Choix de l'utilisateur, à retenir : le nom du piano ('' = son intégré)
  chooseOutput(id) {
    this.setOutput(id);
    this.wanted = this.output?.name || '';
    return this.wanted;
  }

  // Sortie à utiliser maintenant : celle en cours, sinon le piano retenu s'il est là, sinon le son intégré.
  // Un même piano porte un nom un peu différent selon la liaison : « CLP-825 MIDI (Bluetooth) ».
  get bestOutput() {
    const all = this.outputs;
    const model = (name) => (name || '').replace(/\s*\(.*\)\s*$/, '').trim();
    return all.find((o) => o.id === this.output?.id)
      || (this.wanted && (all.find((o) => o.name === this.wanted) || all.find((o) => model(o.name) && model(o.name) === model(this.wanted))))
      || null;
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
    const fallback = { notes: tr('Q Z S E D F T G Y H U J K'), down: lang === 'fr' ? 'W' : 'Z', up: 'X' };
    try {
      if (!navigator.keyboard?.getLayoutMap) return fallback;
      const map = await navigator.keyboard.getLayoutMap();
      if (!map.size) return fallback; // téléphone sans clavier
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
