// Transcription d'un enregistrement audio en notes (audio → MIDI), directement sur l'appareil.
// Moteur : Basic Pitch de Spotify (licence Apache 2.0), sur TensorFlow.js. Il est chargé à la demande
// depuis le CDN jsDelivr à la première utilisation, puis gardé en cache par l'appli.
// L'audio n'est jamais envoyé : tout le calcul se fait dans le navigateur.

import { native } from './native.js';
import { tr } from './i18n.js';

// L'appli mobile embarque le moteur (tools/build-mobile.mjs) : aucun code n'y est téléchargé.
const local = (path) => new URL(`../vendor/${path}`, import.meta.url).href;
const BASIC_PITCH = native ? local('basic-pitch.js') : 'https://cdn.jsdelivr.net/npm/@spotify/basic-pitch@1.0.1/+esm';
const MODEL = native ? local('basic-pitch-model/model.json') : 'https://cdn.jsdelivr.net/npm/@spotify/basic-pitch@1.0.1/model/model.json';
const SAMPLE_RATE = 22050; // fréquence imposée par le modèle
export const MAX_SECONDS = 12 * 60;

const AUDIO_EXT = /\.(mp3|wav|wave|m4a|aac|ogg|oga|opus|flac|webm|weba|3gp|amr)$/i;
export const isAudioFile = (file) => (file.type.startsWith('audio/') && !/\bmid|midi/i.test(file.type)) || AUDIO_EXT.test(file.name);

// Décodage (mp3, wav, m4a…) puis conversion en mono 22 050 Hz
export async function decodeAudio(arrayBuffer) {
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC();
  let decoded;
  try {
    decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
  } catch {
    throw new Error(tr('Format audio non reconnu par le navigateur (essayez un fichier MP3 ou WAV).'));
  } finally {
    ctx.close?.();
  }
  if (decoded.duration > MAX_SECONDS) throw new Error(tr`Enregistrement trop long (${Math.round(decoded.duration / 60)} min) : 12 minutes au maximum.`);
  const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * SAMPLE_RATE)), SAMPLE_RATE);
  const src = off.createBufferSource();
  src.buffer = decoded;
  src.connect(off.destination); // le passage en mono mélange les canaux gauche et droit
  src.start();
  return off.startRendering();
}

// Notes détectées → notes de l'appli (secondes, vélocité d'après l'intensité)
export function notesFromEvents(events, { minAmplitude = 0.12, minDuration = 0.05 } = {}) {
  const kept = events.filter((e) => e.amplitude >= minAmplitude && e.durationSeconds >= minDuration && e.pitchMidi >= 21 && e.pitchMidi <= 108);
  // Harmonique prise pour une note : une octave (ou une douzième) au-dessus d'une note plus forte qui sonne déjà
  const ghost = (e) =>
    kept.some((b) => {
      const iv = e.pitchMidi - b.pitchMidi;
      if (iv !== 12 && iv !== 19) return false;
      const sounding = b.startTimeSeconds <= e.startTimeSeconds + 0.03 && b.startTimeSeconds + b.durationSeconds > e.startTimeSeconds + 0.03;
      return sounding && e.amplitude < b.amplitude * 0.7;
    });
  return kept
    .filter((e) => !ghost(e))
    .map((e) => ({
      midi: e.pitchMidi,
      start: Math.max(0, e.startTimeSeconds),
      end: Math.max(0, e.startTimeSeconds) + e.durationSeconds,
      velocity: Math.max(20, Math.min(120, Math.round(25 + e.amplitude * 100))),
    }))
    .sort((a, b) => a.start - b.start || a.midi - b.midi);
}

let enginePromise = null;
function loadEngine() {
  if (!enginePromise) {
    enginePromise = import(BASIC_PITCH).catch((err) => {
      enginePromise = null;
      console.error(err);
      throw new Error(tr('Impossible de charger le moteur de transcription : vérifiez la connexion Internet (nécessaire la première fois).'));
    });
  }
  return enginePromise;
}

// onProgress(étape, fraction) : 'engine' (chargement), 'decode', 'analyse' (0 → 1), 'notes'
export async function transcribe(arrayBuffer, { onProgress = () => {}, isCancelled = () => false } = {}) {
  onProgress('decode', 0);
  const audio = await decodeAudio(arrayBuffer);
  onProgress('engine', 0);
  const { BasicPitch, outputToNotesPoly, noteFramesToTime } = await loadEngine();
  if (isCancelled()) throw new DOMException(tr('Annulé'), 'AbortError');
  const model = new BasicPitch(MODEL);
  const frames = [];
  const onsets = [];
  await model.evaluateModel(
    audio,
    (f, o) => {
      for (const row of f) frames.push(row);
      for (const row of o) onsets.push(row);
    },
    (p) => {
      if (isCancelled()) throw new DOMException(tr('Annulé'), 'AbortError');
      onProgress('analyse', p);
    },
  );
  onProgress('notes', 1);
  // Seuils réglés pour le piano : début de note net, au moins ~90 ms, fréquences du clavier
  const events = noteFramesToTime(outputToNotesPoly(frames, onsets, 0.5, 0.3, 8, true, 4300, 26));
  return { notes: notesFromEvents(events), duration: audio.duration };
}
