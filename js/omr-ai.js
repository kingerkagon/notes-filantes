// Lecture d'une partition (scan, photo, PDF) par l'IA Claude, avec la clé API de l'utilisateur.
// La clé reste sur l'appareil (stockage local) et n'est envoyée qu'à api.anthropic.com.
// Appel direct en HTTP : l'appli n'a pas d'étape de compilation pour embarquer le SDK.

import { aiToModel } from './score-model.js';

export const AI_KEY = 'notes-filantes-apikey';
const MODEL = 'claude-opus-5-5';

const VOICE_RULES = `Each voice is a string of space-separated tokens, in time order, filling the whole measure:
- Note: PITCH:DURATION, e.g. "E4:4" (C4 = middle C). Write the pitch actually played: apply the key signature, accidentals carried through the measure, and octave signs (8va) yourself. Sharps "#", flats "b", e.g. "F#4:8", "Bb3:2".
- Chord (same duration, same stem): "C3+E3+G3:2".
- Rest: "R:4". Use rests so each voice adds up to the measure length (except a pickup measure).
- Durations: 1 whole, 2 half, 4 quarter, 8 eighth, 16 sixteenth, 32; add "." for dotted ("4." = dotted quarter), ".." for double-dotted, "t" for triplet ("8t").
- Fingering printed above/below a note: "_N" after the pitch, e.g. "E4_1:4", "C3_5+G3_1:2".
- Tie to the next note of the same pitch: "~" at the end of the token, e.g. "E4:2.~".
- Grace notes (small notes, slashed or not): write them just before their main note with the duration "g", e.g. "A#4:g E4:4"; a grace chord: "G4+B4:g". They take no time in the measure.
- Ignore ornaments, dynamics, lyrics and chord symbols.`;

const PROMPT = `Transcribe this piano score into JSON, as exactly as you can.
Write the measures in the order they are played: expand repeat signs, first/second endings, D.C. and D.S. instructions.
For each measure give each staff (upper staff first, then lower staff); put each independent voice of a staff (different stem directions or overlapping rhythms) in its own string.
${VOICE_RULES}
"tempo" is the metronome mark in quarter notes per minute (convert other beat units), or 0 if none. "key_fifths": number of sharps (positive) or flats (negative). "pickup_beats": length in quarter notes of an incomplete first measure, or 0.
In each measure, repeat time_num, time_den and key_fifths (they may change during the piece).`;

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'tempo', 'time_num', 'time_den', 'key_fifths', 'pickup_beats', 'staves', 'measures'],
  properties: {
    title: { type: 'string' },
    tempo: { type: 'integer' },
    time_num: { type: 'integer' },
    time_den: { type: 'integer' },
    key_fifths: { type: 'integer' },
    pickup_beats: { type: 'number' },
    staves: { type: 'integer' },
    measures: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['time_num', 'time_den', 'key_fifths', 'staves'],
        properties: {
          time_num: { type: 'integer' },
          time_den: { type: 'integer' },
          key_fifths: { type: 'integer' },
          staves: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['voices'],
              properties: { voices: { type: 'array', items: { type: 'string' } } },
            },
          },
        },
      },
    },
  },
};

const toBase64 = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

// Photo réduite (l'API refuse les images trop grandes) et convertie en JPEG
async function imageBlock(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.9));
  const data = toBase64(new Uint8Array(await blob.arrayBuffer()));
  return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } };
}

/**
 * Envoie les fichiers (un PDF ou des photos, dans l'ordre des pages) et renvoie le modèle de partition.
 * onProgress(texte) reçoit l'avancement ; signal permet d'annuler.
 */
export async function readScoreWithAI(files, { apiKey, onProgress = () => {}, signal } = {}) {
  if (!apiKey) throw new Error('Ajoutez votre clé API Anthropic dans les réglages pour lire les scans et les photos.');
  const content = [];
  for (const f of files) {
    if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
      const data = toBase64(new Uint8Array(await f.arrayBuffer()));
      content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } });
    } else content.push(await imageBlock(f));
  }
  content.push({ type: 'text', text: PROMPT });
  onProgress('Envoi de la partition…');

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal,
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2026-10-21',
      'anthropic-beta': 'server-side-fallback-2026-07-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 64000,
      stream: true,
      fallbacks: 'default',
      output_config: { effort: 'high', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content }],
    }),
  });
  if (!res.ok) {
    let msg = '';
    try {
      msg = (await res.json())?.error?.message || '';
    } catch {
      /* réponse non JSON */
    }
    if (res.status === 401) throw new Error('Clé API refusée : vérifiez-la dans les réglages.');
    if (res.status === 429 || res.status === 529) throw new Error('Le service est surchargé : réessayez dans un moment.');
    if (/credit/i.test(msg)) throw new Error('Crédit API épuisé : rechargez votre compte sur la console Anthropic.');
    throw new Error(`Erreur du service (${res.status}) ${msg}`.trim());
  }

  // Réponse en flux : on assemble le texte au fil de l'eau
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let text = '';
  let stop = null;
  let thinking = false;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let cut;
    while ((cut = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, cut);
      buf = buf.slice(cut + 2);
      const data = chunk.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
      if (!data) continue;
      let ev;
      try {
        ev = JSON.parse(data);
      } catch {
        continue;
      }
      if (ev.type === 'content_block_start') thinking = ev.content_block?.type === 'thinking';
      if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
        text += ev.delta.text;
        const m = text.match(/"voices"/g);
        onProgress(`Lecture des mesures… (${m ? Math.ceil(m.length / 2) : 0})`);
      } else if (thinking && ev.type === 'content_block_delta') onProgress('Analyse de la partition…');
      if (ev.type === 'message_delta' && ev.delta?.stop_reason) stop = ev.delta.stop_reason;
      if (ev.type === 'error') throw new Error(ev.error?.message || 'Erreur du service pendant la lecture.');
    }
  }
  if (stop === 'refusal') throw new Error('L’IA a refusé de lire ce document.');
  if (stop === 'max_tokens') throw new Error('Partition trop longue pour une seule lecture : envoyez-la en plusieurs parties.');
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('Réponse de l’IA illisible : réessayez.');
  }
  return aiToModel(json);
}
