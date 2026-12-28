// Lecture des fichiers MIDI standards (.mid, formats 0 et 1).
// Renvoie une liste de « parties » : une par couple (piste, canal) contenant des notes.
import { tr } from './i18n.js';

const GM_FAMILIES = [
  'Piano', tr('Percussions chromatiques'), tr('Orgue'), tr('Guitare'), tr('Basse'), tr('Cordes'),
  'Ensemble', tr('Cuivres'), tr('Anches'), tr('Flûtes'), tr('Synthé lead'), tr('Synthé pad'),
  tr('Effets synthé'), tr('Instruments du monde'), tr('Percussions'), tr('Effets sonores'),
];

export function instrumentFamily(program) {
  return GM_FAMILIES[Math.floor((program ?? 0) / 8)] ?? 'Piano';
}

function decodeText(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).trim();
  } catch {
    return new TextDecoder('windows-1252').decode(bytes).trim();
  }
}

function findHeader(view) {
  // Certains fichiers (RIFF/RMID) ont un en-tête avant « MThd ».
  const max = Math.min(view.byteLength - 4, 4096);
  for (let i = 0; i <= max; i++) {
    if (view.getUint32(i) === 0x4d546864) return i; // 'MThd'
  }
  return -1;
}

// Segments de tempo : { tick, sec, us } (us = microsecondes par noire)
function tempoSegments(tempos, ppq) {
  const sorted = [...tempos].sort((a, b) => a.tick - b.tick);
  const segs = [{ tick: 0, sec: 0, us: 500000 }];
  for (const t of sorted) {
    const last = segs[segs.length - 1];
    if (t.tick === last.tick) {
      last.us = t.us;
    } else {
      const sec = last.sec + ((t.tick - last.tick) * last.us) / 1e6 / ppq;
      segs.push({ tick: t.tick, sec, us: t.us });
    }
  }
  return segs;
}

function makeTickToSeconds(tempos, division) {
  if (division & 0x8000) {
    // Division SMPTE (rare) : images par seconde × ticks par image.
    const fps = 256 - (division >> 8);
    const ticksPerFrame = division & 0xff;
    const tps = fps * ticksPerFrame;
    return (tick) => tick / tps;
  }
  const ppq = division;
  const segs = tempoSegments(tempos, ppq);
  return (tick) => {
    let lo = 0;
    let hi = segs.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (segs[mid].tick <= tick) lo = mid;
      else hi = mid - 1;
    }
    const s = segs[lo];
    return s.sec + ((tick - s.tick) * s.us) / 1e6 / ppq;
  };
}

function parseTrack(view, start, end, tempos, signatures) {
  let pos = start;
  let tick = 0;
  let running = 0;
  let name = '';
  const notes = [];
  const open = new Map(); // (canal*128 + note) -> [notes ouvertes]
  const programs = {};
  // Pédale forte (CC64) : une note relâchée pédale enfoncée continue jusqu'au relâchement de la pédale
  const pedalDown = new Array(16).fill(false);
  const sustained = Array.from({ length: 16 }, () => []);
  const endSustained = (channel, midi = null) => {
    sustained[channel] = sustained[channel].filter((n) => {
      if (midi !== null && n.midi !== midi) return true;
      n.endTick = tick;
      return false;
    });
  };

  const vlq = () => {
    let value = 0;
    let byte;
    do {
      byte = view.getUint8(pos++);
      value = (value << 7) | (byte & 0x7f);
    } while (byte & 0x80 && pos < end);
    return value;
  };

  while (pos < end) {
    tick += vlq();
    if (pos >= end) break;
    let status = view.getUint8(pos);
    if (status & 0x80) {
      pos++;
      if (status < 0xf0) running = status;
    } else {
      if (!running) throw new Error(tr('Fichier MIDI corrompu (running status).'));
      status = running;
    }

    if (status === 0xff) {
      const type = view.getUint8(pos++);
      const len = vlq();
      if (type === 0x51 && len === 3) {
        const us = (view.getUint8(pos) << 16) | (view.getUint8(pos + 1) << 8) | view.getUint8(pos + 2);
        tempos.push({ tick, us });
      } else if (type === 0x58 && len >= 2) {
        signatures.time.push({ tick, num: view.getUint8(pos), den: 2 ** view.getUint8(pos + 1) });
      } else if (type === 0x59 && len >= 2) {
        signatures.key.push({ tick, sf: view.getInt8(pos), minor: view.getUint8(pos + 1) === 1 });
      } else if (type === 0x03 && !name) {
        name = decodeText(new Uint8Array(view.buffer, view.byteOffset + pos, Math.min(len, end - pos)));
      } else if (type === 0x2f) {
        pos += len;
        break;
      }
      pos += len;
    } else if (status === 0xf0 || status === 0xf7) {
      pos += vlq();
    } else {
      const type = status & 0xf0;
      const channel = status & 0x0f;
      const d1 = view.getUint8(pos++);
      const d2 = type === 0xc0 || type === 0xd0 ? 0 : view.getUint8(pos++);

      if (type === 0x90 && d2 > 0) {
        endSustained(channel, d1); // la même note rejouée coupe la précédente
        const key = channel * 128 + d1;
        const note = { midi: d1, channel, velocity: d2, startTick: tick, endTick: null, releaseTick: null };
        if (!open.has(key)) open.set(key, []);
        open.get(key).push(note);
        notes.push(note);
      } else if (type === 0x80 || type === 0x90) {
        const stack = open.get(channel * 128 + d1);
        if (stack && stack.length) {
          const note = stack.shift();
          note.releaseTick = tick; // durée écrite (sans la pédale)
          if (pedalDown[channel]) sustained[channel].push(note);
          else note.endTick = tick;
        }
      } else if (type === 0xb0 && d1 === 64) {
        const down = d2 >= 64;
        if (pedalDown[channel] && !down) endSustained(channel);
        pedalDown[channel] = down;
      } else if (type === 0xc0 && programs[channel] === undefined) {
        programs[channel] = d1;
      }
    }
  }

  for (const n of notes) if (n.endTick === null) n.endTick = Math.max(tick, n.startTick + 1);
  return { name, notes, programs };
}

export function parseMidi(buffer) {
  const view = new DataView(buffer);
  const headerPos = findHeader(view);
  if (headerPos < 0) throw new Error(tr("Ce fichier n'est pas un fichier MIDI valide."));

  let pos = headerPos + 4;
  const headerLen = view.getUint32(pos);
  pos += 4;
  const division = view.getUint16(pos + 4);
  pos += headerLen;

  const tempos = [];
  const signatures = { time: [], key: [] };
  const tracks = [];
  while (pos + 8 <= view.byteLength) {
    const id = view.getUint32(pos);
    const len = view.getUint32(pos + 4);
    pos += 8;
    const end = Math.min(pos + len, view.byteLength);
    if (id === 0x4d54726b) tracks.push(parseTrack(view, pos, end, tempos, signatures)); // 'MTrk'
    pos = end;
  }
  if (!tracks.length) throw new Error(tr('Aucune piste trouvée dans ce fichier MIDI.'));

  const toSec = makeTickToSeconds(tempos, division);
  const parts = [];

  tracks.forEach((track, ti) => {
    const byChannel = new Map();
    for (const n of track.notes) {
      if (n.channel === 9) continue; // canal 10 = batterie, injouable au piano
      if (!byChannel.has(n.channel)) byChannel.set(n.channel, []);
      byChannel.get(n.channel).push(n);
    }
    const multi = byChannel.size > 1;
    for (const [channel, raw] of byChannel) {
      const notes = raw
        .map((n) => {
          const note = {
            midi: n.midi,
            velocity: n.velocity,
            start: toSec(n.startTick),
            end: Math.max(toSec(n.endTick), toSec(n.startTick) + 0.05),
          };
          if (n.releaseTick !== null && n.releaseTick < n.endTick) note.release = toSec(n.releaseTick);
          return note;
        })
        .sort((a, b) => a.start - b.start || a.midi - b.midi);
      const program = track.programs[channel] ?? 0;
      const base = track.name || tr`Piste ${ti + 1}`;
      parts.push({
        name: multi ? tr`${base} · canal ${channel + 1}` : base,
        program,
        instrument: instrumentFamily(program),
        notes,
      });
    }
  });

  if (!parts.length) throw new Error(tr('Ce fichier MIDI ne contient aucune note jouable.'));
  return { parts, meta: scoreMeta(tempos, signatures, division) };
}

// Informations pour la partition : correspondance secondes ↔ temps (noires), mesures, armures.
// Format commun à tous les morceaux (voir score.js) :
//   { tempo: [{ beat, sec, spb }], time: [{ beat, num, den }], key: [{ beat, sf, minor }] }
function scoreMeta(tempos, signatures, division) {
  if (division & 0x8000) return null; // division SMPTE : pas de notion de temps musical
  const ppq = division;
  const beatOf = (tick) => tick / ppq;
  const dedupe = (list, same) => {
    const out = [];
    for (const x of [...list].sort((a, b) => a.tick - b.tick)) {
      const prev = out[out.length - 1];
      if (prev && prev.tick === x.tick) out[out.length - 1] = x;
      else if (!prev || !same(prev, x)) out.push(x);
    }
    return out;
  };
  return {
    tempo: tempoSegments(tempos, ppq).map((s) => ({ beat: beatOf(s.tick), sec: s.sec, spb: s.us / 1e6 })),
    time: dedupe(signatures.time, (a, b) => a.num === b.num && a.den === b.den).map((t) => ({ beat: beatOf(t.tick), num: t.num, den: t.den })),
    key: dedupe(signatures.key, (a, b) => a.sf === b.sf && a.minor === b.minor).map((k) => ({ beat: beatOf(k.tick), sf: k.sf, minor: k.minor })),
  };
}
