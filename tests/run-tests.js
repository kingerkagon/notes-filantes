import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pickLang, translate } from '../js/i18n.js';
import { readFileSync } from 'fs';
// Tests sans dépendance : node tests/run-tests.js
import assert from 'assert';
import { parseMidi } from '../js/midi-file.js';
import { buildSong, guessAssignment, demoParts, applyFingers, fingerKey, defaultInstrument, INSTRUMENTS } from '../js/song.js';
import { noteName, pcName, spelledLabel, setNaming } from '../js/names.js';
import { voice } from '../js/catalog.js';
import { MidiConnection } from '../js/inputs.js';
import { BleMidiParser, BleMidiPort, packBleMidi } from '../js/ble-midi.js';
import { parseSheet, buildSheetSong, parseChord, chordLabel } from '../js/sheet.js';
import { readScorePdf, playOrder } from '../js/omr.js';
import { Cloud, parseRecovery } from '../js/cloud.js';
import { fixNote, noteValue, carryFingers, mergeErrors, hardestBars } from '../js/score-fix.js';
import { modelToSong } from '../js/score-model.js';
import { Player } from '../js/player.js';
import { CATALOG, _PIECES, catalogParts, catalogBeats, catalogMeta, noteToMidi } from '../js/catalog.js';
import { writeMidi } from '../js/midi-writer.js';
import { Recorder } from '../js/recorder.js';
import { spell, spelledName, buildScore, decompose, detectPickup, keySignatureSteps, estimateKey } from '../js/score.js';
import { ReadingTrainer, notePool, readingName } from '../js/reading.js';
import { generateSight, keyInfo } from '../js/sight.js';
import { Progress, addDays } from '../js/progress.js';
import { PulseGrid, TempoRamp, pulseUnit } from '../js/metronome.js';
import { makeBackup, readBackup, mergeEntry, mergeLocal, mergeDeleted, isDeleted, LOCAL_KEYS } from '../js/backup.js';
import { defaultMeta } from '../js/score.js';
import { staffReach } from '../js/score-view.js';
import { splitSections, makeSection, sectionLabel, sectionTimes } from '../js/sections.js';
import { parseMusicXml, parseXml, unzipMxl, isZip, isMidi } from '../js/musicxml.js';
import { velocityLevel, judgeDynamic, songHasDynamics, DynamicsTrainer } from '../js/dynamics.js';
import { chordInfo, scaleInfo, TheoryTrainer } from '../js/theory.js';
import { EarTrainer, INTERVALS } from '../js/ear.js';
import { COURSE, ALL_LESSONS, CourseState } from '../js/course.js';
import zlib from 'zlib';
import { notesFromEvents, isAudioFile } from '../js/transcribe.js';
import { analyseTiming, buildTimingMeta, beatsFromMeta, bpmOf, detectKey, doubleBeats, halveBeats } from '../js/tempo.js';
import { compareTake, timingAdvice, reviewNotes } from '../js/compare.js';
import { STYLES, SCALES, scaleMarks, barEvents, chordName } from '../js/improv.js';
import { recognizeChord, ACCOMP_PIECES, buildAccompaniment, voiceChord, parseSymbol } from '../js/chords.js';

import { crowdLight } from '../js/renderer.js';
import { NoteEditor } from '../js/editor.js';
import { splitHands, doubtPassages, SPLIT_WEIGHTS } from '../js/hand-split.js';
import { SkipTaps, skipTarget, clampTime, pinchValue, nearest, barSpan } from '../js/skip-taps.js';
import { simplifySong } from '../js/simplify.js';
import { PianoEar } from '../js/listen.js';
import { planHand, planSong, handAt } from '../js/fingering.js';
import { makeRig, solveHand, localTips, KEY } from '../js/hand-pose.js';
import { handFrame } from '../js/hand-motion.js';

let failed = 0;
const queue = [];
function test(name, fn) {
  queue.push([name, fn]);
}

// --- Construction d'un petit fichier MIDI de test (format 1, PPQ 480) ---
const vlq = (n) => {
  const bytes = [n & 0x7f];
  while ((n >>= 7)) bytes.unshift((n & 0x7f) | 0x80);
  return bytes;
};
const chunk = (id, data) => [...Buffer.from(id), ...[24, 16, 8, 0].map((s) => (data.length >> s) & 0xff), ...data];
function midiFile(tracks) {
  const header = chunk('MThd', [0, 1, 0, tracks.length, 0x01, 0xe0]);
  return new Uint8Array([...header, ...tracks.flatMap((t) => chunk('MTrk', t))]).buffer;
}
const name = (s) => [0, 0xff, 0x03, s.length, ...Buffer.from(s)];
const eot = [0, 0xff, 0x2f, 0];

const conductor = [
  0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, // 120 BPM (500 000 µs)
  ...vlq(1920), 0xff, 0x51, 3, 0x0f, 0x42, 0x40, // 60 BPM après 4 temps
  ...eot,
];
const right = [
  ...name('Main droite'),
  0, 0x90, 72, 100, // Do4
  ...vlq(480), 72, 0, // running status + vélocité 0 = note off
  0, 76, 100,
  ...vlq(480), 0x80, 76, 0,
  ...vlq(960), 0x90, 79, 90, // à 4 temps (tick 1920) → 2 s
  ...vlq(480), 0x80, 79, 0, // dure 1 temps à 60 BPM = 1 s
  ...eot,
];
const left = [
  ...name('Main gauche'),
  0, 0x91, 48, 80,
  ...vlq(1920), 0x81, 48, 0,
  0, 0x99, 36, 100, ...vlq(10), 0x89, 36, 0, // batterie : doit être ignorée
  ...eot,
];

test('lecture du fichier MIDI et des pistes', () => {
  const { parts } = parseMidi(midiFile([conductor, right, left]));
  assert.strictEqual(parts.length, 2);
  assert.strictEqual(parts[0].name, 'Main droite');
  assert.deepStrictEqual(parts[0].notes.map((n) => n.midi), [72, 76, 79]);
  assert.strictEqual(parts[1].notes.length, 1, 'la batterie est ignorée');
});

test('conversion du temps avec changement de tempo', () => {
  const { parts } = parseMidi(midiFile([conductor, right, left]));
  const [a, b, c] = parts[0].notes;
  assert.ok(Math.abs(a.start - 0) < 1e-9 && Math.abs(a.end - 0.5) < 1e-9);
  assert.ok(Math.abs(b.start - 0.5) < 1e-9);
  assert.ok(Math.abs(c.start - 2) < 1e-9, `début ${c.start}`);
  assert.ok(Math.abs(c.end - 3) < 1e-9, `fin ${c.end}`);
});

test('fichier invalide refusé', () => {
  assert.throws(() => parseMidi(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer));
});

test('attribution automatique des mains', () => {
  const { parts } = parseMidi(midiFile([conductor, right, left]));
  assert.deepStrictEqual(guessAssignment(parts), ['R', 'L']);
  assert.deepStrictEqual(guessAssignment([parts[0]]), ['D']);
  assert.deepStrictEqual(guessAssignment([parts[0]], 'S'), ['S'], 'limite à Do3 au choix');
});

test('mains réparties par le calcul : meilleures que Do3 sur les morceaux du catalogue', () => {
  let total = 0;
  let auto = 0;
  let fixed = 0;
  for (const c of CATALOG.filter((p) => p.file)) {
    const buf = readFileSync(new URL(`../${c.file}`, import.meta.url));
    const { parts } = parseMidi(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    const known = buildSong(c.title, parts, guessAssignment(parts)).notes.filter((n) => 'RL'.includes(n.hand));
    // Toutes les notes sur une seule piste ; la vraie main est gardée à côté
    const one = [{ name: 'Piano', program: 0, notes: known.map(({ midi, start, end, hand }) => ({ midi, start, end, velocity: 80, real: hand })) }];
    const right = (a) => buildSong(c.title, one, [a]).notes.filter((n) => n.hand === n.real).length;
    total += known.length;
    auto += right('D');
    fixed += right('S');
  }
  assert.ok(auto / total > 0.92, `calcul : ${((auto / total) * 100).toFixed(1)} %`);
  assert.ok(auto > fixed + total * 0.1, `Do3 : ${((fixed / total) * 100).toFixed(1)} %`);
});

test('mains réparties par le calcul : mélodie seule, main déjà connue, éditeur', () => {
  const [melody, bass] = demoParts();
  assert.ok(buildSong('t', [melody], ['D']).notes.every((n) => n.hand === 'R'), 'mélodie seule : une seule main');
  assert.ok(buildSong('t', [{ ...melody, notes: [...melody.notes, ...bass.notes] }], ['D']).notes.every((n) => n.hand === (n.midi < 55 ? 'L' : 'R')));
  assert.ok(buildSong('t', [melody, bass], ['L', 'D']).notes.filter((n) => n.part === 0).every((n) => n.hand === 'L'), 'piste attribuée : inchangée');
  // note imposée : elle garde sa main
  const N = (midi, hand) => ({ midi, start: 0, end: 1, ...(hand ? { hand } : {}) });
  const notes = [N(48), N(60, 'L'), N(72)];
  const g = splitHands(notes);
  assert.deepStrictEqual(notes.map((n) => g.get(n)), ['L', 'L', 'R']);
  assert.strictEqual(splitHands([]).size, 0);
});

test('mains : les passages douteux repèrent plus de la moitié des erreurs du calcul', () => {
  let errors = 0;
  let found = 0;
  let notes = 0;
  let covered = 0;
  for (const c of CATALOG.filter((p) => p.file)) {
    const buf = readFileSync(new URL(`../${c.file}`, import.meta.url));
    const { parts } = parseMidi(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    const known = buildSong(c.title, parts, guessAssignment(parts)).notes.filter((n) => 'RL'.includes(n.hand));
    const song = buildSong(c.title, [{ name: 'Piano', program: 0, notes: known.map(({ midi, start, end, hand }) => ({ midi, start, end, velocity: 80, real: hand })) }], ['D']);
    const list = doubtPassages(song.notes);
    for (const n of song.notes) {
      const inside = list.some((p) => n.start >= p.start - 0.5 && n.start <= p.end + 0.5);
      notes++;
      if (inside) covered++;
      if (n.hand !== n.real) {
        errors++;
        if (inside) found++;
      }
    }
  }
  assert.ok(found / errors > 0.55, `erreurs repérées : ${((found / errors) * 100).toFixed(0)} %`);
  assert.ok(covered / notes < 0.45, `notes à relire : ${((covered / notes) * 100).toFixed(0)} %`);
});

test('mains : valse, l’accord des temps 2 et 3 reste entier à la main gauche', () => {
  const N = (midi, start, len) => ({ midi, start, end: start + len, velocity: 80 });
  const notes = [];
  // basse au temps 1, accord aux temps 2 et 3, qui monte jusque sous la mélodie
  [[45, [57, 60, 64], [72, 76]], [38, [57, 62, 65], [69, 74]], [43, [59, 62, 65], [71, 74]], [48, [55, 60, 64], [72]]].forEach(([bass, chord, melody], bar) => {
    const t = bar * 1.8;
    notes.push(N(bass, t, 0.55), ...melody.map((m) => N(m, t, 0.55)));
    for (const b of [0.6, 1.2]) notes.push(...chord.map((m) => N(m, t + b, 0.55)));
    notes.push(N(melody[0] + 3, t + 1.2, 0.3));
  });
  const song = buildSong('valse', [{ notes, program: 0 }], ['D']);
  assert.deepStrictEqual(song.notes.filter((n) => n.hand !== (n.midi <= 65 ? 'L' : 'R')).map((n) => [n.start, n.midi, n.hand]), []);
});

test('mains : un choix imposé n’est jamais douteux, passages regroupés', () => {
  const doubts = new Set();
  const notes = [60, 61, 62].map((midi, i) => ({ midi, start: i, end: i + 0.9, hand: 'L' }));
  splitHands(notes, SPLIT_WEIGHTS, doubts);
  assert.strictEqual(doubts.size, 0);
  const d = [0, 0.5, 1, 4, 20].map((start) => ({ midi: 60, start, end: start + 0.4, doubt: true }));
  assert.deepStrictEqual(doubtPassages([...d, { midi: 60, start: 10, end: 11 }]).map((p) => [p.start, p.end, p.notes.length]), [[0, 1, 3], [4, 4, 1], [20, 20, 1]]);
});

test('éditeur : passage confirmé ou inversé, respecté par la répartition automatique, annulable', () => {
  const ctx = new Proxy({}, { get: () => () => {}, set: () => true });
  const canvas = { getContext: () => ctx, addEventListener() {}, getBoundingClientRect: () => ({ width: 800, height: 400, left: 0, top: 0 }) };
  const win = globalThis.window;
  globalThis.window = { devicePixelRatio: 1 };
  try {
    const ed = new NoteEditor(canvas);
    ed.load({ notes: [{ midi: 48, start: 0, end: 1, hand: 'L' }, { midi: 60, start: 0, end: 1, hand: 'L', doubt: true, finger: 1 }, { midi: 72, start: 0, end: 1, hand: 'R' }, { midi: 62, start: 9, end: 10, hand: 'R', doubt: true, finger: 2 }] });
    assert.strictEqual(ed.passages.length, 2);
    ed.settlePassage(ed.passages[0], true);
    const n = ed.notes.find((x) => x.midi === 60);
    assert.deepStrictEqual([n.hand, n.doubt, n.finger], ['R', undefined, undefined]);
    ed.settlePassage(ed.passages[0]);
    assert.deepStrictEqual([ed.notes[3].hand, ed.notes[3].finger, ed.passages.length], ['R', 2, 0]);
    ed.autoHands();
    assert.strictEqual(ed.notes.find((x) => x.midi === 60).hand, 'R', 'choix gardé');
    ed.undo();
    ed.undo();
    assert.strictEqual(ed.passages.length, 1, 'annuler remet le doute');
  } finally {
    globalThis.window = win;
  }
});

test('compte partagé : le nouveau nom d’un morceau gagne les autres appareils', () => {
  const e = (title, titledAt) => ({ id: 'a', fileName: 'mon_morceau.mid', title, best: {}, ...(titledAt ? { titledAt } : {}) });
  const both = (x, y) => [mergeEntry(x, y).title, mergeEntry(y, x).title];
  assert.deepStrictEqual(both(e('Valse', 10), e('mon morceau')), ['Valse', 'Valse']);
  assert.deepStrictEqual(both(e('Valse', 10), e('Ballade', 20)), ['Ballade', 'Ballade'], 'le plus récent');
  assert.strictEqual(mergeEntry(e('Valse', 10), e('Ballade', 20)).titledAt, 20);
  assert.deepStrictEqual(both(e('mon morceau', 30), e('Valse', 10)), ['mon morceau', 'mon morceau'], 'nom d’origine remis exprès');
  assert.deepStrictEqual(both(e('Valse'), e('mon morceau')), ['Valse', 'Valse'], 'ancien renommage sans date');
  assert.strictEqual(mergeEntry({ ...e('mon morceau'), lastPlayed: 99 }, e('Valse', 10)).title, 'Valse', 'même si l’autre appareil a joué en dernier');
});

test('compte partagé : le choix des mains le plus récent gagne les autres appareils', () => {
  const e = (assign, assignAt, more = {}) => ({ id: 'a', title: 'T', best: {}, assign, ...(assignAt ? { assignAt } : {}), ...more });
  const both = (x, y) => [mergeEntry(x, y).assign, mergeEntry(y, x).assign];
  assert.deepStrictEqual(both(e(['D'], 10), e(['S'])), [['D'], ['D']]);
  assert.deepStrictEqual(both(e(['D'], 10), e(['S'], 20, { lastPlayed: 1 })), [['S'], ['S']]);
  const bass = [{ instrument: 'bass', volume: 0.5 }];
  assert.deepStrictEqual(mergeEntry(e(['D'], 5, { lastPlayed: 99, tracks: [{ instrument: 'piano', volume: 1 }] }), e(['A'], 9, { tracks: bass })).tracks, bass);
  // notes corrigées d'un seul côté : ses pistes restent les siennes
  const data = new Uint8Array([1]).buffer;
  const edited = e(['R', 'L'], 0, { edited: 50, data });
  assert.deepStrictEqual(both(edited, e(['S'], 80, { data })), [['R', 'L'], ['R', 'L']]);
  assert.strictEqual(mergeEntry(e(['S'], 80, { data }), edited).assignAt, undefined);
});

test('lumière des touches : pleine pour quelques touches, puis total constant', () => {
  assert.deepStrictEqual([0, 1, 3].map(crowdLight), [1, 1, 1]);
  assert.strictEqual(crowdLight(6), 0.5);
  assert.strictEqual(crowdLight(40), 0.25);
});

test('séparation à Do3', () => {
  const song = buildSong('t', [{ name: 'p', program: 0, notes: [
    { midi: 59, velocity: 80, start: 0, end: 1 }, { midi: 60, velocity: 80, start: 0, end: 1 },
  ] }], ['S']);
  assert.deepStrictEqual(song.notes.map((n) => n.hand), ['L', 'R']);
});

function makePlayer(mode, hands = { R: true, L: true }) {
  const played = [];
  const p = new Player({ onNoteOn: (n) => played.push(n.midi), onNoteOff() {}, onEnd() {} });
  const parts = demoParts();
  p.load(buildSong('Démo', parts, ['R', 'L']));
  p.mode = mode;
  p.hands = hands;
  p.rebuild();
  p.restart();
  p.play();
  return { p, played };
}

test('mode attente : le morceau attend la bonne note', () => {
  const { p } = makePlayer('wait');
  for (let i = 0; i < 100; i++) p.update(0.05); // 5 s
  assert.strictEqual(p.waiting, true);
  assert.strictEqual(p.time, 0, 'arrêté sur le premier accord');
  assert.strictEqual(p.userNoteOn(61), 'wrong');
  assert.strictEqual(p.userNoteOn(64), 'good'); // Mi4
  assert.strictEqual(p.waiting, true, 'il manque la basse');
  assert.strictEqual(p.userNoteOn(48), 'good'); // Do3
  p.update(0.05);
  assert.strictEqual(p.waiting, false);
  assert.ok(p.time > 0);
  assert.deepStrictEqual(p.stats, { correct: 2, wrong: 1, missed: 0 });
});

test('qualité du toucher : parfait si joué à temps, bien si très en retard', () => {
  const { p } = makePlayer('wait');
  while (!p.waiting) p.update(0.05);
  p.userNoteOn(64);
  assert.strictEqual(p.lastHit.quality, 'perfect');
  assert.strictEqual(p.lastHit.chordDone, false);
  for (let i = 0; i < 20; i++) p.update(0.05); // 1 s d'attente
  p.userNoteOn(48);
  assert.strictEqual(p.lastHit.quality, 'good');
  assert.strictEqual(p.lastHit.chordDone, true);
  p.userNoteOn(30);
  assert.strictEqual(p.lastHit, null);
});

test('mode attente main droite : la main gauche est jouée par l’appli', () => {
  const { p, played } = makePlayer('wait', { R: true, L: false });
  for (let i = 0; i < 60; i++) p.update(0.05);
  assert.ok(played.includes(48), 'la basse a été jouée automatiquement');
  assert.strictEqual(p.userNoteOn(64), 'good');
});

test('mode en rythme : notes ratées comptées', () => {
  const { p } = makePlayer('rhythm');
  for (let i = 0; i < 100; i++) p.update(0.05);
  assert.ok(p.stats.missed > 0);
  assert.strictEqual(p.waiting, false);
});

test('mode écoute : toutes les notes sont jouées jusqu’à la fin', () => {
  let ended = false;
  const played = [];
  const p = new Player({ onNoteOn: (n) => played.push(n), onNoteOff() {}, onEnd: () => (ended = true) });
  const song = buildSong('Démo', demoParts(), ['R', 'L']);
  p.load(song);
  p.setMode('listen');
  p.restart();
  p.play();
  for (let i = 0; i < 2000 && !ended; i++) p.update(0.05);
  assert.ok(ended);
  assert.strictEqual(played.length, song.notes.length);
});

test('retour en arrière : les notes redeviennent à jouer', () => {
  const { p } = makePlayer('wait');
  for (let i = 0; i < 60; i++) p.update(0.05);
  p.userNoteOn(64);
  p.userNoteOn(48);
  p.seek(p.startTime);
  assert.ok(p.song.notes.every((n) => !n.hit));
  assert.strictEqual(p.groupIdx, 0);
});

// Démo : mesures de 2,4 s (100 BPM). Mesure 2 = de 2,4 s à 4,8 s.
test('boucle : retour au début du passage avec notes réinitialisées', () => {
  const passes = [];
  const p = new Player({ onNoteOn() {}, onNoteOff() {}, onEnd() {}, onLoop: (x) => passes.push(x) });
  p.load(buildSong('Démo', demoParts(), ['R', 'L']));
  p.setMode('listen');
  p.setLoopA(2.4);
  assert.strictEqual(p.loopActive, false, 'B pas encore placé');
  assert.ok(p.setLoopB(4.8));
  assert.strictEqual(p.loopActive, true);
  p.jumpToLoopStart();
  assert.ok(Math.abs(p.time - 0.9) < 1e-9, 'pré-roulement de 1,5 s');
  p.play();
  for (let i = 0; i < 90; i++) p.update(0.05); // 4,5 s
  assert.strictEqual(passes.length, 1);
  assert.ok(p.time < 2.4 + 1, `revenu au début (${p.time})`);
  assert.strictEqual(p.loop.pass, 2);
});

test('boucle en mode attente : tour sans faute détecté', () => {
  const passes = [];
  const p = new Player({ onNoteOn() {}, onNoteOff() {}, onEnd() {}, onLoop: (x) => passes.push(x) });
  const song = buildSong('Démo', demoParts(), ['R', 'L']);
  p.load(song);
  p.setHands({ R: true, L: false });
  p.setLoopA(2.4);
  p.setLoopB(4.8);
  p.jumpToLoopStart();
  p.play();
  // Joue chaque note de la main droite au moment où le morceau l'attend
  for (let i = 0; i < 400 && !passes.length; i++) {
    p.update(0.05);
    if (p.waiting) for (const n of p.groups[p.groupIdx].notes) p.userNoteOn(n.midi);
  }
  assert.strictEqual(passes.length, 1);
  assert.strictEqual(passes[0].clean, true);
  assert.strictEqual(passes[0].correct, 4, '4 noires dans la mesure 2');
  assert.ok(song.notes.filter((n) => n.start >= 2.4 && n.start < 4.8).every((n) => !n.hit), 'notes remises à zéro');
});

test('boucle : changer de mode pendant l’élan n’attend pas de note avant A', () => {
  const p = new Player({ onNoteOn() {}, onNoteOff() {}, onEnd() {} });
  p.load(buildSong('Démo', demoParts(), ['R', 'L']));
  p.setMode('listen');
  p.setLoopA(2.4);
  p.setLoopB(4.8);
  p.jumpToLoopStart(); // temps = 0,9 s, des notes existent entre 0,9 et 2,4
  p.setMode('wait');
  assert.ok(p.groups[p.groupIdx].time >= 2.4 - 0.001);
  p.play();
  for (let i = 0; i < 40; i++) p.update(0.05);
  assert.ok(Math.abs(p.time - 2.4) < 1e-9, `attend au début de la boucle (${p.time})`);
});

test('boucle : B avant A refusé, effacement', () => {
  const p = new Player({ onNoteOn() {}, onNoteOff() {}, onEnd() {} });
  p.load(buildSong('Démo', demoParts(), ['R', 'L']));
  p.setLoopA(5);
  assert.strictEqual(p.setLoopB(3), false);
  p.clearLoop();
  assert.strictEqual(p.loop.a, null);
});

// --- Catalogue ---
test('catalogue : chaque mesure a la bonne durée, aux deux mains', () => {
  for (const p of _PIECES) {
    if (p.generate || p.file) continue;
    for (const hand of ['right', 'left']) {
      let dur = 1;
      p[hand].split('|').forEach((bar, i) => {
        let sum = 0;
        for (const tok of bar.trim().split(/\s+/)) {
          const d = tok.split(':')[1];
          if (d !== undefined) dur = parseFloat(d);
          sum += dur;
        }
        const expected = i === 0 && p.pickup ? p.pickup : p.meter;
        assert.ok(Math.abs(sum - expected) < 1e-9, `${p.id} ${hand} mesure ${i + 1} : ${sum} temps au lieu de ${expected}`);
      });
    }
    const b = catalogBeats(p.id);
    assert.strictEqual(b.right, b.left, `${p.id} : mains de longueurs différentes`);
  }
});

test('catalogue : tous les morceaux se construisent avec deux mains', () => {
  for (const { id, file } of CATALOG) {
    if (file) continue;
    const song = buildSong(id, catalogParts(id), ['R', 'L']);
    assert.ok(song.notes.some((n) => n.hand === 'R') && song.notes.some((n) => n.hand === 'L'), id);
    assert.ok(song.minMidi >= 21 && song.maxMidi <= 108, id);
  }
  assert.strictEqual(noteToMidi('C4'), 60);
  assert.strictEqual(noteToMidi('F#4'), 66);
  assert.strictEqual(noteToMidi('Bb3'), 58);
  assert.strictEqual(noteToMidi('A0'), 21);
});

test('catalogue avancé : fichiers Mutopia présents, lisibles, deux mains bien attribuées', () => {
  const files = CATALOG.filter((p) => p.file);
  assert.ok(files.length >= 7);
  for (const p of files) {
    const b = readFileSync(new URL(`../${p.file}`, import.meta.url));
    const { parts } = parseMidi(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
    const assign = guessAssignment(parts);
    const song = buildSong(p.title, parts, assign);
    assert.deepStrictEqual(assign, ['R', 'L'], `${p.id} : ${assign}`);
    assert.ok(Math.abs(song.duration - p.duration) < 3, `${p.id} : durée ${song.duration}`);
    assert.ok(p.license && p.url.includes(`id=`), p.id);
  }
});


// --- Partition ---
const loadSong = (file) => {
  const b = readFileSync(new URL(`../songs/${file}`, import.meta.url));
  const { parts, meta } = parseMidi(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  return buildScore(buildSong(file, parts, guessAssignment(parts)), meta);
};
const fmtStaff = (sc, clef, maxBar) => sc.staffs[clef].filter((it) => it.bar <= maxBar).map((it) => it.kind === 'rest'
  ? `R${it.value.type}`
  : it.heads.map((h) => (h.accidental !== null ? ['bb', 'b', 'n', '#', 'x'][h.accidental + 2] : '') + spelledName(h.spelling) + h.spelling.octave).join('+') + ':' + it.value.type + (it.value.dots ? '.' : '') + (it.value.triplet ? 't' : '')).join(' ');

test('orthographe des notes selon l’armure et le mouvement', () => {
  const name = (m, sf, d) => { const sp = spell(m, sf, d); return spelledName(sp) + sp.octave; };
  assert.strictEqual(name(60, 0), 'Do4');
  assert.strictEqual(name(66, 1), 'Fa♯4'); // sol majeur
  assert.strictEqual(name(70, -1), 'Si♭4'); // fa majeur
  assert.strictEqual(name(61, -1), 'Do♯4'); // sensible de ré mineur
  assert.strictEqual(name(63, 0, 1), 'Ré♯4'); // monte vers mi
  assert.strictEqual(name(63, 0, -1), 'Mi♭4'); // descend vers ré
  assert.strictEqual(name(60, 7), 'Si♯3'); // do♯ majeur
  assert.strictEqual(name(71, -7), 'Do♭5'); // do♭ majeur
  assert.deepStrictEqual(keySignatureSteps(2, 'treble'), [38, 35]); // fa♯ et do♯ en haut de la portée
  assert.deepStrictEqual(keySignatureSteps(-1, 'bass'), [20]); // si♭ sur la 2e ligne en clé de fa
});

test('valeurs rythmiques : décomposition et levée', () => {
  assert.deepStrictEqual(decompose(1.5).map((v) => [v.type, v.dots]), [['q', 1]]);
  assert.deepStrictEqual(decompose(1.25).map((v) => v.type), ['q', '16']);
  assert.ok(decompose(1 / 3)[0].triplet);
  // Une main seule commence, l'autre entre sur le premier temps
  assert.strictEqual(detectPickup([{ beat: 0, len: 0.25 }, { beat: 0.5, len: 1, bass: true }, { beat: 0.5, len: 1 }], 3), 0.5);
  // Basse tenue dès le début : pas de levée
  assert.strictEqual(detectPickup([{ beat: 0, len: 3, bass: true }, { beat: 1, len: 2 }], 3), 0);
  assert.strictEqual(estimateKey([66, 67, 69, 71, 72, 74, 62].map((midi) => ({ midi, start: 0, end: 1 }))), 1);
});

test('partition de la Marche turque : levée, ré♯, accords', () => {
  const sc = loadSong('KV331_3_RondoAllaTurca.mid');
  assert.strictEqual(sc.pickup, 1);
  assert.deepStrictEqual(sc.keys.map((k) => k.sf), [0, 3, 0, 3]);
  assert.strictEqual(fmtStaff(sc, 'treble', 2),
    'Si4:16 La4:16 #Sol♯4:16 La4:16 Do5:8 R8 Ré5:16 Do5:16 Si4:16 Do5:16 Mi5:8 R8 Fa5:16 Mi5:16 #Ré♯5:16 Mi5:16');
  assert.strictEqual(fmtStaff(sc, 'bass', 1), 'La3:8 Do4+Mi4:8 Do4+Mi4:8 Do4+Mi4:8'); // la levée de la main gauche est vide
  // Doubles croches ligaturées par temps
  const beams = new Set(sc.staffs.treble.filter((c) => c.bar === 2 && c.beam).map((c) => c.beam));
  assert.strictEqual(beams.size, 1);
});

test('partition du « Clair de lune » et de l’Invention n° 1', () => {
  const moon = loadSong('moonlight1.mid');
  assert.strictEqual(moon.pickup, 0);
  const bar4 = fmtStaff(moon, 'treble', 3).split(' ').slice(-12);
  assert.deepStrictEqual(bar4.slice(0, 3), ['Sol♯3:8t', '#Si♯3:8t', 'Fa♯4:8t']);
  assert.strictEqual(fmtStaff(moon, 'bass', 0), 'Do♯2+Do♯3:w');
  const inv = loadSong('bach-invention-01.mid');
  assert.strictEqual(fmtStaff(inv, 'treble', 0), 'R16 Do4:16 Ré4:16 Mi4:16 Fa4:16 Ré4:16 Mi4:16 Do4:16 Sol4:8 Do5:8 Si4:8 Do5:8');
  assert.strictEqual(fmtStaff(inv, 'bass', 0), 'Rh R16 Do3:16 Ré3:16 Mi3:16 Fa3:16 Ré3:16 Mi3:16 Do3:16');
  // Altération valable jusqu'à la fin de la mesure seulement
  const nocturne = loadSong('chopin_nocturne_op9_n2.mid');
  assert.strictEqual(nocturne.pickup, 0.5);
});

test('partition des morceaux du catalogue intégré', () => {
  for (const { id, file } of CATALOG) {
    if (file) continue;
    const song = buildSong(id, catalogParts(id), ['R', 'L']);
    const sc = buildScore(song, catalogMeta(id));
    assert.ok(sc.staffs.treble.length && sc.staffs.bass.length, id);
  }
  const menuet = buildScore(buildSong('m', catalogParts('menuet-sol'), ['R', 'L']), catalogMeta('menuet-sol'));
  assert.strictEqual(fmtStaff(menuet, 'treble', 0), 'Ré5:q Sol4:8 La4:8 Si4:8 Do5:8');
  assert.ok(fmtStaff(menuet, 'treble', 2).includes('Fa♯5:8'), 'fa♯ implicite dans l’armure');
  const elise = buildScore(buildSong('e', catalogParts('lettre-a-elise'), ['R', 'L']), catalogMeta('lettre-a-elise'));
  assert.strictEqual(fmtStaff(elise, 'treble', 0), 'Mi5:16 #Ré♯5:16');
});

// --- Lecture de notes ---
test('lecture de notes : étendues et réponses', () => {
  const p1 = notePool('treble', 1);
  assert.strictEqual(p1.length, 9); // Mi4 → Fa5
  assert.strictEqual(Math.min(...p1.map((n) => n.midi)), 64);
  assert.strictEqual(Math.max(...p1.map((n) => n.midi)), 77);
  assert.ok(notePool('bass', 2).some((n) => n.midi === 60)); // do central en clé de fa
  assert.ok(notePool('treble', 3).some((n) => n.alter === 1));
  assert.ok(!notePool('treble', 3).some((n) => n.alter === 1 && n.step % 7 === 2), 'pas de mi♯');

  let t = 0;
  const tr = new ReadingTrainer({ clef: 'treble', level: 1, length: 3, random: () => 0.5, now: () => t });
  const n = tr.current;
  t = 1;
  assert.deepStrictEqual(tr.answer({ midi: n.midi + 12 }), { correct: false, sameName: true, expected: n });
  const r = tr.answer({ letter: n.step % 7, alter: 0 });
  assert.ok(r.correct && !r.firstTry);
  assert.notStrictEqual(tr.current, n);
  tr.answer({ midi: tr.current.midi });
  tr.answer({ midi: tr.current.midi });
  assert.ok(tr.done);
  assert.strictEqual(tr.results.firstTry, 2);
  assert.strictEqual(tr.results.accuracy, 67);
  assert.deepStrictEqual(tr.results.toReview.map(readingName), [readingName(n)]);
  assert.strictEqual(tr.stats[`treble:${n.step}:0`].wrong, 1);
});


// --- Lecture à vue ---
test('lecture à vue : morceaux cohérents à tous les niveaux', () => {
  for (let level = 1; level <= 5; level++) {
    for (let seed = 1; seed <= 40; seed++) {
      const g = generateSight(level, seed * 7919);
      const rh = g.parts[0].notes;
      assert.ok(rh.length >= g.info.bars, `niveau ${level} : trop peu de notes`);
      assert.strictEqual(g.parts.length, level >= 3 ? 2 : 1);
      // Tessitures respectées
      for (const n of rh) assert.ok(n.midi >= g.info.rhRange[0] && n.midi <= g.info.rhRange[1], `MD hors tessiture (${level}/${seed}) : ${n.midi}`);
      if (g.parts[1]) for (const n of g.parts[1].notes) assert.ok(n.midi >= g.info.lhRange[0] - 1 && n.midi <= g.info.lhRange[1] + 7, `MG hors tessiture : ${n.midi}`);
      // Notes de la gamme (sauf broderies chromatiques au niveau 5)
      if (level < 5) for (const n of rh) assert.ok(g.info.inScale(n.midi), `note hors gamme au niveau ${level}`);
      // Fin sur la tonique, au début de la dernière mesure
      const spb = g.meta.tempo[0].spb;
      const lastNote = rh[rh.length - 1];
      assert.strictEqual(lastNote.midi % 12, g.info.tonic, `fin hors tonique (${level}/${seed})`);
      assert.ok(Math.abs(lastNote.start / spb - (g.info.bars - 1) * g.info.barLen) < 1e-6);
      // Partition : nombre de mesures attendu
      const song = buildSong(g.title, g.parts, g.parts.map((_, i) => (i ? 'L' : 'R')));
      const sc = buildScore(song, g.meta);
      assert.strictEqual(sc.bars.length, g.info.bars, `mesures (${level}/${seed})`);
      if (level < 4) assert.ok(sc.staffs.treble.filter((c) => c.kind === 'chord').every((c) => c.heads.every((h) => h.accidental === null)), 'pas d’altération accidentelle en majeur (niveaux 1 à 3)');
    }
  }
  // Reproductible avec la même graine
  const [g1, g2] = [generateSight(3, 42), generateSight(3, 42)];
  assert.deepStrictEqual([g1.parts, g1.meta, g1.title], [g2.parts, g2.meta, g2.title]);
  assert.strictEqual(keyInfo(1, true).name, 'Mi mineur');
  assert.strictEqual(keyInfo(-2, false).name, 'Si♭ majeur');
});

// --- Suivi de progression ---
test('progression : temps, série de jours, objectif, résultats', () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  let now = new Date(2026, 11, 19, 18, 0);
  const p = new Progress(storage, () => now);
  p.goal = 10;
  // 3 jours d'affilée, puis un trou
  now = new Date(2026, 11, 14); p.addTime(300);
  now = new Date(2026, 11, 16); p.addTime(120);
  now = new Date(2026, 11, 17); p.addTime(90);
  now = new Date(2026, 11, 18); p.addTime(30); // moins d'une minute : ne compte pas
  now = new Date(2026, 11, 19, 9);
  assert.strictEqual(p.streak(), 0);
  now = new Date(2026, 11, 18); p.addTime(40);
  now = new Date(2026, 11, 19, 9);
  assert.strictEqual(p.streak(), 3); // 16, 17, 18 (aujourd'hui pas encore commencé)
  assert.strictEqual(p.addTime(500), false);
  assert.strictEqual(p.addTime(200), true); // objectif de 10 min franchi
  assert.strictEqual(p.addTime(60), false); // une seule fois par jour
  assert.strictEqual(p.streak(), 4);
  assert.strictEqual(p.bestStreak(), 4);
  assert.strictEqual(p.lastDays(7).length, 7);
  assert.strictEqual(p.lastDays(7)[6].seconds, 760);
  assert.strictEqual(addDays(new Date(2026, 11, 31), 1).getFullYear(), 2027);

  p.record({ kind: 'song', id: 'a', title: 'Menuet', mode: 'wait', pct: 70 });
  p.record({ kind: 'song', id: 'a', title: 'Menuet', mode: 'wait', pct: 85 });
  p.record({ kind: 'reading', clef: 'treble', level: 2, pct: 90, avgTime: 1.4 });
  p.record({ kind: 'sight', level: 3, pct: 75 });
  assert.deepStrictEqual(p.songs().map((s) => [s.title, s.plays, s.best, s.series]), [['Menuet', 2, 85, [70, 85]]]);
  assert.strictEqual(p.byLevel('reading')[0].key, 'treble-2');
  assert.strictEqual(p.byLevel('sight')[0].best, 75);
  // Rechargement depuis le stockage
  const again = new Progress(storage, () => now);
  assert.strictEqual(again.goal, 10);
  assert.strictEqual(again.data.history.length, 4);
  assert.strictEqual(again.streak(), 4);
});


// --- Métronome et tempo progressif ---
test('métronome : pulsations, temps forts, anacrouse et décompte', () => {
  assert.strictEqual(pulseUnit(4, 4), 1);
  assert.strictEqual(pulseUnit(6, 8), 1.5);
  assert.strictEqual(pulseUnit(3, 8), 0.5);
  assert.strictEqual(pulseUnit(2, 2), 2);
  // 4/4 à 120 (0,5 s par noire), pas d'anacrouse
  const g = new PulseGrid(defaultMeta(0.5), 10);
  const p = g.between(-2.01, 2.0); // décompte d'une mesure puis 4 temps
  assert.deepStrictEqual(p.map((x) => x.sec), [-2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2]);
  assert.deepStrictEqual(p.map((x) => x.accent), [true, false, false, false, true, false, false, false, true]);
  assert.strictEqual(g.between(0, 0.5).length, 1, 'intervalle ]from, to]');
  assert.strictEqual(g.barSeconds(), 2);
  // 3/4 avec anacrouse d'un temps : le premier temps fort est au temps 1
  const m = { tempo: [{ beat: 0, sec: 0, spb: 0.5 }], time: [{ beat: 0, num: 3, den: 4 }], key: [] };
  const a = new PulseGrid(m, 6, 1).between(-1.01, 1.0);
  assert.deepStrictEqual(a.map((x) => [x.sec, x.accent]), [[-1, true], [-0.5, false], [0, false], [0.5, true], [1, false]]);
  // 6/8 : deux pulsations par mesure
  const c = { tempo: [{ beat: 0, sec: 0, spb: 0.4 }], time: [{ beat: 0, num: 6, den: 8 }], key: [] };
  assert.deepStrictEqual(new PulseGrid(c, 5).between(-0.01, 2.4).map((x) => [Math.round(x.sec * 100) / 100, x.accent]), [[0, true], [0.6, false], [1.2, true], [1.8, false], [2.4, true]]);
  // Les pulsations suivent les changements de tempo
  const t = { tempo: [{ beat: 0, sec: 0, spb: 0.5 }, { beat: 4, sec: 2, spb: 0.25 }], time: [{ beat: 0, num: 4, den: 4 }], key: [] };
  assert.deepStrictEqual(new PulseGrid(t, 5).between(1.9, 3).map((x) => x.sec), [2, 2.25, 2.5, 2.75, 3]);
});

test('tempo progressif : accélère, ralentit, s’arrête au but', () => {
  const r = new TempoRamp();
  assert.strictEqual(r.begin({ start: 60, step: 10, target: 80 }), 60);
  assert.deepStrictEqual(r.pass(true), { pct: 70, change: 'up' });
  assert.deepStrictEqual(r.pass(false), { pct: 70, change: null });
  r.pass(false);
  assert.deepStrictEqual(r.pass(false), { pct: 60, change: 'down' });
  assert.deepStrictEqual(r.pass(false), { pct: 60, change: null }); // pas en dessous du départ
  r.pass(true);
  assert.deepStrictEqual(r.pass(true), { pct: 80, change: 'up' });
  assert.deepStrictEqual(r.pass(true), { pct: 80, change: 'done' });
  assert.strictEqual(r.on, false);
  assert.deepStrictEqual(r.pass(true), { pct: 80, change: null });
});

// --- Sauvegarde ---
test('sauvegarde : export, relecture et fusion sans perte', () => {
  const mk = (init) => {
    const m = new Map(Object.entries(init));
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), m };
  };
  const midi = new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 255, 128]).buffer;
  const tablet = mk({
    'notes-filantes-progress': JSON.stringify({ goal: 20, days: { '2026-12-18': { seconds: 600, notes: 50 } }, history: [{ t: 1, kind: 'song', id: 'a', pct: 80 }] }),
    'notes-filantes-reading': JSON.stringify({ best: { 'treble-1': 90 }, stats: { x: 1 } }),
    'notes-filantes-prefs': JSON.stringify({ view: 'both' }),
  });
  const entries = [
    { id: 'demo', builtin: true, title: 'Démo', data: null },
    { id: 'a', title: 'Menuet', data: midi, best: { wait: 80 }, lastPlayed: 100, settings: { tempo: 70 } },
  ];
  const text = JSON.stringify(makeBackup(entries, tablet));
  const b = readBackup(text);
  assert.strictEqual(b.library.length, 1, 'la démo intégrée n’est pas sauvegardée');
  assert.deepStrictEqual([...new Uint8Array(b.library[0].data)], [...new Uint8Array(midi)]);

  // Le téléphone a déjà un peu de progression le même jour et d'autres réglages
  const phone = mk({
    'notes-filantes-progress': JSON.stringify({ goal: 10, days: { '2026-12-18': { seconds: 300, notes: 80 }, '2026-12-17': { seconds: 120, notes: 5 } }, history: [{ t: 2, kind: 'reading', level: 1, pct: 70 }] }),
    'notes-filantes-reading': JSON.stringify({ best: { 'treble-1': 95, 'bass-1': 60 } }),
    'notes-filantes-prefs': JSON.stringify({ view: 'notes' }),
  });
  const changed = mergeLocal(phone, b.local);
  assert.deepStrictEqual(changed.sort(), ['notes-filantes-progress', 'notes-filantes-reading']);
  const pr = JSON.parse(phone.getItem('notes-filantes-progress'));
  assert.strictEqual(pr.goal, 10, 'objectif de l’appareil conservé');
  assert.deepStrictEqual(pr.days['2026-12-18'], { seconds: 600, notes: 80 });
  assert.strictEqual(pr.days['2026-12-17'].seconds, 120);
  assert.deepStrictEqual(pr.history.map((h) => h.t), [1, 2]);
  assert.deepStrictEqual(JSON.parse(phone.getItem('notes-filantes-reading')).best, { 'treble-1': 95, 'bass-1': 60 });
  assert.strictEqual(JSON.parse(phone.getItem('notes-filantes-prefs')).view, 'notes');
  // Importer deux fois ne change plus rien
  assert.deepStrictEqual(mergeLocal(phone, b.local), []);
  // Morceau présent des deux côtés
  const m = mergeEntry({ id: 'a', best: { wait: 90, rhythm: 40 }, lastPlayed: 50, settings: { tempo: 60 }, data: midi }, b.library[0]);
  assert.deepStrictEqual(m.best, { wait: 90, rhythm: 40 });
  assert.deepStrictEqual(m.settings, { tempo: 70 });
  assert.throws(() => readBackup('{"hello":1}'), /pas une sauvegarde/);
});


// --- MusicXML ---
const SAMPLE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0">
  <work><work-title>Petit essai &amp; test</work-title></work>
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1">
    <measure number="0" implicit="yes">
      <attributes><divisions>2</divisions><key><fifths>-1</fifths><mode>minor</mode></key>
        <time><beats>3</beats><beat-type>4</beat-type></time><staves>2</staves>
        <clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>
      <direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>120</per-minute></metronome></direction-type></direction>
      <direction><direction-type><dynamics><p/></dynamics></direction-type><staff>1</staff></direction>
      <note><pitch><step>A</step><octave>4</octave></pitch><duration>2</duration><voice>1</voice><type>quarter</type><staff>1</staff>
        <notations><technical><fingering>3</fingering></technical></notations></note>
    </measure>
    <measure number="1">
      <direction><direction-type><dynamics><f/></dynamics></direction-type><staff>1</staff></direction>
      <note><pitch><step>B</step><alter>-1</alter><octave>4</octave></pitch><duration>4</duration><voice>1</voice><staff>1</staff><tie type="start"/></note>
      <note><pitch><step>B</step><alter>-1</alter><octave>4</octave></pitch><duration>2</duration><voice>1</voice><staff>1</staff><tie type="stop"/></note>
      <backup><duration>6</duration></backup>
      <note><pitch><step>D</step><octave>3</octave></pitch><duration>6</duration><voice>5</voice><staff>2</staff></note>
      <note><chord/><pitch><step>F</step><octave>3</octave></pitch><duration>6</duration><voice>5</voice><staff>2</staff></note>
    </measure>
    <measure number="2">
      <note><grace/><pitch><step>E</step><octave>5</octave></pitch><voice>1</voice><staff>1</staff></note>
      <note><pitch><step>C</step><alter>1</alter><octave>5</octave></pitch><duration>2</duration><voice>1</voice><staff>1</staff></note>
      <note><rest/><duration>4</duration><voice>1</voice><staff>1</staff></note>
      <backup><duration>6</duration></backup>
      <note><rest measure="yes"/><duration>6</duration><voice>5</voice><staff>2</staff></note>
    </measure>
  </part>
</score-partwise>`;

test('MusicXML : notes, portées, liaisons, anacrouse, nuances, doigtés', () => {
  assert.strictEqual(parseXml('<a x="1 &gt; 0"><b>t&amp;t</b><c/></a>').children[0].attrs.x, '1 > 0');
  const { parts, meta, title } = parseMusicXml(SAMPLE_XML);
  assert.strictEqual(title, 'Petit essai & test');
  assert.deepStrictEqual(parts.map((p) => [p.hint, p.notes.length]), [['R', 3], ['L', 2]]);
  assert.deepStrictEqual(meta.key, [{ beat: 0, sf: -1, minor: true }]);
  assert.deepStrictEqual(meta.time, [{ beat: 0, num: 3, den: 4 }]);
  assert.strictEqual(meta.pickup, 1);
  assert.strictEqual(meta.tempo[0].spb, 0.5);
  assert.deepStrictEqual(meta.dynamics.map((d) => [d.beat, d.mark]), [[0, 'p'], [1, 'f']]);
  const [a, bb, cs] = parts[0].notes;
  assert.deepStrictEqual([a.midi, a.start, a.finger, a.velocity, a.clefStaff], [69, 0, 3, 48, 'treble']);
  // Si♭ lié : une seule note de 3 temps (mesure 1, au temps 1 après l'anacrouse)
  assert.strictEqual(bb.midi, 70);
  assert.deepStrictEqual(bb.spell, { letter: 6, alter: -1, octave: 4 });
  assert.strictEqual(bb.start, 0.5);
  assert.ok(Math.abs(bb.end - 2.0) < 0.05);
  assert.strictEqual(bb.velocity, 92);
  // Do♯ (sensible de ré mineur) en mesure 2, la petite note ignorée
  assert.deepStrictEqual([cs.midi, cs.start, cs.spell.alter], [73, 2, 1]);
  assert.deepStrictEqual(parts[1].notes.map((n) => [n.midi, n.start, n.clefStaff]), [[50, 0.5, 'bass'], [53, 0.5, 'bass']]);
  // La partition reprend l'orthographe et les portées du fichier
  const song = buildSong('x', parts, parts.map((p) => p.hint));
  const sc = buildScore(song, meta);
  const heads = sc.staffs.treble.filter((c) => c.kind === 'chord').flatMap((c) => c.heads.map((h) => h.accidental));
  assert.deepStrictEqual(heads, [null, null, 1]);
  // Orthographe imposée par le fichier : un La♯ reste un La♯ (et non un Si♭)
  const sharp = buildSong('x', parts, ['R', 'L']);
  sharp.notes.find((n) => n.midi === 70).spell = { letter: 5, alter: 1, octave: 4 };
  const h = buildScore(sharp, meta).staffs.treble.filter((c) => c.kind === 'chord')[1].heads[0];
  assert.deepStrictEqual([h.spelling.letter, h.accidental], [5, 1]);
  assert.throws(() => parseMusicXml('<score-timewise/>'), /timewise/);
});

test('MusicXML : archive .mxl', async () => {
  const enc = (t) => Buffer.from(t, 'utf8');
  const files = [
    ['META-INF/container.xml', enc('<container><rootfiles><rootfile full-path="score.xml"/></rootfiles></container>'), 0],
    ['score.xml', enc(SAMPLE_XML), 8],
  ];
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, raw, method] of files) {
    const data = method === 8 ? zlib.deflateRawSync(raw) : raw;
    const nm = enc(name);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(method, 8); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(nm.length, 26);
    locals.push(h, nm, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(method, 10); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(offset, 42);
    central.push(c, nm);
    offset += 30 + nm.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  const zip = Buffer.concat([...locals, cd, end]);
  const buf = zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.length);
  assert.ok(isZip(buf));
  const xml = await unzipMxl(buf, async (b) => new Uint8Array(zlib.inflateRawSync(Buffer.from(b))));
  assert.strictEqual(parseMusicXml(xml).title, 'Petit essai & test');
});

// --- Nuances ---
test('nuances : niveaux, jugement, morceaux nuancés, exercice', () => {
  assert.deepStrictEqual([20, 45, 60, 75, 90, 120].map(velocityLevel), [0, 1, 2, 3, 4, 5]);
  assert.strictEqual(judgeDynamic(92, 80).ok, true);
  assert.strictEqual(judgeDynamic(92, 50).verdict, 'trop doux');
  assert.strictEqual(judgeDynamic(48, 110).verdict, 'trop fort');
  const flat = Array.from({ length: 20 }, (_, i) => ({ hand: 'R', velocity: 90 + (i % 2) }));
  assert.strictEqual(songHasDynamics(flat, {}), false);
  assert.strictEqual(songHasDynamics(flat.map((n, i) => ({ ...n, velocity: i < 10 ? 45 : 95 })), {}), true);
  assert.strictEqual(songHasDynamics(flat, { dynamics: [{ beat: 0, mark: 'p' }] }), true);
  let r = 0.1;
  const t = new DynamicsTrainer({ level: 1, length: 3, random: () => (r = (r + 0.37) % 1) });
  const target = t.q.levels;
  const wrongVel = target.includes(5) ? 30 : 120;
  assert.strictEqual(t.noteOn(60, wrongVel).state, 'wrong');
  const res = t.noteOn(60, [33, 48, 62, 77, 92, 110][target[0]]);
  assert.deepStrictEqual([res.state, res.correct], ['good', false]);
});

// --- Accords, gammes ---
test('théorie : orthographe des accords et des gammes, exercice au piano', () => {
  assert.deepStrictEqual(chordInfo(1, -1, 'maj').tones.map((t) => t.label), ['Ré♭', 'Fa', 'La♭']);
  assert.deepStrictEqual(chordInfo(4, 1, 'min').tones.map((t) => t.label), ['Sol♯', 'Si', 'Ré♯']);
  assert.deepStrictEqual(chordInfo(6, 0, 'dim').tones.map((t) => t.label), ['Si', 'Ré', 'Fa']);
  assert.deepStrictEqual(chordInfo(4, 0, 'dom7').tones.map((t) => t.label), ['Sol', 'Si', 'Ré', 'Fa']);
  assert.strictEqual(chordInfo(5, 0, 'min7').symbol, 'Am7');
  assert.deepStrictEqual(scaleInfo(2, -1, false).tones.map((t) => t.label).join(' '), 'Mi♭ Fa Sol La♭ Si♭ Do Ré Mi♭');
  assert.deepStrictEqual(scaleInfo(5, 0, true).tones.map((t) => t.label).join(' '), 'La Si Do Ré Mi Fa Sol♯ La');

  // Accord : n'importe quel renversement, une fausse note compte comme erreur
  const t = new TheoryTrainer({ mode: 'chords', level: 1, length: 2, random: () => 0 }); // Do majeur
  assert.strictEqual(t.q.name, 'Do majeur');
  assert.strictEqual(t.noteOn(64).state, 'progress');
  assert.strictEqual(t.noteOn(67).state, 'progress');
  assert.deepStrictEqual([t.noteOn(72).state, t.index], ['good', 1]);
  assert.strictEqual(t.firstTry, 1);
  for (const m of [64, 67, 72]) t.noteOff(m);
  // Gamme : départ sur la tonique, une erreur puis la suite
  const g = new TheoryTrainer({ mode: 'scales', level: 1, length: 1, random: () => 0 }); // Do majeur
  assert.strictEqual(g.noteOn(62).state, 'wrong');
  for (const m of [48, 50, 52, 53, 55, 57]) assert.strictEqual(g.noteOn(m).state, 'progress');
  assert.strictEqual(g.noteOn(58).state, 'wrong');
  assert.strictEqual(g.noteOn(59).state, 'progress');
  const end = g.noteOn(60);
  assert.deepStrictEqual([end.state, end.correct, g.done], ['good', false, true]);
});

// --- Oreille ---
test('oreille : intervalles, accords, mélodies', () => {
  let x = 0.3;
  const random = () => (x = (x * 9301 + 0.49297) % 1);
  const iv = new EarTrainer({ mode: 'intervals', level: 3, length: 30, random });
  for (let i = 0; i < 30; i++) {
    const q = iv.q;
    assert.strictEqual(Math.abs(q.notes[1] - q.notes[0]), q.answer);
    assert.ok(q.choices.some((c) => c.id === q.answer));
    const r = iv.choose(i % 3 ? q.answer : (q.answer % 12) + 1);
    assert.strictEqual(r.correct, i % 3 !== 0);
    if (!iv.done) iv.next();
  }
  assert.strictEqual(iv.results().accuracy, 67);
  assert.strictEqual(INTERVALS.length, 12);

  const ch = new EarTrainer({ mode: 'chords', level: 3, length: 5, random });
  assert.ok(['maj', 'min', 'dim', 'aug', 'dom7', 'maj7', 'min7'].includes(ch.q.answer));

  for (let level = 1; level <= 3; level++) {
    const m = new EarTrainer({ mode: 'melody', level, length: 1, random });
    const notes = m.q.notes;
    assert.strictEqual(notes.length, level + 2);
    assert.strictEqual(m.noteOn(notes[0] + 1).state, 'wrong');
    for (let i = 0; i < notes.length - 1; i++) assert.strictEqual(m.noteOn(notes[i]).state, 'progress');
    const r = m.noteOn(notes[notes.length - 1]);
    assert.deepStrictEqual([r.state, r.correct, m.q.steps.includes('?')], ['good', false, false]);
  }
});

// --- Parcours ---
test('parcours : leçons valides et déblocage dans l’ordre', () => {
  const ids = new Set();
  const pieces = new Set(CATALOG.map((p) => p.id));
  for (const l of ALL_LESSONS) {
    assert.ok(!ids.has(l.id), `leçon en double : ${l.id}`);
    ids.add(l.id);
    if (l.type === 'song') assert.ok(pieces.has(l.piece), `morceau inconnu : ${l.piece}`);
    assert.ok(l.pass > 0 && l.pass <= 100);
  }
  assert.ok(COURSE.length >= 5 && ALL_LESSONS.length >= 30);
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const c = new CourseState(storage);
  const [l1, l2, l3] = ALL_LESSONS;
  assert.strictEqual(c.unlocked(l1), true);
  assert.strictEqual(c.unlocked(l2), false);
  assert.deepStrictEqual(c.record(l1, 70), { passed: false, firstPass: false, best: 70 });
  assert.deepStrictEqual(c.record(l1, 90), { passed: true, firstPass: true, best: 90 });
  assert.deepStrictEqual(c.record(l1, 95).firstPass, false);
  assert.strictEqual(c.unlocked(l2), true);
  assert.strictEqual(c.unlocked(l3), false);
  assert.strictEqual(c.current().id, l2.id);
  assert.strictEqual(new CourseState(storage).passed(l1), true);
  assert.deepStrictEqual(c.count(), { done: 1, total: ALL_LESSONS.length });
});


test('transcription audio : notes détectées → notes de l’appli', () => {
  const ev = (pitchMidi, startTimeSeconds, durationSeconds, amplitude) => ({ pitchMidi, startTimeSeconds, durationSeconds, amplitude });
  const notes = notesFromEvents([ev(64, 0.5, 0.4, 0.6), ev(60, 0.5, 0.4, 0.9), ev(72, 1, 0.02, 0.8), ev(40, 1, 0.5, 0.05), ev(110, 1, 1, 1)]);
  assert.deepStrictEqual(notes.map((n) => [n.midi, n.start, n.end, n.velocity]), [[60, 0.5, 0.9, 115], [64, 0.5, 0.9, 85]]);
  // Harmonique fantôme (octave plus faible pendant un do tenu) écartée ; une vraie octave jouée fort est gardée
  const oct = notesFromEvents([ev(48, 0, 1, 0.9), ev(60, 0.3, 0.2, 0.4), ev(50, 2, 1, 0.8), ev(62, 2, 1, 0.75)]);
  assert.deepStrictEqual(oct.map((n) => n.midi), [48, 50, 62]);
  assert.strictEqual(isAudioFile({ name: 'river.MP3', type: '' }), true);
  assert.strictEqual(isAudioFile({ name: 'x.bin', type: 'audio/wav' }), true);
  assert.strictEqual(isAudioFile({ name: 'x.mid', type: 'audio/midi' }), false);
});


// --- Tempo et mesures d'un jeu non quantifié ---
// Valse en ré mineur jouée « humainement » : 96 à la noire avec un léger rubato, levée d'un temps,
// basse forte sur le premier temps, accords plus légers sur les temps 2 et 3.
function humanWaltz({ bars = 16, bpm = 96, pickup = true, seed = 7 } = {}) {
  let x = seed;
  const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648) - 0.5;
  const notes = [];
  let t = 0.8;
  const spb = 60 / bpm;
  const beatTimes = [];
  const nBeats = bars * 3 + (pickup ? 1 : 0);
  for (let i = 0; i < nBeats; i++) {
    beatTimes.push(t);
    t += spb * (1 + 0.04 * Math.sin(i / 5)) + rnd() * 0.02;
  }
  const off = pickup ? 1 : 0;
  beatTimes.forEach((bt, i) => {
    const inBar = (i - off + 3) % 3;
    const j = () => rnd() * 0.025;
    if (i < off) {
      notes.push({ midi: 69, start: bt + j(), end: bt + spb * 0.9, velocity: 70 });
      return;
    }
    if (inBar === 0) {
      notes.push({ midi: 38, start: bt + j(), end: bt + spb * 2.8, velocity: 100 });
      notes.push({ midi: 74, start: bt + j(), end: bt + spb * 1.9, velocity: 85 });
    } else {
      for (const m of [53, 57]) notes.push({ midi: m, start: bt + j(), end: bt + spb * 0.8, velocity: 55 });
      if (inBar === 2) notes.push({ midi: 73, start: bt + j(), end: bt + spb * 0.9, velocity: 70 });
    }
  });
  return { notes: notes.sort((a, b) => a.start - b.start), beatTimes };
}

test('tempo : temps, mesure à 3 temps, levée et tonalité d’une valse jouée librement', () => {
  const { notes, beatTimes } = humanWaltz();
  const r = analyseTiming(notes);
  assert.ok(r, 'analyse');
  const bpm = bpmOf(r.beats);
  assert.ok(Math.abs(bpm - 96) <= 6, `tempo ${bpm}`);
  // Chaque vrai temps a un temps détecté à moins de 60 ms
  const near = beatTimes.filter((b) => r.beats.some((x) => Math.abs(x - b) < 0.06)).length;
  assert.ok(near >= beatTimes.length * 0.9, `temps retrouvés ${near}/${beatTimes.length}`);
  assert.strictEqual(r.num, 3);
  // Le premier temps fort est le 2e temps détecté (après la levée)
  const firstDown = r.beats[r.phase];
  assert.ok(Math.abs(firstDown - beatTimes[1]) < 0.06, `premier temps fort ${firstDown} vs ${beatTimes[1]}`);
  assert.deepStrictEqual([r.key.sf, r.key.minor], [-1, true]); // ré mineur : un bémol
});

test('tempo : informations de partition, écriture MIDI et relecture', () => {
  const { notes } = humanWaltz({ bars: 8 });
  const r = analyseTiming(notes);
  const first = Math.min(...notes.map((n) => n.start));
  const built = buildTimingMeta(r.beats, r, Math.max(...notes.map((n) => n.end)), first);
  assert.strictEqual(built.meta.tempo[0].sec, 0);
  assert.ok(Math.min(...notes.map((n) => n.start + built.shift)) >= -1e-9);
  // La levée tombe sur le 3e temps de la 1re mesure (mesure complétée par deux temps vides)
  const pickupBeat = built.beats.findIndex((b) => Math.abs(b - (r.beats[0] + built.shift)) < 1e-6);
  assert.strictEqual(pickupBeat, 2);
  const shifted = notes.map((n) => ({ ...n, start: n.start + built.shift, end: n.end + built.shift }));
  const bytes = writeMidi([{ name: 'Piano', notes: shifted }], { title: 'Valse', meta: built.meta });
  const back = parseMidi(bytes.buffer);
  assert.strictEqual(back.meta.time[0].num, 3);
  assert.deepStrictEqual([back.meta.key[0].sf, back.meta.key[0].minor], [-1, true]);
  // Les notes gardent leur place (à 2 ms près) malgré le tempo variable
  const a = shifted.map((n) => n.start).sort((x, y) => x - y);
  const b = back.parts[0].notes.map((n) => n.start).sort((x, y) => x - y);
  assert.ok(a.every((v, i) => Math.abs(v - b[i]) < 0.003));
  // Et l'éditeur retrouve les temps à partir du fichier
  const beats = beatsFromMeta(back.meta, Math.max(...b));
  assert.ok(Math.abs(beats[2] - (r.beats[0] + built.shift)) < 0.003);
  // Partition : 3/4, ré mineur, levée en mesure 1
  const song = buildSong('Valse', back.parts, ['S']);
  const score = buildScore(song, back.meta);
  assert.ok(score.bars.length >= 8);
});

test('tempo : doubler, diviser, tonalité majeure', () => {
  assert.deepStrictEqual(doubleBeats([0, 1, 2]), [0, 0.5, 1, 1.5, 2]);
  assert.deepStrictEqual(halveBeats([0, 1, 2, 3, 4], 1), [1, 3]);
  const g = [67, 71, 74, 79, 66, 72, 67, 59, 62, 55].map((m, i) => ({ midi: m, start: i * 0.5, end: i * 0.5 + 0.45, velocity: 80 }));
  assert.deepStrictEqual([detectKey(g).sf, detectKey(g).minor], [1, false]); // sol majeur
});

// --- Comparaison de votre jeu ---
test('révision : à temps, en avance, en retard, oubliée, fausse, mesures à revoir', () => {
  const model = [0, 0.5, 1, 1.5, 2, 2.5].map((t, i) => ({ midi: 60 + i, start: t, end: t + 0.4 }));
  const played = [
    { midi: 60, t: 0.02 }, // à temps
    { midi: 61, t: 0.38 }, // en avance (-120 ms)
    { midi: 62, t: 1.15 }, // en retard (+150 ms)
    // 63 oubliée
    { midi: 64, t: 2.0 },
    { midi: 70, t: 2.2 }, // fausse
    { midi: 65, t: 2.52 },
  ];
  const r = compareTake(model, played, { timing: true, barOf: (sec) => Math.floor(sec / 2) + 1 });
  assert.deepStrictEqual(r.items.map((x) => x.status), ['ok', 'early', 'late', 'missed', 'ok', 'ok']);
  assert.deepStrictEqual(r.summary, { ...r.summary, ok: 3, early: 1, late: 1, missed: 1, wrong: 1 });
  assert.deepStrictEqual(r.bars.map((b) => [b.bar, b.errors]), [[1, 3], [2, 1]]);
  // Sans le rythme (mode Apprendre) : les notes jouées sont toutes justes
  const w = compareTake(model, played, { timing: false });
  assert.strictEqual(w.summary.ok, 5);
  const rv = reviewNotes(r);
  assert.deepStrictEqual(rv.notes.map((n) => n.hand), ['P', 'E', 'E', 'P', 'X', 'P']);
  assert.strictEqual(rv.ghosts.length, 6);
  // Une même note jouée deux fois ne compte qu'une fois
  const twice = compareTake([{ midi: 60, start: 0, end: 0.4 }], [{ midi: 60, t: 0 }, { midi: 60, t: 0.1 }]);
  assert.deepStrictEqual([twice.summary.ok, twice.summary.wrong], [1, 1]);
});

test('révision : conseils sur le rythme', () => {
  const late = { ok: 2, early: 0, late: 8, missed: 0, wrong: 0, medianDt: 0.11, spread: 0.03 };
  assert.ok(timingAdvice(late).includes('en retard (110 ms'));
  assert.ok(timingAdvice({ ...late, medianDt: -0.09 }).includes('en avance'));
  assert.ok(timingAdvice({ ok: 10, early: 1, late: 0, medianDt: 0, spread: 0.02 }).startsWith('Rythme régulier'));
});

// --- Accords ---
test('accords : reconnaissance, renversements, intervalles', () => {
  const r = (m) => recognizeChord(m);
  assert.strictEqual(r([60, 64, 67]).symbol, 'Do');
  assert.strictEqual(r([64, 67, 72]).symbol, 'Do/Mi');
  assert.ok(r([64, 67, 72]).name.includes('1er renversement'));
  assert.strictEqual(r([45, 57, 60, 64]).symbol, 'Lam');
  assert.strictEqual(r([55, 59, 62, 65]).symbol, 'Sol7');
  assert.strictEqual(r([57, 60, 64, 67]).symbol, 'Lam7');
  assert.deepStrictEqual(r([64, 68, 71]).notes, ['Mi', 'Sol♯', 'Si']);
  assert.strictEqual(r([62, 66, 69]).symbol, 'Ré');
  assert.strictEqual(r([60, 63, 66]).symbol, 'Do°');
  assert.strictEqual(r([60, 67]).symbol, 'Do5');
  assert.strictEqual(r([60, 64]).name, 'Intervalle : tierce majeure');
  assert.strictEqual(r([60]).kind, 'note');
  assert.strictEqual(r([60, 61, 62]).kind, 'cluster');
  assert.strictEqual(r([]), null);
});

test('accompagnement : grilles complètes, voicings et morceau jouable', () => {
  for (const p of ACCOMP_PIECES) {
    const mel = p.melody.reduce((s, x) => s + x[1], 0);
    const ch = p.chords.reduce((s, x) => s + x[1], 0);
    assert.strictEqual(mel, ch, p.id);
    assert.strictEqual(mel % p.num, 0, p.id);
    for (const [sym] of p.chords) parseSymbol(sym);
  }
  const g7 = parseSymbol('G7');
  assert.deepStrictEqual(voiceChord(g7, 1), [55]);
  assert.deepStrictEqual(voiceChord(parseSymbol('A'), 1), [45]);
  assert.deepStrictEqual(voiceChord(g7, 2), [55, 59, 62]);
  // Niveau 3 : Do puis Fa enchaînés au plus près (Do-Mi-Sol → Do-Fa-La)
  const c3 = voiceChord(parseSymbol('C'), 3);
  const f3 = voiceChord(parseSymbol('F'), 3, c3);
  const move = f3.reduce((s, m, i) => s + Math.abs(m - c3[i]), 0);
  assert.ok(move <= 4, `mouvement ${move}`);
  const a = buildAccompaniment(ACCOMP_PIECES[0], 2);
  assert.strictEqual(a.chords[0].symbol, 'Do');
  assert.ok(a.chords.some((c) => c.symbol === 'Rém'));
  // Rôle « accords » : n'importe quelle octave d'une note de l'accord est acceptée
  const song = buildSong('Acc', a.parts, ['A', 'L']);
  const p = new Player({ onNoteOn() {}, onNoteOff() {} });
  p.load(song);
  p.setMode('wait');
  p.play();
  p.update(5);
  assert.ok(p.waiting);
  assert.strictEqual(p.userNoteOn(72), 'good'); // Do4 au lieu de Do2
  assert.strictEqual(p.userNoteOn(76), 'good');
  assert.strictEqual(p.userNoteOn(79), 'good');
  assert.strictEqual(p.waiting, false);
  assert.strictEqual(p.userNoteOn(61), 'wrong');
});


test('improvisation : gammes, grilles et accompagnement de chaque style', () => {
  // La blues : La Do Ré Mi♭ Mi Sol, tonique La, note bleue Mi♭
  const m = scaleMarks(9, 'blues', 57, 69);
  assert.deepStrictEqual([...m.keys()], [57, 60, 62, 63, 64, 67, 69]);
  assert.strictEqual(m.get(57), 'root');
  assert.strictEqual(m.get(63), 'blue');
  assert.strictEqual(m.get(60), 'scale');
  assert.strictEqual(chordName(9, 5, 'dom7'), 'Ré7');
  assert.strictEqual(chordName(9, 0, 'min', true), 'Lam');
  assert.strictEqual(chordName(2, 0, 'min7', true), 'Rém7');
  for (const [id, st] of Object.entries(STYLES)) {
    for (const sc of st.scales) assert.ok(SCALES[sc], `${id} ${sc}`);
    const symbols = [];
    for (let bar = 0; bar < st.grid.length; bar++) {
      const { events, symbol, pcs } = barEvents(id, st.key, bar);
      symbols.push(symbol);
      assert.ok(events.every((e) => e.t >= 0 && e.t < 4), id);
      assert.ok(events.some((e) => e.kind === 'bass'), `${id} basse`);
      assert.ok(events.some((e) => e.kind === 'kick' || e.kind === 'ride'), `${id} batterie`);
      assert.ok(events.some((e) => e.kind === 'chord'), `${id} accords`);
      // Basse dans le grave, accords autour du Do central
      for (const e of events) {
        if (e.kind === 'bass') assert.ok(e.midi >= 24 && e.midi <= 60, `${id} basse ${e.midi}`);
        if (e.kind === 'chord') for (const n of e.notes) assert.ok(n >= 55 && n <= 80, `${id} accord ${n}`);
      }
      // Les notes de l'accord appartiennent à l'accord annoncé
      const chordNotes = events.filter((e) => e.kind === 'chord').flatMap((e) => e.notes);
      assert.ok(chordNotes.every((n) => pcs.has(n % 12)), `${id} mesure ${bar}`);
    }
    if (id === 'blues') assert.deepStrictEqual(symbols, ['La7', 'La7', 'La7', 'La7', 'Ré7', 'Ré7', 'La7', 'La7', 'Mi7', 'Ré7', 'La7', 'Mi7']);
    if (id === 'pop') assert.deepStrictEqual(symbols, ['Do', 'Sol', 'Lam', 'Fa']);
  }
  // Swing : la 2e croche tombe aux deux tiers du temps
  const hats = barEvents('blues', 9, 0).events.filter((e) => e.kind === 'hat').map((e) => +e.t.toFixed(3));
  assert.deepStrictEqual(hats.slice(0, 2), [0, 0.667]);
});

// --- Écriture MIDI, pédale, enregistrement ---
test('écriture MIDI puis relecture : mêmes notes', () => {
  const notes = [
    { midi: 60, velocity: 90, start: 0, end: 0.5 },
    { midi: 64, velocity: 70, start: 0.5, end: 1.25 },
    { midi: 67, velocity: 80, start: 0.5, end: 2 },
  ];
  const bytes = writeMidi([{ name: 'Main droite', notes }], { title: 'Test é' });
  const { parts } = parseMidi(bytes.buffer);
  assert.strictEqual(parts.length, 1);
  assert.strictEqual(parts[0].name, 'Main droite');
  parts[0].notes.forEach((n, i) => {
    assert.strictEqual(n.midi, notes[i].midi);
    assert.ok(Math.abs(n.start - notes[i].start) < 0.002 && Math.abs(n.end - notes[i].end) < 0.002);
  });
});

test('pédale forte : la note continue jusqu’au relâchement', () => {
  const bytes = writeMidi([{
    notes: [{ midi: 60, start: 0, end: 0.5 }, { midi: 62, start: 1, end: 1.2 }, { midi: 62, start: 1.5, end: 1.7 }],
    controls: [{ time: 0.25, controller: 64, value: 127 }, { time: 3, controller: 64, value: 0 }],
  }]);
  const [c, d1, d2] = parseMidi(bytes.buffer).parts[0].notes;
  assert.ok(Math.abs(c.end - 3) < 0.002, `do tenu par la pédale (${c.end})`);
  assert.ok(Math.abs(d1.end - 1.5) < 0.002, `ré coupé quand il est rejoué (${d1.end})`);
  assert.ok(Math.abs(d2.end - 3) < 0.002);
});

test('enregistreur : notes, pédale et silence du début retiré', () => {
  let t = 10;
  const rec = new Recorder(() => t);
  rec.start();
  t = 13; rec.noteOn(60, 100);
  t = 13.5; rec.pedal(true);
  t = 14; rec.noteOff(60); rec.noteOn(64, 80);
  t = 15; const out = rec.stop(); // le mi est encore enfoncé
  assert.strictEqual(out.notes.length, 2);
  assert.ok(Math.abs(out.notes[0].start - 0.5) < 1e-9, 'commence 0,5 s avant la 1re note');
  assert.ok(Math.abs(out.notes[1].end - 2.5) < 1e-9, 'note encore enfoncée fermée à la fin');
  assert.deepStrictEqual(out.controls.map((c) => c.value), [127, 0], 'pédale relâchée à la fin');
  const { parts } = parseMidi(writeMidi([{ notes: out.notes, controls: out.controls }]).buffer);
  assert.ok(Math.abs(parts[0].notes[0].end - 2.5) < 0.002, 'do prolongé par la pédale');
  assert.strictEqual(new Recorder(() => 0).stop(), null);
});

test('doigtés : syntaxe du catalogue, clés stables, doigtés enregistrés', () => {
  const v = voice('E4_3:1 C3_5+G3_1:2 R:1 D4', 0.5).notes;
  assert.deepStrictEqual(v.map((n) => n.finger), [3, 5, 1, undefined]);
  assert.throws(() => voice('E4_6:1', 0.5));
  const song = buildSong('t', [
    { name: 'a', program: 0, instrument: 'Piano', notes: [{ midi: 64, velocity: 80, start: 0, end: 0.5, finger: 2 }, { midi: 65, velocity: 80, start: 0.5, end: 1 }] },
    { name: 'b', program: 0, instrument: 'Piano', notes: [{ midi: 48, velocity: 80, start: 0, end: 1 }] },
  ], ['R', 'L']);
  const [c, e, f] = song.notes;
  assert.strictEqual(c.part, 1);
  assert.strictEqual(fingerKey(e), '0:0:64');
  applyFingers(song, { [fingerKey(e)]: 0, [fingerKey(f)]: 4, [fingerKey(c)]: 5 });
  assert.strictEqual(e.finger, undefined, 'doigté du fichier effacé');
  assert.strictEqual(f.finger, 4);
  assert.strictEqual(c.finger, 5);
});

test('pistes : accompagnement caché, instrument par défaut', () => {
  const song = buildSong('t', [
    { name: 'a', program: 0, instrument: 'Piano', notes: [{ midi: 64, velocity: 80, start: 0, end: 0.5 }] },
    { name: 'b', program: 48, instrument: 'Cordes', notes: [{ midi: 48, velocity: 80, start: 0, end: 1 }] },
  ], ['R', 'H']);
  const hidden = song.notes.find((n) => n.part === 1);
  assert.strictEqual(hidden.hand, 'A');
  assert.strictEqual(hidden.hidden, true);
  buildScore(song, defaultMeta()); // la piste cachée n'est pas sur la partition, et rien ne plante
  assert.strictEqual(defaultInstrument(0), 'piano');
  assert.strictEqual(defaultInstrument(48), 'strings');
  assert.strictEqual(defaultInstrument(33), 'bass');
  for (const k of Object.values(INSTRUMENTS)) assert.ok(k.program >= 0 && k.program < 128);
});

test('noms des notes : solfège ou lettres', () => {
  assert.strictEqual(noteName(60), 'Do3');
  assert.strictEqual(pcName(61), 'Do♯');
  setNaming(true);
  assert.strictEqual(noteName(60), 'C4');
  assert.strictEqual(noteName(69), 'A4');
  assert.strictEqual(spelledLabel({ letter: 6, alter: -1 }), 'B♭');
  setNaming(false);
  assert.strictEqual(spelledLabel({ letter: 3, alter: 1 }), 'Fa♯');
});

test('son du piano : le changement de son annoncé par le piano est capté', () => {
  const got = [];
  const m = new MidiConnection({ onNoteOn() {}, onNoteOff() {}, onChange() {}, onProgram: (v) => got.push(v) });
  m.handle([0xb0, 0, 108]);
  m.handle([0xb0, 32, 0]);
  m.handle([0xc0, 0]);
  m.handle([0xc1, 5]); // autre canal : ignoré
  assert.deepStrictEqual(got, [{ msb: 108, lsb: 0, program: 0 }]);
  const sent = [];
  m.output = { state: 'connected', send: (b) => sent.push(b) };
  assert.ok(m.setPianoVoice({ msb: 108, lsb: 1, program: 18 }));
  assert.deepStrictEqual(sent, [[0xb0, 0, 108], [0xb0, 32, 1], [0xc0, 18]]);
});

test('grilles d’accords : formats, accords en lettres et en solfège, construction', () => {
  assert.deepStrictEqual(parseChord('F#m7b5'), { root: 6, iv: [0, 3, 6, 10], bass: null, quality: 'm7♭5' });
  assert.strictEqual(parseChord('Fa').root, 5);
  assert.strictEqual(parseChord('Lam').quality, 'm');
  assert.strictEqual(parseChord('D/F#').bass, 6);
  assert.strictEqual(parseChord('Pierrot'), null);
  assert.strictEqual(chordLabel(parseChord('Bb'), true, 2), 'C');
  assert.strictEqual(chordLabel(parseChord('Am'), false), 'Lam');
  const sheet = parseSheet('Couplet :\nC           G\nAu clair de la lune\n\n[Am]Mon ami [F]Pierrot\n| C | G | Am F | % |\nLa lune est belle');
  assert.deepStrictEqual(sheet.events.map((e) => chordLabel(e.chord, true)), ['C', 'G', 'Am', 'F', 'C', 'G', 'Am', 'F', 'Am', 'F']);
  assert.deepStrictEqual(sheet.events.slice(4).map((e) => e.bars), [1, 1, 0.5, 0.5, 0.5, 0.5]);
  assert.strictEqual(sheet.lines[0].kind, 'label');
  const lyric = sheet.lines[1];
  assert.strictEqual(lyric.segments.map((x) => x.text).join(''), 'Au clair de la lune');
  assert.strictEqual(sheet.lines[sheet.lines.length - 1].segments[0].chord, undefined, 'paroles sans accord');
  for (const style of ['block', 'arp', 'pop', 'bass']) {
    const b = buildSheetSong(sheet, { style, bpm: 120, num: 4 });
    assert.strictEqual(b.chords.length, 10);
    assert.ok(Math.abs(b.chords[9].end - 8 * 4 * 0.5) < 1e-6, 'durée totale : 8 mesures');
    const song = buildSong('g', b.parts, ['R', 'L']);
    assert.ok(song.notes.every((n) => n.pcMatch));
  }
});

// PDF de partition minimal, comme l'écrit Sibelius : portées en traits, notes en caractères Opus
function makeScorePdf() {
  const s = 6;
  const ops = [];
  const H = 842;
  const staff = (top) => {
    for (let k = 0; k < 5; k++) ops.push(`50 ${H - (top + k * s)} m 500 ${H - (top + k * s)} l S`);
  };
  staff(100);
  staff(160);
  // barres de mesure sur tout le système, et trait de début
  for (const x of [50, 200, 350, 500]) ops.push(`${x} ${H - 100} m ${x} ${H - 184} l S`);
  const glyph = (font, ch, x, y) => ops.push(`BT /${font} 24 Tf 1 0 0 1 ${x} ${H - y} Tm (${ch}) Tj ET`);
  const fing = (d, x, y) => ops.push(`BT /F3 8 Tf 1 0 0 1 ${x} ${H - y} Tm (${d}) Tj ET`);
  const stemUp = (x, y) => ops.push(`0.6 w ${x + 7.8} ${H - y} m ${x + 7.8} ${H - (y - 3.5 * s)} l S 1 w`);
  glyph('F1', '&', 55, 118); // clé de sol sur la 2e ligne (sol4)
  glyph('F1', '?', 55, 166); // clé de fa sur la 4e ligne (fa3)
  glyph('F1', '#', 75, 100); // armure : fa dièse
  glyph('F1', '#', 75, 166);
  glyph('F1', '3', 90, 106); glyph('F1', '4', 90, 118); glyph('F1', '3', 90, 166); glyph('F1', '4', 90, 178);
  // mesure 1 : mi4 noire pointée (doigté 1), sol4 croche, fa#4 noire | basse : mi3 blanche pointée
  glyph('F2', 'f', 110, 124); stemUp(110, 124); glyph('F2', '\\231', 122, 121); fing('1', 111, 90);
  glyph('F2', 'f', 140, 118); stemUp(140, 118); glyph('F1', 'j', 148, 97);
  glyph('F2', 'f', 170, 121); stemUp(170, 121);
  glyph('F2', 'F', 110, 169); glyph('F2', '\\231', 122, 169);
  // mesure 2 : do5 blanche + mi4 noire en dessous… accord mi4+sol4 blanche pointée, liée à la mesure 3 | basse : silence de mesure
  glyph('F2', 'F', 220, 124); glyph('F2', 'F', 220, 118); ops.push(`0.6 w 227.8 ${H - 124} m 227.8 ${H - 100} l S 1 w`);
  glyph('F2', '\\231', 232, 121); glyph('F2', '\\231', 232, 115);
  ops.push(`240 ${H - 130} m 280 ${H - 136} 320 ${H - 136} 365 ${H - 130} c 320 ${H - 134} 280 ${H - 134} 240 ${H - 130} c f`);
  glyph('F1', '\\267', 270, 172);
  // mesure 3 : mi4 blanche pointée (fin de la liaison) | basse : si2 noire, ré3 blanche (2 dièses ? non : ré naturel)
  glyph('F2', 'F', 370, 124); glyph('F2', '\\231', 382, 121);
  glyph('F2', 'f', 370, 178); glyph('F2', 'F', 420, 172);
  const content = ops.join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R /F2 6 0 R /F3 7 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /ABCDEF+OpusStd >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /OpusSpecialStd >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /PlantinMTStd-Bold >>',
  ];
  let pdf = '%PDF-1.4\n';
  objs.forEach((o, i) => (pdf += `${i + 1} 0 obj\n${o}\nendobj\n`));
  pdf += 'trailer\n<< /Root 1 0 R >>\n%%EOF';
  return Uint8Array.from(pdf, (c) => c.charCodeAt(0)).buffer;
}

test('partition PDF : portées, clés, armure, rythmes, accords, liaison, doigtés', async () => {
  const model = await readScorePdf(makeScorePdf(), async (b) => new Uint8Array(zlib.inflateSync(Buffer.from(b))));
  assert.strictEqual(model.measures.length, 3);
  const m1 = model.measures[0];
  assert.deepStrictEqual([m1.num, m1.den, m1.fifths], [3, 4, 1]);
  assert.deepStrictEqual(m1.staves[0].map((e) => [e.t, e.d, e.notes.map((n) => n.midi)]), [[0, 1.5, [64]], [1.5, 0.5, [67]], [2, 1, [66]]]);
  assert.strictEqual(m1.staves[0][0].notes[0].finger, 1);
  assert.deepStrictEqual(m1.staves[1].map((e) => [e.t, e.d, e.notes[0].midi]), [[0, 3, 52]]);
  const m2 = model.measures[1];
  assert.deepStrictEqual(m2.staves[0][0].notes.map((n) => n.midi), [67, 64]);
  assert.ok(m2.staves[1][0].rest, 'silence de mesure');
  const m3 = model.measures[2];
  assert.deepStrictEqual(m3.staves[1].map((e) => [e.t, e.d, e.notes[0].midi]), [[0, 1, 47], [1, 2, 50]]);
  const song = modelToSong({ ...model, bpm: 60 });
  const mi = song.parts[0].notes.filter((n) => n.midi === 64);
  assert.strictEqual(mi.length, 2, 'le mi lié se prolonge sur la mesure 3');
  assert.ok(Math.abs(mi[1].end - 9) < 0.1);
});

// PDF d'une portée de sol en 4/4, une ronde par mesure (hauteurs données), plus des ajouts (reprises…)
function makeLinePdf(pitchYs, extra = () => []) {
  const H = 842;
  const s = 6;
  const top = 100;
  const ops = [];
  for (let k = 0; k < 5; k++) ops.push(`50 ${H - (top + k * s)} m 550 ${H - (top + k * s)} l S`);
  const step = 450 / pitchYs.length;
  const barX = (i) => 100 + step * i; // barre de fin de la mesure i-1
  ops.push(`50 ${H - top} m 50 ${H - top - 4 * s} l S`);
  for (let i = 1; i <= pitchYs.length; i++) ops.push(`${barX(i)} ${H - top} m ${barX(i)} ${H - top - 4 * s} l S`);
  const glyph = (font, ch, x, y, size = 24) => ops.push(`BT /${font} ${size} Tf 1 0 0 1 ${x} ${H - y} Tm (${ch}) Tj ET`);
  glyph('F1', '&', 55, top + 3 * s);
  glyph('F1', '4', 80, top + s);
  glyph('F1', '4', 80, top + 3 * s);
  pitchYs.forEach((y, i) => glyph('F2', 'w', barX(i) + step / 2 - 4, y));
  ops.push(...extra({ H, s, top, barX, glyph }));
  const content = ops.join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R /F2 6 0 R /F3 7 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /OpusStd >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /OpusSpecialStd >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /TimesNewRoman-Italic >>',
  ];
  let pdf = '%PDF-1.4\n';
  objs.forEach((o, i) => (pdf += `${i + 1} 0 obj\n${o}\nendobj\n`));
  pdf += 'trailer\n<< /Root 1 0 R >>\n%%EOF';
  return Uint8Array.from(pdf, (c) => c.charCodeAt(0)).buffer;
}
const inflateNode = async (b) => new Uint8Array(zlib.inflateSync(Buffer.from(b)));
// do5, si4, la4, sol4, fa4 : une hauteur par mesure pour reconnaître l'ordre joué
const LINE = [100 + 6 * 0.5 * 3, 100 + 6 * 2, 100 + 6 * 2.5, 100 + 6 * 3, 100 + 6 * 3.5];
const NOTE_OF = { 72: 'do', 71: 'si', 69: 'la', 67: 'sol', 65: 'fa' };
const playedNames = (model) => model.measures.map((m) => NOTE_OF[m.staves[0][0].notes[0].midi]);

test('partition PDF : reprises, fins 1 et 2, D.C. al Fine', async () => {
  // |: do si :| la  — points de reprise en caractères
  let model = await readScorePdf(makeLinePdf(LINE.slice(0, 3), ({ barX, glyph, top, s }) => {
    glyph('F1', '.', barX(2) - 6, top + 1.5 * s);
    glyph('F1', '.', barX(2) - 6, top + 2.5 * s);
    return [];
  }), inflateNode);
  assert.deepStrictEqual(playedNames(model), ['do', 'si', 'do', 'si', 'la']);
  assert.strictEqual(model.written, 3);
  assert.ok(model.repeats);

  // do |: si [1. la :|] [2. sol] fa — points dessinés (cercles pleins), fins entre crochets au-dessus
  const dot = (H, x, y) => `${x - 1.2} ${H - y} m ${x - 1.2} ${H - y + 1.6} ${x + 1.2} ${H - y + 1.6} ${x + 1.2} ${H - y} c ${x + 1.2} ${H - y - 1.6} ${x - 1.2} ${H - y - 1.6} ${x - 1.2} ${H - y} c f`;
  model = await readScorePdf(makeLinePdf(LINE, ({ H, barX, glyph, top, s }) => {
    const ops = [dot(H, barX(1) + 5, top + 1.5 * s), dot(H, barX(1) + 5, top + 2.5 * s), dot(H, barX(3) - 5, top + 1.5 * s), dot(H, barX(3) - 5, top + 2.5 * s)];
    ops.push(`${barX(2) + 2} ${H - top + 30} m ${barX(3) - 2} ${H - top + 30} l S`, `${barX(3) + 2} ${H - top + 30} m ${barX(4) - 2} ${H - top + 30} l S`);
    glyph('F3', '1', barX(2) + 4, top - 22, 10);
    glyph('F3', '.', barX(2) + 10, top - 22, 10);
    glyph('F3', '2', barX(3) + 4, top - 22, 10);
    glyph('F3', '.', barX(3) + 10, top - 22, 10);
    return ops;
  }), inflateNode);
  assert.deepStrictEqual(playedNames(model), ['do', 'si', 'la', 'si', 'sol', 'fa']);

  // do si(Fine) la sol « D.C. al Fine »
  model = await readScorePdf(makeLinePdf(LINE.slice(0, 4), ({ barX, glyph, top }) => {
    [...'Fine'].forEach((c, k) => glyph('F3', c, barX(2) - 22 + k * 5, top + 40, 10));
    [...'D.C. al Fine'].forEach((c, k) => c !== ' ' && glyph('F3', c, barX(4) - 70 + k * 5, top + 40, 10));
    return [];
  }), inflateNode);
  assert.deepStrictEqual(playedNames(model), ['do', 'si', 'la', 'sol', 'do', 'si']);
});

test('partition PDF : triolets chiffrés, triolets implicites, doigté 3 conservé', async () => {
  const H = 842;
  const s = 6;
  const top = 100;
  const ops = [];
  for (let k = 0; k < 5; k++) ops.push(`50 ${H - (top + k * s)} m 430 ${H - (top + k * s)} l S`);
  for (const x of [50, 200, 310, 430]) ops.push(`${x} ${H - top} m ${x} ${H - top - 4 * s} l S`);
  const glyph = (font, ch, x, y, size = 24) => ops.push(`BT /${font} ${size} Tf 1 0 0 1 ${x} ${H - y} Tm (${ch}) Tj ET`);
  glyph('F1', '&', 55, top + 3 * s);
  glyph('F1', '2', 80, top + s);
  glyph('F1', '4', 80, top + 3 * s);
  const y = top + 3 * s; // sol4
  const note = (x) => {
    glyph('F2', 'f', x, y);
    ops.push(`0.6 w ${x + 7.8} ${H - y} m ${x + 7.8} ${H - (y - 3.5 * s)} l S 1 w`);
  };
  const beamed = (xs) => {
    xs.forEach(note);
    ops.push(`${xs[0] + 7.5} ${H - (y - 3.5 * s)} ${xs[xs.length - 1] - xs[0] + 0.6} -3 re f`);
  };
  beamed([110, 130, 150]);
  glyph('F3', '3', 136, y - 3.5 * s - 6, 10); // triolet chiffré, en italique
  note(175);
  beamed([220, 240, 260]); // triolet implicite
  note(285);
  beamed([330, 350]);
  glyph('F4', '3', 331, y - 3.5 * s - 6, 9); // doigté 3 sur une croche ordinaire
  note(375);
  const content = ops.join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R /F2 6 0 R /F3 7 0 R /F4 8 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /OpusStd >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /OpusSpecialStd >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Italic >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /PlantinMTStd-Bold >>',
  ];
  let pdf = '%PDF-1.4\n';
  objs.forEach((o, i) => (pdf += `${i + 1} 0 obj\n${o}\nendobj\n`));
  pdf += 'trailer\n<< /Root 1 0 R >>\n%%EOF';
  const model = await readScorePdf(Uint8Array.from(pdf, (c) => c.charCodeAt(0)).buffer, inflateNode);
  assert.strictEqual(model.measures.length, 3);
  const times = (m) => m.staves[0].map((e) => [Math.round(e.t * 1000) / 1000, Math.round(e.d * 1000) / 1000]);
  assert.deepStrictEqual(times(model.measures[0]), [[0, 0.333], [0.333, 0.333], [0.667, 0.333], [1, 1]]);
  assert.deepStrictEqual(times(model.measures[1]), [[0, 0.333], [0.333, 0.333], [0.667, 0.333], [1, 1]]);
  assert.deepStrictEqual(times(model.measures[2]), [[0, 0.5], [0.5, 0.5], [1, 1]]);
  assert.strictEqual(model.measures[2].staves[0][0].notes[0].finger, 3, 'le doigté 3 reste un doigté');
  assert.strictEqual(model.measures[0].staves[0][1].notes[0].finger, undefined, 'le 3 du triolet n’est pas un doigté');
});

test('partition PDF : petites notes jouées juste avant la note principale', async () => {
  // do5 | (la#4 en petite note) si4 | (sol4 la4 en petites notes) la4
  const model = await readScorePdf(makeLinePdf(LINE.slice(0, 3), ({ barX, glyph, top, s }) => {
    const x2 = barX(1) + 150 / 2 - 4;
    glyph('F1', '#', x2 - 22, top + 2.5 * s, 15);
    glyph('F2', 'f', x2 - 14, top + 2.5 * s, 15);
    const x3 = barX(2) + 150 / 2 - 4;
    glyph('F2', 'f', x3 - 26, top + 3 * s, 15);
    glyph('F2', 'f', x3 - 16, top + 2.5 * s, 15);
    return [];
  }), inflateNode);
  assert.strictEqual(model.measures.length, 3);
  const evs = (i) => model.measures[i].staves[0].map((e) => [e.t, e.d, e.notes[0].midi, !!e.grace]);
  assert.deepStrictEqual(evs(0), [[0, 4, 72, false]]);
  assert.deepStrictEqual(evs(1), [[0, 0.125, 70, true], [0.125, 3.875, 71, false]]);
  assert.deepStrictEqual(evs(2), [[0, 0.125, 67, true], [0.125, 0.125, 69, true], [0.25, 3.75, 69, false]]);
});

test('compte partagé : connexion, renouvellement du jeton, envoi et réception', async () => {
  const store = new Map();
  const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const calls = [];
  let remote = null;
  let now = 1000;
  const realNow = Date.now;
  Date.now = () => now;
  const reply = (status, body) => ({ ok: status < 300, status, json: async () => body, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
  const fetchFn = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith('grant_type=password')) {
      const { password } = JSON.parse(init.body);
      if (password !== 'secret1') return reply(400, { error_description: 'Invalid login credentials' });
      return reply(200, { access_token: 'A1', refresh_token: 'R1', expires_in: 3600, user: { id: 'u1', email: 'moi@exemple.fr' } });
    }
    if (url.endsWith('grant_type=refresh_token')) return reply(200, { access_token: 'A2', refresh_token: 'R2', expires_in: 3600 });
    if (url.includes('/storage/v1/object/authenticated/')) return remote === null ? reply(400, { statusCode: '404', error: 'not_found', message: 'Object not found' }) : reply(200, remote);
    if (url.includes('/storage/v1/object/')) {
      remote = init.body;
      return reply(200, { Key: 'ok' });
    }
    return reply(404, {});
  };
  try {
    const c = new Cloud(storage, { url: 'https://projet.supabase.co/', key: 'cle-publique', fetchFn });
    assert.ok(c.configured && !c.signedIn);
    await assert.rejects(() => c.signIn('moi@exemple.fr', 'faux'), /incorrect/);
    await c.signIn('moi@exemple.fr', 'secret1');
    assert.ok(c.signedIn);
    assert.strictEqual(c.email, 'moi@exemple.fr');
    assert.strictEqual(await c.download(), null, 'rien encore sur le compte');
    await c.upload('{"app":"notes-filantes"}');
    const up = calls[calls.length - 1];
    assert.strictEqual(up.url, 'https://projet.supabase.co/storage/v1/object/sync/u1/notes-filantes.json');
    assert.strictEqual(up.init.headers.Authorization, 'Bearer A1');
    assert.strictEqual(up.init.headers['x-upsert'], 'true');
    // session gardée d'une ouverture à l'autre, jeton renouvelé à l'expiration
    const c2 = new Cloud(storage, { url: 'https://projet.supabase.co', key: 'cle-publique', fetchFn });
    assert.ok(c2.signedIn);
    now += 3600 * 1000;
    assert.strictEqual(await c2.download(), '{"app":"notes-filantes"}');
    assert.strictEqual(calls[calls.length - 1].init.headers.Authorization, 'Bearer A2');
    assert.strictEqual(c2.session.user.id, 'u1', 'utilisateur conservé au renouvellement');
    await c2.signOut();
    assert.ok(!c2.signedIn && !store.has('notes-filantes-cloud'));
  } finally {
    Date.now = realNow;
  }
});

test('compte partagé : mot de passe oublié', async () => {
  const jwt = `x.${Buffer.from(JSON.stringify({ email: 'moi@exemple.fr' })).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}.y`;
  assert.deepStrictEqual(parseRecovery(`#access_token=${jwt}&refresh_token=R&type=recovery`), { token: jwt, email: 'moi@exemple.fr' });
  assert.match(parseRecovery('#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid').error, /plus valable/);
  assert.strictEqual(parseRecovery(''), null);
  assert.strictEqual(parseRecovery('#access_token=A&type=signup'), null, 'confirmation d’adresse : pas un changement de mot de passe');

  const store = new Map();
  const storage = { getItem: (k) => store.get(k) || null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const calls = [];
  const reply = (status, body) => ({ ok: status < 300, status, json: async () => body });
  const fetchFn = async (url, init) => {
    calls.push({ url, init });
    const body = JSON.parse(init.body);
    if (url.includes('/recover')) return reply(200, {});
    if (init.method === 'PUT') return body.password === 'ancien1' ? reply(422, { msg: 'New password should be different from the old password.' }) : reply(200, { id: 'u1', email: 'moi@exemple.fr' });
    return reply(200, { access_token: 'A1', refresh_token: 'R1', expires_in: 3600, user: { id: 'u1', email: body.email } });
  };
  const c = new Cloud(storage, { url: 'https://projet.supabase.co', key: 'cle-publique', fetchFn });
  await c.requestReset('moi@exemple.fr', 'https://exemple.fr/notes/');
  assert.strictEqual(calls[0].url, 'https://projet.supabase.co/auth/v1/recover?redirect_to=https%3A%2F%2Fexemple.fr%2Fnotes%2F');
  await assert.rejects(() => c.resetPassword(jwt, 'ancien1'), /différent de l’ancien/);
  assert.ok(!c.signedIn);
  await c.resetPassword(jwt, 'nouveau1');
  assert.strictEqual(calls[2].init.headers.Authorization, `Bearer ${jwt}`);
  assert.ok(c.signedIn);
  assert.strictEqual(c.email, 'moi@exemple.fr');
});

test('compte partagé : les suppressions gagnent les autres appareils', () => {
  const merged = JSON.parse(mergeDeleted(JSON.stringify({ a: 100 }), JSON.stringify({ a: 50, b: 200 })));
  assert.deepStrictEqual(merged, { a: 100, b: 200 });
  assert.ok(isDeleted(merged, { id: 'b', addedAt: 150 }));
  assert.ok(!isDeleted(merged, { id: 'b', addedAt: 300 }), 'réimporté après la suppression : il revient');
  assert.ok(!isDeleted(merged, { id: 'c', addedAt: 1 }));
  assert.ok(LOCAL_KEYS.includes('notes-filantes-deleted'));
});

test('correction de partition : hauteur, durée (la suite de la mesure suit), main, ajout, suppression', () => {
  // 4/4 à 60 à la noire (1 noire = 1 s) ; main droite : do ré mi fa (noires) | sol (ronde) ; main gauche : do (ronde) x2
  const meta = { tempo: [{ beat: 0, sec: 0, spb: 1 }], time: [{ beat: 0, num: 4, den: 4 }], key: [] };
  const N = (midi, start, end, finger) => ({ midi, start, end, velocity: 80, ...(finger ? { finger } : {}) });
  const parts = [
    { name: 'MD', notes: [N(60, 0, 1, 1), N(62, 1, 2), N(64, 2, 3), N(65, 3, 4), N(67, 4, 8)] },
    { name: 'MG', notes: [N(48, 0, 4), N(48, 4, 8)] },
  ];
  const pitches = (ps, k) => ps[k].notes.map((n) => [n.midi, +n.start.toFixed(3), +n.end.toFixed(3)]);
  // hauteur
  let r = fixNote(parts, meta, { part: 0, midi: 62, start: 1 }, { type: 'pitch', midi: 63 });
  assert.deepStrictEqual(r.ref, { part: 0, midi: 63, start: 1 });
  assert.strictEqual(parts[0].notes[1].midi, 62, 'pistes d’origine intactes');
  assert.deepStrictEqual(pitches(r.parts, 0).map((x) => x[0]), [60, 63, 64, 65, 67]);
  // durée : ré devient une croche → mi et fa avancent d'une demi-noire, la mesure suivante ne bouge pas
  r = fixNote(parts, meta, { part: 0, midi: 62, start: 1 }, { type: 'duration', beats: 0.5 });
  assert.deepStrictEqual(pitches(r.parts, 0), [[60, 0, 1], [62, 1, 1.5], [64, 1.5, 2.5], [65, 2.5, 3.5], [67, 4, 8]]);
  assert.deepStrictEqual(pitches(r.parts, 1), pitches(parts, 1), 'l’autre main ne bouge pas');
  assert.deepStrictEqual(noteValue(meta, r.parts[0].notes[1]), { beats: 0.5, dotted: false, base: 0.5, written: 0.5 });
  assert.deepStrictEqual(noteValue(meta, { start: 0, end: 1.5 }), { beats: 1.5, dotted: true, base: 1, written: 1.5 });
  assert.strictEqual(noteValue(meta, { start: 0, end: 0.9 }).written, 1, 'noire jouée détachée');
  assert.strictEqual(noteValue(meta, { start: 0, end: 0.7 }).written, 0.75, 'croche pointée jouée détachée');
  // notes détachées : la suite se décale de la différence de valeur écrite, le détaché est gardé
  const det = [{ name: 'MD', notes: [N(60, 0, 0.9), N(62, 1, 1.9), N(64, 2, 2.9)] }];
  const rd = fixNote(det, meta, { part: 0, midi: 60, start: 0 }, { type: 'duration', beats: 2 });
  assert.deepStrictEqual(pitches(rd.parts, 0), [[60, 0, 1.8], [62, 2, 2.9], [64, 3, 3.9]]);
  // main : fa passe à la main gauche
  r = fixNote(parts, meta, { part: 0, midi: 65, start: 3 }, { type: 'part', to: 1 });
  assert.strictEqual(r.parts[0].notes.length, 4);
  assert.deepStrictEqual(r.ref, { part: 1, midi: 65, start: 3 });
  // ajout dans l'accord, puis suppression
  r = fixNote(parts, meta, { part: 1, midi: 48, start: 0 }, { type: 'add', midi: 55 });
  assert.deepStrictEqual(pitches(r.parts, 1).slice(0, 2), [[48, 0, 4], [55, 0, 4]]);
  r = fixNote(r.parts, meta, { part: 1, midi: 55, start: 0 }, { type: 'delete' });
  assert.deepStrictEqual(pitches(r.parts, 1), pitches(parts, 1));
  assert.deepStrictEqual(r.ref, { part: 1, midi: 48, start: 0 });
  assert.throws(() => fixNote([{ notes: [N(60, 0, 1)] }], meta, { part: 0, midi: 60, start: 0 }, { type: 'delete' }), /dernière note/);
  assert.throws(() => fixNote(parts, meta, { part: 0, midi: 62, start: 1 }, { type: 'add', midi: 62 }), /déjà/);
  // écriture du fichier puis relecture : mêmes pistes, doigtés rattachés
  r = fixNote(parts, meta, { part: 0, midi: 62, start: 1 }, { type: 'duration', beats: 0.5 });
  const bytes = writeMidi(r.parts.map((p) => ({ name: p.name, notes: p.notes })), { title: 'T', meta });
  const back = parseMidi(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  assert.strictEqual(back.parts.length, 2);
  assert.deepStrictEqual(pitches(back.parts, 0), pitches(r.parts, 0));
  assert.deepStrictEqual(carryFingers(r.parts, back.parts, fingerKey), { '0:0:60': 1 });
});

test('compte partagé : une partition corrigée sur un appareil remplace l’ancienne sur l’autre', () => {
  const old = { id: 'p', title: 'P', data: new Uint8Array([1]).buffer, fingers: { a: 1 }, lastPlayed: 50, errors: { x: 2 }, best: {} };
  const fixed = { id: 'p', title: 'P', data: new Uint8Array([2]).buffer, edited: 100, lastPlayed: 40, best: {} };
  const m = mergeEntry(old, fixed);
  assert.strictEqual(new Uint8Array(m.data)[0], 2);
  assert.strictEqual(m.fingers, undefined, 'doigtés de l’ancien fichier oubliés');
  assert.strictEqual(m.errors, undefined, 'carte des erreurs de l’ancien fichier oubliée');
  assert.strictEqual(new Uint8Array(mergeEntry(fixed, old).data)[0], 2, 'l’appareil qui a corrigé garde sa version');
  assert.deepStrictEqual(mergeEntry({ ...old, lastPlayed: 10 }, { ...old, data: null, errors: { y: 1 }, lastPlayed: 60 }).errors, { y: 1 });
});

test('carte des erreurs : séances qui s’estompent, mesures les plus difficiles', () => {
  const m = mergeErrors({ a: 2, b: 0.3 }, { a: 1, c: 2 });
  assert.deepStrictEqual(m, { a: 2.4, c: 2 }, 'b oublié, a estompé puis augmenté');
  const meta = { tempo: [{ beat: 0, sec: 0, spb: 0.5 }], time: [{ beat: 0, num: 3, den: 4 }], key: [] };
  const bars = [{ beat: 0, len: 1, pickup: true }, { beat: 1, len: 3 }, { beat: 4, len: 3 }];
  const notes = [{ part: 0, start: 0, midi: 60 }, { part: 0, start: 1, midi: 62 }, { part: 0, start: 2.5, midi: 64 }, { part: 1, start: 2.5, midi: 48 }];
  const errors = { [fingerKey(notes[0])]: 1, [fingerKey(notes[2])]: 2, [fingerKey(notes[3])]: 1.5 };
  assert.deepStrictEqual(hardestBars(notes, errors, fingerKey, bars, meta), [{ bar: 2, num: 2, errors: 3.5 }, { bar: 0, num: 0, errors: 1 }]);
});

test('ordre de jeu : D.S. al Coda, reprise sans début marqué', () => {
  const f = (o) => o;
  // 0 1(segno) 2(vers coda) 3 « D.S. al Coda » 4(coda)
  assert.deepStrictEqual(playOrder([{}, f({ segno: true }), f({ codaSign: 1 }), f({ jump: 'ds', alCoda: true }), f({ codaSign: 1 })]), [0, 1, 2, 3, 1, 2, 4]);
  // A A B B : deux reprises successives
  assert.deepStrictEqual(playOrder([{}, { endRepeat: true }, {}, { endRepeat: true }]), [0, 1, 0, 1, 2, 3, 2, 3]);
  // sans aucune indication : ordre écrit
  assert.deepStrictEqual(playOrder([{}, {}, {}]), [0, 1, 2]);
});

test('partition lue : liaison sur deux mesures et anacrouse', () => {
  const n = (t, d, midi, tieStart = false) => ({ t, d, rest: false, notes: [{ midi, tieStart }] });
  const bar = (len, ...staves) => ({ num: 3, den: 4, fifths: 1, len, staves });
  const model = {
    title: 'Essai', bpm: 120, staves: 2, pickup: 1,
    measures: [
      bar(1, [{ t: 0, d: 1, rest: true, notes: [] }], [n(0, 1, 59)]),
      bar(3, [n(0, 3, 64, true)], [n(0, 3, 52)]),
      bar(3, [n(0, 2, 64), n(0, 1, 67), n(1, 1, 69), n(2, 1, 71)], [n(0, 3, 52)]),
    ],
  };
  const song = modelToSong(model);
  assert.strictEqual(song.meta.pickup, 1);
  const rh = song.parts[0].notes;
  assert.deepStrictEqual(rh.map((n) => n.midi), [64, 67, 69, 71]);
  assert.ok(Math.abs(rh[0].start - 0.5) < 1e-9 && rh[0].end > 3 - 0.1, 'liaison sur deux mesures');
});

test('Bluetooth MIDI : décodage des paquets', () => {
  const p = new BleMidiParser();
  assert.deepStrictEqual(p.parse([0x80, 0x81, 0x90, 60, 90, 0x82, 0x90, 64, 80]), [[0x90, 60, 90], [0x90, 64, 80]]);
  // « running status », avec puis sans horodatage
  assert.deepStrictEqual(p.parse([0x80, 0x81, 0x90, 60, 90, 0x82, 64, 80, 67, 70]), [[0x90, 60, 90], [0x90, 64, 80], [0x90, 67, 70]]);
  // Active sensing au milieu, puis SysEx réparti sur deux paquets
  assert.deepStrictEqual(p.parse([0x80, 0x81, 0xfe, 0x81, 0xb0, 64, 127]), [[0xb0, 64, 127]]);
  assert.deepStrictEqual(p.parse([0x80, 0x81, 0xf0, 0x43, 0x10]), []);
  assert.deepStrictEqual(p.parse([0x80, 0x4c, 0x81, 0xf7, 0x82, 0xc0, 5]), [[0xc0, 5]]);
});

test('Bluetooth MIDI : liaison, envoi groupé et coupure', async () => {
  const bus = () => {
    const l = {};
    return {
      addEventListener: (t, f) => (l[t] = f),
      removeEventListener: (t) => delete l[t],
      emit: (t, e) => l[t]?.(e),
    };
  };
  const written = [];
  const ch = {
    ...bus(),
    readValue: async () => {},
    startNotifications: async () => {},
    writeValueWithoutResponse: async (b) => written.push(b),
  };
  const gatt = { connect: async () => ({ getPrimaryService: async () => ({ getCharacteristic: async () => ch }) }), disconnect() {} };
  const device = { ...bus(), id: 'x', name: 'CLP-825', gatt };
  const got = [];
  const m = new MidiConnection({ onNoteOn: (n) => got.push(['on', n]), onNoteOff: (n) => got.push(['off', n]), onChange() {} });
  m.ble = new BleMidiPort(device, () => m.bindInputs(), 1);
  m.ble.maxTries = 5;
  await m.ble.open();
  assert.strictEqual(m.inputs.length, 1);
  assert.strictEqual(m.pianoOutput, m.ble);
  ch.emit('characteristicvaluechanged', { target: { value: new DataView(new Uint8Array([0x80, 0x80, 0x90, 60, 90]).buffer) } });
  const notes = [60, 62, 64, 65, 67, 69].map((n) => [0x90, n, 80]);
  notes.forEach((n) => m.ble.send(n));
  await new Promise((r) => setTimeout(r, 5));
  assert.strictEqual(written.length, 2);
  assert.ok(written.every((b) => b.length <= 20));
  assert.deepStrictEqual(written.map((b) => new BleMidiParser().parse(b)).flat(), notes);
  device.emit('gattserverdisconnected');
  assert.deepStrictEqual(got, [['on', 60], ['off', 60]]);
  assert.strictEqual(m.inputs.length, 0);
  await new Promise((r) => setTimeout(r, 40));
  assert.strictEqual(m.inputs.length, 1, 'reconnexion automatique');
  // Page en arrière-plan : tous les essais échouent, puis retour au premier plan
  const connect = gatt.connect;
  gatt.connect = async () => {
    throw new Error('hors de portée');
  };
  device.emit('gattserverdisconnected');
  assert.ok(m.ble.reconnecting);
  await new Promise((r) => setTimeout(r, 150));
  assert.strictEqual(m.inputs.length, 0);
  assert.ok(!m.ble.reconnecting);
  gatt.connect = connect;
  await m.ble.resume();
  assert.strictEqual(m.inputs.length, 1, 'reconnexion au retour');
  // Essai resté bloqué en arrière-plan : le retour en lance un autre
  gatt.connect = () => new Promise(() => {});
  device.emit('gattserverdisconnected');
  await new Promise((r) => setTimeout(r, 30));
  gatt.connect = connect;
  await m.ble.resume();
  assert.strictEqual(m.inputs.length, 1, 'reconnexion après un essai bloqué');
  assert.ok(!m.ble.reconnecting);
  m.ble.close();
  await m.ble.resume();
  assert.strictEqual(m.inputs.length, 0, 'pas de reconnexion après fermeture');
  assert.strictEqual(packBleMidi([[0x90, 60, 1]], 0).count, 1);
});

test('Bluetooth MIDI : verrouillage bref du téléphone', async () => {
  let dead = false;
  let connects = 0;
  let hang = 0;
  const ch = {
    addEventListener() {},
    removeEventListener() {},
    readValue: () => (dead ? new Promise(() => {}) : Promise.resolve()),
    startNotifications: async () => {},
  };
  const gatt = {
    connected: false,
    connect() {
      connects++;
      if (hang-- > 0) return new Promise(() => {});
      dead = false;
      gatt.connected = true;
      return Promise.resolve({ getPrimaryService: async () => ({ getCharacteristic: async () => ch }) });
    },
    disconnect() {
      gatt.connected = false;
    },
  };
  let drop;
  const device = { id: 'x', name: 'CLP-825', gatt, addEventListener: (t, f) => (drop = f), removeEventListener() {} };
  const port = new BleMidiPort(device, () => {}, 1);
  Object.assign(port, { openTimeout: 20, probeTimeout: 10 });
  await port.open();
  await port.resume();
  assert.strictEqual(connects, 1, 'liaison vivante : on n’y touche pas');
  // Annoncée connectée, mais ne répond plus
  dead = true;
  await port.resume();
  assert.strictEqual(connects, 2);
  assert.strictEqual(port.state, 'connected');
  // Coupure signalée après le retour, et deux premiers essais sans réponse
  hang = 2;
  gatt.connected = false;
  drop();
  assert.strictEqual(port.state, 'disconnected');
  await new Promise((r) => setTimeout(r, 200));
  assert.strictEqual(connects, 5);
  assert.strictEqual(port.state, 'connected');
  assert.ok(!port.reconnecting);
});

test('import : un .mid n’est jamais pris pour un enregistrement audio', () => {
  for (const type of ['audio/mid', 'audio/midi', 'audio/x-midi', 'audio/x-mid', 'audio/sp-midi', '']) {
    assert.ok(!isAudioFile({ name: 'a.mid', type }), type);
  }
  assert.ok(isAudioFile({ name: 'a.mp3', type: 'audio/mpeg' }));
  const buf = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0)).buffer;
  assert.ok(isMidi(buf('MThd....')) && isMidi(buf('RIFF....RMIDdata')));
  assert.ok(!isMidi(buf('RIFF....WAVEfmt ')) && !isMidi(buf('')));
});

test('sections : découpage, anacrouse, fin courte et synchronisation', () => {
  const spans = (...a) => splitSections(...a).map((s) => [s.from, s.to]);
  assert.deepStrictEqual(spans(1, 16, 4), [[1, 4], [5, 8], [9, 12], [13, 16]]);
  assert.deepStrictEqual(spans(0, 8, 4), [[0, 4], [5, 8]], 'anacrouse avec la première section');
  assert.deepStrictEqual(spans(1, 9, 4), [[1, 4], [5, 9]], 'mesure seule rattachée');
  assert.deepStrictEqual(spans(1, 10, 4), [[1, 4], [5, 8], [9, 10]]);
  assert.deepStrictEqual(spans(1, 1, 8), [[1, 1]]);
  assert.strictEqual(makeSection('x', 5, 4, 1, 8), null);
  assert.strictEqual(makeSection('x', 1, 9, 1, 8), null);
  assert.strictEqual(makeSection('x', NaN, 4, 1, 8), null);
  assert.deepStrictEqual(makeSection(' Refrain ', 2, 4, 1, 8), { name: 'Refrain', from: 2, to: 4 });
  assert.strictEqual(sectionLabel({ from: 3, to: 3 }), 'mesure 3');
  const t = sectionTimes({ from: 2, to: 3 }, (n) => ({ a: (n - 1) * 2, b: n * 2 }));
  assert.ok(Math.abs(t.a - 1.95) < 1e-9 && Math.abs(t.b - 5.98) < 1e-9);
  const mine = { id: 'a', sections: [1], sectionsAt: 10, lastPlayed: 99 };
  assert.deepStrictEqual(mergeEntry(mine, { id: 'a', sections: [2], sectionsAt: 20 }).sections, [2]);
  assert.deepStrictEqual(mergeEntry(mine, { id: 'a', lastPlayed: 100 }).sections, [1]);
});

test('Appli mobile : piano relié par le système du téléphone', async () => {
  const listeners = {};
  const sent = [];
  globalThis.Capacitor = {
    isNativePlatform: () => true,
    Plugins: {
      Piano: {
        addListener: async (name, fn) => (listeners[name] = fn),
        connect: async () => ({ ports: [], reconnecting: false }),
        send: async (m) => sent.push(m),
      },
    },
  };
  let mod;
  try {
    mod = await import('../js/native.js?appli');
  } finally {
    delete globalThis.Capacitor;
  }
  assert.ok(mod.native);
  assert.deepStrictEqual(mod.splitMessages([0x90, 60, 80, 0xc0, 5, 0x80, 60, 0]), [[0x90, 60, 80], [0xc0, 5], [0x80, 60, 0]]);

  const got = [];
  const midi = new mod.NativeMidi(() => {
    for (const p of midi.ports) p.onmidimessage = (e) => got.push([p.id, ...e.data]);
  });
  await midi.connect();
  listeners.ports({ ports: [{ id: 'usb:1', name: 'CLP-825' }], reconnecting: false });
  const [port] = midi.ports;
  listeners.midi({ id: 'usb:1', data: [0x90, 60, 80, 0x90, 64, 81, 0x80, 60, 0] });
  listeners.midi({ id: 'inconnu', data: [0x90, 1, 1] });
  assert.deepStrictEqual(got, [['usb:1', 0x90, 60, 80], ['usb:1', 0x90, 64, 81], ['usb:1', 0x80, 60, 0]]);

  // Un accord part en un seul envoi, puis le suivant part bien à son tour
  port.send([0x90, 60, 70]);
  port.send([0x90, 64, 70]);
  await Promise.resolve();
  port.send([0x80, 60, 0]);
  await Promise.resolve();
  assert.deepStrictEqual(sent, [{ id: 'usb:1', data: [0x90, 60, 70, 0x90, 64, 70] }, { id: 'usb:1', data: [0x80, 60, 0] }]);

  // Coupure : la note encore tenue est relâchée et le port disparaît
  got.length = 0;
  listeners.ports({ ports: [], reconnecting: true });
  assert.deepStrictEqual(got, [['usb:1', 0x80, 64, 0]]);
  assert.ok(port.state === 'disconnected' && midi.reconnecting && !midi.ports.length);
});

test('Partition : place réservée aux notes très graves ou très aiguës, des deux côtés', () => {
  const chord = (step, stem, beat = 0) => ({ kind: 'chord', beat, stem, value: {}, heads: [{ step, note: {} }] });
  const reach = (treble, bass, ...range) => staffReach({ staffs: { treble, bass } }, 10, ...range);
  // Do1 en clé de fa (step 7) : 5,5 interlignes sous la portée
  assert.ok(reach([], [chord(7, 'up')]).below >= 6);
  // Do7 en clé de sol (step 49), hampe vers le bas puis vers le haut
  assert.ok(reach([chord(49, 'down')], []).above >= 6);
  assert.ok(reach([chord(49, 'up')], []).above >= 9);
  // Main gauche montée au-dessus de la portée de sol, toujours écrite en clé de fa
  assert.ok(reach([], [chord(49, 'down')]).above >= 0.5);
  // Doigté sous une note grave
  const low = chord(16, 'up');
  low.heads[0].note = { finger: 5 };
  assert.ok(reach([], [low]).below > reach([], [chord(16, 'up')]).below);
  // Seules les notes de la ligne comptent
  const two = [chord(20, 'up', 0), chord(5, 'up', 4)];
  assert.ok(reach([], two, 0, 4).below <= 0.6 && reach([], two, 4, 8).below > 6);
});

test('Accompagnement : le piano choisi est retenu et repris dès qu’il est connecté', () => {
  const port = (id, name) => ({ id, name, state: 'connected' });
  const connection = (...outs) => {
    const m = new MidiConnection({ onNoteOn() {}, onNoteOff() {}, onChange() {} });
    m.access = { inputs: new Map(), outputs: new Map(outs.map((o) => [o.id, o])) };
    return m;
  };
  const synth = port('0', 'Microsoft GS Wavetable Synth');
  const piano = port('1', 'CLP-825 MIDI (Bluetooth MIDI OUT)');
  const m = connection(synth, piano);
  assert.strictEqual(m.bestOutput, null, 'son intégré par défaut');
  assert.strictEqual(m.chooseOutput('1'), piano.name);
  assert.strictEqual(m.bestOutput, piano);
  // Piano éteint : son intégré ; rallumé : de nouveau le piano
  piano.state = 'disconnected';
  assert.strictEqual(m.bestOutput, null);
  m.setOutput(undefined);
  piano.state = 'connected';
  assert.strictEqual(m.bestOutput, piano);
  // Appli rouverte, même piano relié autrement ; un autre appareil n'est jamais pris à sa place
  const direct = port('ble:x', 'CLP-825 MIDI (Bluetooth)');
  const again = connection(synth, direct);
  again.wanted = piano.name;
  assert.strictEqual(again.bestOutput, direct);
  const other = connection(synth);
  other.wanted = piano.name;
  assert.strictEqual(other.bestOutput, null);
  // Retour au son intégré : le piano n'est plus repris
  assert.strictEqual(m.chooseOutput(''), '');
  assert.strictEqual(m.bestOutput, null);
});

// --- Position des mains ---
const line = (midis, hand) => midis.map((midi, i) => ({ midi, hand, start: i * 0.3, end: i * 0.3 + 0.28 }));
const fingersOf = (notes, hand) => (planHand(notes, hand), notes.map((n) => n.autoFinger).join(''));
test('Mains : gammes et accords usuels', () => {
  const up = [60, 62, 64, 65, 67, 69, 71, 72];
  assert.strictEqual(fingersOf(line(up, 'R'), 'R'), '12312345');
  assert.strictEqual(fingersOf(line([...up].reverse(), 'R'), 'R'), '54321321');
  assert.strictEqual(fingersOf(line(up.map((m) => m - 12), 'L'), 'L'), '54321321');
  assert.strictEqual(fingersOf(line([60, 62, 64, 65, 67], 'R'), 'R'), '12345');
  const chord = (midis, hand) => midis.map((midi) => ({ midi, hand, start: 0, end: 1 }));
  assert.strictEqual(fingersOf(chord([60, 64, 67], 'R'), 'R'), '135');
  assert.strictEqual(fingersOf(chord([48, 52, 55], 'L'), 'L'), '531');
  assert.strictEqual(fingersOf(chord([60, 72], 'R'), 'R'), '15');
});
test('Mains : doigtés écrits respectés, note tenue gardée par le même doigt', () => {
  const notes = line([60, 62, 64, 65, 67], 'R');
  notes[2].finger = 2;
  planHand(notes, 'R');
  assert.strictEqual(notes[2].autoFinger, 2);
  assert.strictEqual(notes[2].finger, 2);
  assert.strictEqual(notes[0].finger, undefined);
  const held = [{ midi: 60, hand: 'R', start: 0, end: 2 }, ...[64, 65, 67].map((midi, i) => ({ midi, hand: 'R', start: 0.5 + i * 0.5, end: 0.9 + i * 0.5 }))];
  const slices = planHand(held, 'R');
  for (const s of slices) assert.strictEqual(s.fingers[s.keys.indexOf(60)], held[0].autoFinger);
});
test('Mains : proches des doigtés écrits du catalogue', () => {
  let ok = 0;
  let total = 0;
  for (const c of CATALOG.filter((x) => !x.file)) {
    const parts = catalogParts(c.id);
    const song = buildSong(c.title, parts, guessAssignment(parts));
    const written = song.notes.map((n) => n.finger);
    for (const n of song.notes) delete n.finger;
    planSong(song.notes);
    song.notes.forEach((n, i) => {
      if (!written[i]) return;
      total++;
      if (n.autoFinger === written[i]) ok++;
    });
  }
  assert.ok(total > 900 && ok / total > 0.75, `${ok}/${total}`);
});
test('Mains : pose complète, en place quand la note arrive', () => {
  const plan = planSong(line([60, 62, 64, 65, 67, 69, 71, 72], 'R'));
  assert.strictEqual(handAt(plan.L, 0), null);
  for (const p of plan.R) {
    const s = handAt(plan.R, p.time);
    assert.ok(s.tips.slice(1).every(Number.isFinite));
    for (const f of p.playing.keys()) assert.ok(Math.abs(s.tips[f] - p.tips[f]) < 1e-9 && s.press[f] === 1);
    assert.deepStrictEqual([...s.playing.keys()], [...p.playing.keys()]);
  }
  // Accords de plus de cinq notes et notes simultanées en double : pas d'erreur
  const big = [48, 50, 52, 55, 57, 60, 60].map((midi) => ({ midi, hand: 'L', start: 0, end: 1 }));
  assert.strictEqual(planSong(big).L.length, 1);
});

test('Mains : posture 3D continue, doigts sur leurs touches', () => {
  const glb = readFileSync(new URL('../models/main.glb', import.meta.url));
  const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)));
  const rig = makeRig(json.skins[0].joints.map((j) => json.nodes[j].translation).map((v) => [-v[2], -v[1], -v[0]]));
  let prev = null;
  // De la position serrée (5 touches) à l'octave, par petits pas
  for (let i = 0; i <= 400; i++) {
    const k = i / 400;
    const want = [null];
    for (let f = 1; f <= 5; f++) want.push([0.3 + (5 - f) * KEY * (1 + 0.75 * k), 0.04 + (f > 1 ? 0.02 : 0), 0.01]);
    const { bones, wrist, tips } = solveHand(rig, want, [0, 0, k, k, k, 0], 0.5);
    assert.ok(bones.flat().every(Number.isFinite));
    for (const f of [1, 5]) assert.ok(Math.hypot(...tips[f].map((v, c) => v - want[f][c])) < 0.004, `doigt ${f} à ${Math.round(k * 100)} %`);
    if (prev) assert.ok(Math.hypot(...wrist.map((v, c) => v - prev[c])) < 0.002, `saut du poignet à ${Math.round(k * 100)} %`);
    prev = wrist;
  }
});

test('Mains : le poignet glisse sans saccade, même quand la main passe par-dessus le pouce', () => {
  const glb = readFileSync(new URL('../models/main.glb', import.meta.url));
  const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)));
  const rig = makeRig(json.skins[0].joints.map((j) => json.nodes[j].translation).map((v) => [-v[2], -v[1], -v[0]]));
  // Arpège rapide sur deux octaves : chaque note est tenue un peu sur la suivante
  const up = [39, 46, 51, 55, 58, 63, 58, 55, 51, 46];
  const notes = [...up, ...up, ...up].flatMap((midi, i) => [
    { midi, hand: 'L', start: i * 0.2, end: i * 0.2 + 0.28 },
    { midi: midi + 24, hand: 'R', start: i * 0.2, end: i * 0.2 + 0.28 },
  ]);
  const plan = planSong(notes);
  const seen = { L: [], R: [] };
  for (let i = 0; i < 360; i++) {
    const frame = handFrame(plan, i / 60, 6.2 * KEY, rig);
    for (const hand of ['L', 'R']) seen[hand].push(frame[hand].pose);
  }
  for (const [hand, p] of Object.entries(seen)) {
    for (let i = 2; i < p.length; i++) {
      const jerk = (k) => Math.abs(p[i][k] - 2 * p[i - 1][k] + p[i - 2][k]);
      assert.ok(Math.hypot(jerk('x'), jerk('y')) < 0.12 * KEY, `${hand} : saut du poignet à ${(i / 60).toFixed(2)} s`);
      assert.ok(jerk('yaw') < 0.01, `${hand} : pivot brusque à ${(i / 60).toFixed(2)} s`);
    }
  }
  // Aucun doigt tordu de côté ni téléporté, et la touche jouée est bien sous le doigt
  const before = {};
  let far = 0;
  let count = 0;
  for (let i = 0; i < 360; i++) {
    const frame = handFrame(plan, i / 60, 6.2 * KEY, rig);
    for (const [hand, { state, want, pose }] of Object.entries(frame)) {
      const s = hand === 'R' ? -1 : 1;
      const { tips, bones } = solveHand(rig, want.map((p) => p && [p[0] * s, p[1], p[2]]), state.free, 0.5 * s, { pose });
      const m = bones[24]; // poignet
      for (let f = 2; f <= 5; f++) {
        const a = rig.fingers[f].a;
        const d = [0, 1].map((r) => tips[f][r] - (m[r * 4] * a[0] + m[r * 4 + 1] * a[1] + m[r * 4 + 2] * a[2] + m[r * 4 + 3]));
        const side = Math.atan2(d[1], d[0]) - pose.yaw - rig.fingers[f].az;
        assert.ok(Math.abs(side) < 1, `${hand} : doigt ${f} tordu à ${(i / 60).toFixed(2)} s`);
        const old = before[hand + f];
        if (old) assert.ok(Math.hypot(tips[f][0] - old[0], tips[f][1] - old[1]) < 1.5 * KEY, `${hand} : doigt ${f} téléporté à ${(i / 60).toFixed(2)} s`);
        before[hand + f] = tips[f];
      }
      for (const f of state.playing.keys()) {
        count++;
        if (Math.hypot(tips[f][0] - want[f][0] * s, tips[f][1] - want[f][1]) > 0.6 * KEY) far++;
      }
    }
  }
  assert.ok(far < 0.06 * count, `${far} touches manquées sur ${count}`);
  // Même place en avançant dans le morceau ou en y sautant directement
  const direct = handFrame(planSong(notes), 3.3, 6.2 * KEY, rig).L.pose;
  assert.ok(Math.abs(direct.x - seen.L[198].x) < 1e-9);
  assert.deepStrictEqual(Object.keys(handFrame(plan, 1, 6.2 * KEY)), ['L', 'R']); // modèle 3D pas encore chargé
});

test('Mains : un doigt garde sa longueur, sans se replier ni s’étirer d’une touche à l’autre', () => {
  const glb = readFileSync(new URL('../models/main.glb', import.meta.url));
  const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)));
  const rig = makeRig(json.skins[0].joints.map((j) => json.nodes[j].translation).map((v) => [-v[2], -v[1], -v[0]]));
  // Blanches et noires mêlées, main gauche
  const notes = [42, 49, 54, 57, 54, 49, 45, 52, 57, 61, 57, 52, 44, 47, 52, 56].map((midi, i) => ({ midi, hand: 'L', start: i * 0.25, end: i * 0.25 + 0.3 }));
  const plan = planSong(notes);
  const seen = [];
  for (let i = 0; i < 240; i++) {
    const { state, want, pose } = handFrame(plan, i / 60, 5.2 * KEY, rig).L;
    const { tips, bones } = solveHand(rig, want, state.free, 0.5, { black: state.depth, pose });
    const m = bones[24];
    for (let f = 2; f <= 5; f++) {
      const a = rig.fingers[f].a;
      const d = [0, 1].map((r) => tips[f][r] - (m[r * 4] * a[0] + m[r * 4 + 1] * a[1] + m[r * 4 + 2] * a[2] + m[r * 4 + 3]));
      seen.push(Math.hypot(...d) / rig.fingers[f].reach); // longueur vue de dessus
    }
  }
  seen.sort((a, b) => a - b);
  const at = (p) => seen[Math.floor(seen.length * p)];
  assert.ok(at(0.05) > 0.55, `doigts trop repliés : ${at(0.05).toFixed(2)}`);
  assert.ok(at(0.5) > 0.72 && at(0.5) < 0.9, `longueur habituelle : ${at(0.5).toFixed(2)}`);
  assert.ok(at(0.99) < 0.97, `doigts trop étirés : ${at(0.99).toFixed(2)}`);
});

test('Mains : le pouce se déplie sans se téléporter, et la main ne sursaute pas', () => {
  const glb = readFileSync(new URL('../models/main.glb', import.meta.url));
  const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)));
  const rig = makeRig(json.skins[0].joints.map((j) => json.nodes[j].translation).map((v) => [-v[2], -v[1], -v[0]]));
  // Arpèges rapides avec passage du pouce, les deux mains proches l'une de l'autre
  const up = [45, 49, 52, 57, 61, 64, 69, 64, 61, 57, 52, 49];
  const notes = [...up, ...up].flatMap((midi, i) => [
    { midi, hand: 'L', start: i * 0.15, end: i * 0.15 + 0.2 },
    { midi: midi + 12, hand: 'R', start: i * 0.15, end: i * 0.15 + 0.2 },
  ]);
  const plan = planSong(notes);
  const before = {};
  for (let i = 0; i < 240; i++) {
    const frame = handFrame(plan, i / 60, 5.2 * KEY, rig);
    for (const [hand, { state, want, pose }] of Object.entries(frame)) {
      const s = hand === 'R' ? -1 : 1;
      const { tips } = solveHand(rig, want.map((p) => p && [p[0] * s, p[1], p[2]]), state.free, 0.5 * s, { black: state.depth, pose });
      const tip = [...localTips(tips, pose)[1].slice(0, 2), tips[1][2]];
      const old = before[hand];
      if (old) {
        const move = Math.hypot(...tip.map((v, c) => v - old.tip[c])) / KEY;
        assert.ok(move < 0.6, `${hand} : pouce téléporté de ${move.toFixed(2)} touche à ${(i / 60).toFixed(2)} s`);
        assert.ok(Math.abs(pose.z - old.z) < 0.0025, `${hand} : main qui sursaute à ${(i / 60).toFixed(2)} s`);
      }
      before[hand] = { tip, z: pose.z };
    }
  }
});

test('Mains : les doigts voisins ne se chevauchent pas', () => {
  const glb = readFileSync(new URL('../models/main.glb', import.meta.url));
  const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)));
  const rig = makeRig(json.skins[0].joints.map((j) => json.nodes[j].translation).map((v) => [-v[2], -v[1], -v[0]]));
  const chords = [[53, 56], [54, 57, 61], [48, 49], [51, 58, 63], [48, 52, 55, 60], [50], [56, 63]];
  for (const midis of chords) {
    const plan = planSong(midis.map((midi) => ({ midi, hand: 'L', start: 0, end: 1 })));
    const s = handAt(plan.L, 0.1);
    const want = [null];
    for (let f = 1; f <= 5; f++) want.push([s.tips[f] * KEY, 0.12 * (1 - (f > 1 ? 0.75 : 0.93) * (1 - s.depth[f]) - 0.45 * s.depth[f]), 0.0105 + 0.011 * s.depth[f]]);
    const { tips } = solveHand(rig, want, s.free, 31 * KEY, { black: s.depth });
    for (let f = 2; f < 5; f++) assert.ok(Math.hypot(tips[f][0] - tips[f + 1][0], tips[f][1] - tips[f + 1][1]) > 0.0115, `${midis} : doigts ${f} et ${f + 1}`);
  }
});

// --- Version simplifiée ---
test('Simplifier : seulement des notes du morceau, à leur place, une mesure jouée jamais vidée', () => {
  for (const c of CATALOG) {
    let src;
    if (c.file) {
      const b = readFileSync(new URL(`../${c.file}`, import.meta.url));
      src = parseMidi(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
    } else src = { parts: catalogParts(c.id), meta: catalogMeta(c.id) };
    const song = buildSong(c.title, src.parts, guessAssignment(src.parts));
    const before = JSON.stringify(song.notes);
    const keys = new Set(song.notes.map(fingerKey));
    for (const level of [1, 2, 3]) {
      const s = simplifySong(song, src.meta, level);
      assert.ok(s.notes.length && s.kept <= s.full, c.title);
      for (const n of s.notes) assert.ok(keys.has(fingerKey(n)) && n.end > n.start && n.end <= song.duration + 0.06, `${c.title} ${level}`);
      for (const hand of ['R', 'L']) {
        const groups = new Map();
        for (const n of s.notes.filter((x) => x.hand === hand)) groups.set(n.start, (groups.get(n.start) || 0) + 1);
        assert.ok(Math.max(0, ...groups.values()) <= (level === 1 ? 2 : 1), `${c.title} ${level} ${hand}`);
        if (song.notes.some((n) => n.hand === hand)) assert.ok(groups.size, `${c.title} : main ${hand} vide`);
      }
      buildScore(s, src.meta);
    }
    assert.strictEqual(JSON.stringify(song.notes), before, 'l’original ne change pas');
  }
});

// --- Écoute par le micro (piano de synthèse : partiels qui s'éteignent) ---
const RATE = 48000;
function pianoSound(notes, seconds) {
  const x = new Float32Array(Math.round(seconds * RATE));
  let seed = 3;
  for (let i = 0; i < x.length; i++) x[i] = (((seed = (seed * 48271) % 2147483647) / 2147483647) - 0.5) * 0.002;
  for (const [midi, t, d] of notes) {
    const f0 = 440 * 2 ** ((midi - 69) / 12);
    for (let h = 1; h <= 10 && f0 * h < 9000; h++) {
      const w = (2 * Math.PI * f0 * h * Math.sqrt(1 + 0.0004 * h * h)) / RATE;
      for (let i = 0; i < d * RATE; i++) {
        const s = i / RATE;
        x[Math.round(t * RATE) + i] += 0.12 * h ** -1.1 * Math.min(1, s / 0.003) * Math.exp(-s * (1.5 + h * 0.6)) * Math.min(1, (d - s) / 0.05) * Math.sin(w * i + h);
      }
    }
  }
  return x;
}
function hear(notes, seconds, expected = () => []) {
  const heard = [];
  const off = [];
  let t = 0;
  const ear = new PianoEar({
    sampleRate: RATE,
    context: () => ({ expected: new Set(expected(heard)), app: new Set() }),
    onNoteOn: (midi, v, late) => heard.push({ midi, at: t - late }),
    onNoteOff: (midi) => off.push(midi),
  });
  const x = pianoSound(notes, seconds);
  for (let i = 0; i < x.length; i += 1024) {
    t = (i + 1024) / RATE;
    ear.push(x.subarray(i, i + 1024));
  }
  return { heard, off };
}
test('Micro : mélodie attendue reconnue, au bon moment, puis relâchée', () => {
  const tune = [60, 62, 64, 64, 67, 72];
  const { heard, off } = hear(tune.map((m, i) => [m, 0.5 + i * 0.5, 0.45]), 4.5, (h) => tune.slice(h.length, h.length + 1));
  assert.deepStrictEqual(heard.map((n) => n.midi), tune);
  heard.forEach((n, i) => assert.ok(Math.abs(n.at - (0.5 + i * 0.5)) < 0.06, `${n.at}`));
  assert.strictEqual(off.length, tune.length);
});
test('Micro : accord attendu, fausse note, silence', () => {
  const chord = [48, 60, 64, 67];
  const left = (h) => chord.filter((m) => !h.some((n) => n.midi === m));
  assert.deepStrictEqual(hear(chord.map((m) => [m, 0.5, 1]), 2, left).heard.map((n) => n.midi).sort(), chord);
  // Do attendu, do dièse ou do grave joué : jamais accepté
  for (const wrong of [61, 48, 59]) assert.ok(!hear([[wrong, 0.5, 1]], 2, () => [60]).heard.some((n) => n.midi === 60), `${wrong}`);
  assert.strictEqual(hear([], 3, () => [60]).heard.length, 0);
});
test('Joueur : retard du micro compensé en rythme', () => {
  const p = new Player({ onNoteOn() {}, onNoteOff() {} });
  p.load(buildSong('t', [{ notes: [{ midi: 60, velocity: 80, start: 1, end: 1.5 }], program: 0 }], ['R']));
  p.setMode('rhythm');
  p.inputLag = 0.25;
  p.seek(0.9);
  p.play();
  for (let i = 0; i < 38; i++) p.update(0.01); // 1,28 s : la fenêtre normale est passée
  assert.strictEqual(p.userNoteOn(60, 0.25), 'good');
  assert.strictEqual(p.lastHit.quality, 'perfect');
});
test('Glisser : position bornée au morceau et à la boucle', () => {
  assert.strictEqual(clampTime(12.3, 0, 60), 12.3);
  assert.strictEqual(clampTime(-5, -2, 60), -2);
  assert.strictEqual(clampTime(70, 0, 60), 60);
  assert.strictEqual(clampTime(3, 0, 60, { a: 8, b: 16 }), 8);
  assert.strictEqual(clampTime(30, 0, 60, { a: 8, b: 16 }), 15.9);
});

test('Gestes : pincement et choix des mesures à répéter', () => {
  assert.strictEqual(pinchValue(3, 0.5, 1.5, 6), 1.5);
  assert.strictEqual(pinchValue(3, 4, 1.5, 6), 6);
  assert.strictEqual(pinchValue(2, 1.5, 1.5, 6), 3);
  assert.strictEqual(nearest([0.8, 1, 1.25, 1.5], 1.3), 1.25);
  assert.strictEqual(nearest([0.8, 1, 1.25, 1.5], 9), 1.5);
  assert.deepStrictEqual(barSpan(3, 5, 1, 20), { from: 3, to: 5 });
  assert.deepStrictEqual(barSpan(5, 3, 1, 20), { from: 3, to: 5 }); // en glissant vers l'arrière
  assert.deepStrictEqual(barSpan(18, 40, 1, 20), { from: 18, to: 20 });
});

test('Double toucher : saut de 10 s, série, glissement et boucle', () => {
  const s = new SkipTaps();
  const tap = (x, t, time, y = 100) => {
    const r = s.down(1, x, y, t, 1000, time);
    s.up(1, t + 60);
    return r;
  };
  assert.strictEqual(tap(100, 0, 30), null);
  assert.deepStrictEqual(tap(110, 200, 42), { dir: -1, from: 30 }); // le 1er toucher avait changé de mesure
  assert.deepStrictEqual(tap(105, 650, 20), { dir: -1, from: 20 }); // 3e toucher : encore 10 s
  assert.strictEqual(tap(900, 850, 10), null); // l'autre côté : nouvelle série
  assert.deepStrictEqual(tap(900, 1050, 10), { dir: 1, from: 10 });
  assert.strictEqual(tap(900, 5000, 10), null);
  assert.strictEqual(tap(900, 5600, 10), null); // trop lent
  assert.strictEqual(tap(700, 5800, 10), null); // trop loin
  s.reset();
  s.down(1, 100, 100, 0, 1000, 5);
  s.move(1, 100, 160);
  s.up(1, 80);
  assert.strictEqual(tap(100, 200, 5), null); // le premier était un glissement
  assert.strictEqual(skipTarget(30, -1, 0, 60), 20);
  assert.strictEqual(skipTarget(4, -1, -2, 60), -2);
  assert.strictEqual(skipTarget(55, 1, 0, 60), 60);
  assert.strictEqual(skipTarget(12, -1, 0, 60, { a: 8, b: 16 }), 8);
  assert.strictEqual(skipTarget(12, 1, 0, 60, { a: 8, b: 16 }), 15.9);
});

test('Traduction : aucun texte oublié, langue choisie, pluriels', () => {
  const r = spawnSync(process.execPath, ['--expose-internals', fileURLToPath(new URL('../tools/check-i18n.cjs', import.meta.url))], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.strictEqual(pickLang('', 'fr-CA'), 'fr');
  assert.strictEqual(pickLang('', 'de-DE'), 'en');
  assert.strictEqual(pickLang('fr', 'en-US'), 'fr');
  assert.strictEqual(pickLang('en', 'fr-FR'), 'en');
  const d = { '{0} morceau{1}': '{0} song{0#s}', '{0} pied': '{0} {0#foot|feet}', suite: 'next' };
  assert.strictEqual(translate(d, '{0} morceau{1}', [1, '']), '1 song');
  assert.strictEqual(translate(d, '{0} morceau{1}', [0, '']), '0 songs');
  assert.strictEqual(translate(d, '{0} pied', [2]), '2 feet');
  assert.strictEqual(translate(d, ' suite '), ' next ');
  assert.strictEqual(translate(d, 'Titre {0}', ['{1} $&']), 'Titre {1} $&');
});
test('Anglais : noms des notes, accords et leçons', () => {
  const code = `globalThis.TEST_LANG = 'en';
    const { recognizeChord } = await import('./js/chords.js');
    const { chordInfo, scaleInfo } = await import('./js/theory.js');
    const { readingName } = await import('./js/reading.js');
    const { ALL_LESSONS } = await import('./js/course.js');
    const { chordLabel, parseChord } = await import('./js/sheet.js');
    console.log(JSON.stringify([recognizeChord([64, 68, 71]).name, recognizeChord([64, 68, 71]).notes, recognizeChord([64, 67, 72]).symbol, chordInfo(6, -1, 'min').name,
      scaleInfo(4, 0).name, readingName({ step: 29, alter: 1 }), ALL_LESSONS[0].title, chordLabel(parseChord('Lam'))]));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', cwd: fileURLToPath(new URL('..', import.meta.url)) });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(JSON.parse(r.stdout), ['E major', ['E', 'G♯', 'B'], 'C/E', 'B♭ minor', 'G major', 'D♯', 'The C scale, right hand', 'Am']);
});

for (const [name, fn] of queue) {
  try {
    await fn();
    console.log('  ok  ', name);
  } catch (e) {
    failed++;
    console.log('  ÉCHEC', name, '\n       ', e.message);
  }
}
console.log(failed ? `\n${failed} test(s) en échec` : '\nTous les tests passent ✔');
process.exit(failed ? 1 : 0);
