// Micro : amène le son du piano jusqu'au moteur d'écoute (js/listen.js). Rien n'est enregistré ni envoyé.

import { PianoEar } from './listen.js';
import { tr } from './i18n.js';

const WORKLET = `registerProcessor('ecoute', class extends AudioWorkletProcessor {
  constructor() { super(); this.block = new Float32Array(1024); this.n = 0; }
  process([input]) {
    const x = input[0];
    if (x) for (let i = 0; i < x.length; i++) {
      this.block[this.n++] = x[i];
      if (this.n === 1024) { this.port.postMessage(this.block.slice()); this.n = 0; }
    }
    return true;
  }
});`;

const MESSAGES = {
  NotAllowedError: tr('Le micro est refusé. Autorisez-le pour Notes Filantes dans les réglages du navigateur ou du téléphone.'),
  NotFoundError: tr('Aucun micro trouvé sur cet appareil.'),
  NotReadableError: tr('Le micro est déjà utilisé par une autre application.'),
};

export class MicInput {
  constructor({ context, onNoteOn, onNoteOff, onChange }) {
    Object.assign(this, { context, onNoteOn, onNoteOff, onChange });
    this.on = false;
    this.starting = false;
  }

  get supported() {
    return !!navigator.mediaDevices?.getUserMedia && !!(window.AudioContext || window.webkitAudioContext);
  }

  // Niveau du son reçu, de 0 à 1 (pour le voyant)
  get level() {
    if (!this.on || !this.ear) return 0;
    return Math.max(0, Math.min(1, (Math.log10(this.ear.level + 1e-6) + 3.2) / 2.8));
  }

  async start() {
    if (this.on || this.starting) return;
    if (!this.supported) throw new Error(tr('Le micro n’est pas disponible dans ce navigateur.'));
    this.starting = true;
    try {
      // Sans les traitements prévus pour la voix : ils effacent les notes tenues
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
      });
      const Ctx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new Ctx({ latencyHint: 'interactive' });
      await this.ctx.resume();
      const track = this.stream.getAudioTracks()[0];
      const delay = (track.getSettings?.().latency || 0.03) + (this.ctx.baseLatency || 0.01);
      this.ear = new PianoEar({
        sampleRate: this.ctx.sampleRate,
        context: this.context,
        onNoteOn: (midi, velocity, late) => this.onNoteOn(midi, velocity, late + delay),
        onNoteOff: this.onNoteOff,
      });
      const source = this.ctx.createMediaStreamSource(this.stream);
      const mute = this.ctx.createGain(); // le son du micro ne ressort jamais
      mute.gain.value = 0;
      mute.connect(this.ctx.destination);
      const hear = (block) => this.on && this.ear.push(block);
      if (this.ctx.audioWorklet) {
        const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
        await this.ctx.audioWorklet.addModule(url);
        URL.revokeObjectURL(url);
        this.node = new AudioWorkletNode(this.ctx, 'ecoute', { numberOfInputs: 1, numberOfOutputs: 1 });
        this.node.port.onmessage = (e) => hear(e.data);
      } else {
        this.node = this.ctx.createScriptProcessor(1024, 1, 1);
        this.node.onaudioprocess = (e) => hear(new Float32Array(e.inputBuffer.getChannelData(0)));
      }
      source.connect(this.node);
      this.node.connect(mute);
      // Micro débranché ou repris par le système
      track.onended = () => this.stop();
      this.on = true;
    } catch (e) {
      this.release();
      throw new Error(MESSAGES[e.name] || tr('Impossible d’ouvrir le micro.'), { cause: e });
    } finally {
      this.starting = false;
      this.onChange();
    }
  }

  release() {
    this.stream?.getTracks().forEach((t) => {
      t.onended = null;
      t.stop();
    });
    this.node?.disconnect();
    this.ctx?.close().catch(() => {});
    this.stream = this.node = this.ctx = null;
  }

  stop() {
    if (!this.on) return;
    this.on = false;
    this.ear.reset();
    this.release();
    this.onChange();
  }
}
