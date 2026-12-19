// Écriture de fichiers MIDI standards (format 1) à partir de notes en secondes.

function vlq(n) {
  const bytes = [n & 0x7f];
  while ((n >>= 7)) bytes.unshift((n & 0x7f) | 0x80);
  return bytes;
}

function chunk(id, data) {
  const len = data.length;
  return [...id].map((c) => c.charCodeAt(0)).concat([(len >>> 24) & 255, (len >>> 16) & 255, (len >>> 8) & 255, len & 255], data);
}

function metaText(type, text) {
  const bytes = [...new TextEncoder().encode(text)].slice(0, 127);
  return [0xff, type, bytes.length, ...bytes];
}

/**
 * @param {Array<{name?: string, channel?: number, notes: Array<{midi, start, end, velocity?}>,
 *                controls?: Array<{time, controller, value}>}>} tracks
 * @param {{title?: string, bpm?: number, ppq?: number, meta?: object}} options
 *   meta (facultatif) : carte des tempos { tempo: [{ beat, sec, spb }], time: [{ beat, num, den }], key: [{ beat, sf, minor }] },
 *   pour écrire un tempo variable, la mesure et l'armure (le temps 0 doit tomber à 0 s).
 * @returns {Uint8Array}
 */
export function writeMidi(tracks, { title = '', bpm = 120, ppq = 480, meta = null } = {}) {
  const tempo = meta?.tempo?.length ? meta.tempo : [{ beat: 0, sec: 0, spb: 60 / bpm }];
  const beatOf = (sec) => {
    let s = tempo[0];
    for (const x of tempo) if (x.sec <= sec + 1e-9) s = x;
    return s.beat + (sec - s.sec) / s.spb;
  };
  const tick = (sec) => Math.max(0, Math.round(beatOf(sec) * ppq));

  // Piste 0 : titre, tempos, mesure et armure
  const cev = [];
  for (const t of tempo) {
    const us = Math.max(1, Math.min(0xffffff, Math.round(t.spb * 1e6)));
    cev.push({ tick: Math.round(t.beat * ppq), data: [0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255] });
  }
  for (const t of meta?.time || []) {
    cev.push({ tick: Math.round(t.beat * ppq), data: [0xff, 0x58, 4, t.num, Math.round(Math.log2(t.den)), 24, 8] });
  }
  for (const k of meta?.key || []) {
    cev.push({ tick: Math.round(k.beat * ppq), data: [0xff, 0x59, 2, k.sf & 255, k.minor ? 1 : 0] });
  }
  cev.sort((a, b) => a.tick - b.tick);
  const conductor = [0, ...metaText(0x03, title || 'Notes Filantes')];
  let lastC = 0;
  for (const e of cev) {
    conductor.push(...vlq(e.tick - lastC), ...e.data);
    lastC = e.tick;
  }
  conductor.push(0, 0xff, 0x2f, 0);
  const chunks = [chunk('MTrk', conductor)];

  for (const t of tracks) {
    const ch = (t.channel ?? 0) & 0x0f;
    const events = [];
    for (const n of t.notes) {
      const on = tick(n.start);
      const off = Math.max(on + 1, tick(n.end));
      const vel = Math.max(1, Math.min(127, Math.round(n.velocity ?? 80)));
      events.push({ tick: on, order: 2, data: [0x90 | ch, n.midi, vel] });
      events.push({ tick: off, order: 0, data: [0x80 | ch, n.midi, 0] });
    }
    for (const c of t.controls || []) {
      events.push({ tick: tick(c.time), order: 1, data: [0xb0 | ch, c.controller, c.value] });
    }
    // À tick égal : relâchements d'abord, puis contrôleurs, puis nouvelles notes
    events.sort((a, b) => a.tick - b.tick || a.order - b.order);

    const data = t.name ? [0, ...metaText(0x03, t.name)] : [];
    let last = 0;
    for (const e of events) {
      data.push(...vlq(e.tick - last), ...e.data);
      last = e.tick;
    }
    data.push(0, 0xff, 0x2f, 0);
    chunks.push(chunk('MTrk', data));
  }

  const header = chunk('MThd', [0, 1, (chunks.length >> 8) & 255, chunks.length & 255, (ppq >> 8) & 255, ppq & 255]);
  return new Uint8Array(header.concat(...chunks));
}
