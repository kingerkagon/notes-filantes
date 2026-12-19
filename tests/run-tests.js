// Tests sans dépendance : node tests/run-tests.js
import assert from 'assert';
import { parseMidi } from '../js/midi-file.js';
import { buildSong, guessAssignment, demoParts } from '../js/song.js';
import { Player } from '../js/player.js';

let failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log('  ok  ', name);
  } catch (e) {
    failed++;
    console.log('  ÉCHEC', name, '\n       ', e.message);
  }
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
  assert.deepStrictEqual(guessAssignment([parts[0]]), ['S']);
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

console.log(failed ? `\n${failed} test(s) en échec` : '\nTous les tests passent ✔');
process.exit(failed ? 1 : 0);
