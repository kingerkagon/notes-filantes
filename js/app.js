import { parseMidi } from './midi-file.js';
import { Library, DEMO_ID } from './library.js';
import { buildSong, guessAssignment, demoParts, demoMeta, ASSIGN_LABELS, INSTRUMENTS, defaultInstrument, applyFingers, fingerKey } from './song.js';
import { Player } from './player.js';
import { Renderer, noteName, HAND_COLORS } from './renderer.js';
import { setNaming, naming } from './names.js';
import { parseSheet, buildSheetSong, SHEET_STYLES, chordLabel } from './sheet.js';
import { readScorePdf } from './omr.js';
import { modelToSong } from './score-model.js';
import { HAND_PALETTE, DEFAULT_HANDS, BACKDROPS, applyHandColor, applyBackdrop } from './theme.js';
import { Effects } from './effects.js';
import { planSong } from './fingering.js';
import { simplifySong, SIMPLE_LEVELS } from './simplify.js';
import { handLook } from './hands.js';
import { SKINS } from './hand-gl.js';
import { CATALOG, LEVELS, catalogParts, catalogMeta, loadCatalogFile } from './catalog.js';
import { buildScore } from './score.js';
import { ScoreView, PageView } from './score-view.js';
import { ReadingTrainer, READING_LEVELS, readingName } from './reading.js';
import { ReadingView } from './reading-view.js';
import { LETTERS } from './score.js';
import { generateSight, SIGHT_LEVELS } from './sight.js';
import { Progress, STREAK_MIN_SECONDS } from './progress.js';
import { PulseGrid, TempoRamp } from './metronome.js';
import { makeBackup, readBackup, mergeEntry, mergeLocal, DELETED_KEY, mergeDeleted, isDeleted } from './backup.js';
import { Cloud, parseRecovery } from './cloud.js';
import { fixNote, noteValue, carryFingers, mergeErrors, hardestBars } from './score-fix.js';

// Correction de la partition et carte des erreurs (état utilisé dès le chargement d'un morceau)
const fix = { on: false, sel: null, adding: false, undo: [], reloading: false, dot: false };
const heat = { on: false, notes: null, bars: null, worst: null };
let sessionErrors = new Map(); // note du morceau → erreurs pendant cette séance
import { parseMusicXml, unzipMxl, isZip, isMidi, looksLikeMusicXml } from './musicxml.js';
import { DYN, DYN_LEVELS, DynamicsTrainer, judgeDynamic, songHasDynamics, velocityLevel } from './dynamics.js';
import { EarTrainer, EAR_LEVELS, EAR_MODES } from './ear.js';
import { TheoryTrainer, THEORY_LEVELS } from './theory.js';
import { COURSE, ALL_LESSONS, CourseState } from './course.js';
import { transcribe, isAudioFile } from './transcribe.js';
import { compareTake, reviewNotes, timingAdvice } from './compare.js';
import { recognizeChord, ACCOMP_PIECES, ACCOMP_LEVELS, buildAccompaniment } from './chords.js';
import { NoteEditor } from './editor.js';
import { Backing, STYLES, SCALES, KEY_NAMES, IMPROV_TIPS, scaleMarks } from './improv.js';
import { analyseTiming, buildTimingMeta, beatsFromMeta, bpmOf, detectKey, doubleBeats, halveBeats } from './tempo.js';
import { beatAt, secAt, defaultMeta } from './score.js';
import { splitSections, makeSection, sortSections, sectionLabel, sectionTimes } from './sections.js';
import { writeMidi } from './midi-writer.js';
import { Recorder } from './recorder.js';
import { Synth } from './synth.js';
import { MidiConnection, ComputerKeyboard } from './inputs.js';
import { MicInput } from './mic.js';
import { doubtPassages } from './hand-split.js';
import { SkipTaps, SKIP_SECONDS, skipTarget, clampTime, pinchValue, nearest, barSpan } from './skip-taps.js';
import { native, nativeDebug, keepAwake, saveNative, shareNative, onSharedFiles, onBack } from './native.js';
import { tr, translatePage, lang, locale, decimal, savedLang, pickLang, LANG_KEY } from './i18n.js';

translatePage(); // avant tout le reste : l'appli lit et complète ensuite cette page
document.documentElement.classList.remove('lang-wait');

const $ = (id) => document.getElementById(id);

const synth = new Synth();
const renderer = new Renderer($('canvas'));
const effects = new Effects();
const pressed = new Map(); // touches enfoncées par l'utilisateur : midi -> 'good' | 'wrong' | 'free'
const auto = new Map(); // touches jouées par l'appli : midi -> main
const autoCount = new Map();
const userInst = new Map(); // instrument de chaque note jouée sans le piano (pour l'arrêter avec le même)

// --- Sortie du son (synthé intégré ou piano via MIDI) ---
const ownSounds = new Map(); // notes que l'appli vient de faire entendre (le micro les entend aussi)
function soundOn(midi, velocity) {
  ownSounds.set(midi, performance.now());
  if (midi_.output) midi_.send([0x90, midi, velocity]);
  else synth.noteOn(midi, velocity);
}
function soundOff(midi) {
  if (midi_.output) midi_.send([0x80, midi, 0]);
  else synth.noteOff(midi);
}

// Accompagnement : instrument et volume propres à chaque piste du morceau.
// Sur le piano (MIDI), une piste au son de piano reste sur le canal 1 ; les autres instruments
// passent sur leur propre canal avec un changement de programme General MIDI.
const MIDI_CHANNELS = [1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15]; // canal 10 (batterie) évité
const sentPrograms = { output: null, map: new Map() };
const trackOf = (n) => player.song?.tracks?.[n.part] || null;
function trackSoundOn(n) {
  const track = trackOf(n);
  const volume = track ? track.volume : 1;
  if (volume <= 0) return;
  const instrument = track?.instrument || 'piano';
  const velocity = Math.max(1, Math.min(127, Math.round(n.velocity * (midi_.output ? volume : 1))));
  if (!midi_.output) {
    synth.noteOn(n.midi, velocity, instrument, volume);
    return;
  }
  if (instrument === 'piano') {
    midi_.send([0x90, n.midi, velocity]);
    return;
  }
  const ch = MIDI_CHANNELS[(n.part || 0) % MIDI_CHANNELS.length];
  if (sentPrograms.output !== midi_.output) {
    sentPrograms.output = midi_.output;
    sentPrograms.map.clear();
  }
  const program = INSTRUMENTS[instrument]?.program ?? 0;
  if (sentPrograms.map.get(ch) !== program) {
    midi_.send([0xc0 | ch, program]);
    sentPrograms.map.set(ch, program);
  }
  midi_.send([0x90 | ch, n.midi, velocity]);
}
function trackSoundOff(n) {
  const track = trackOf(n);
  if (track && track.volume <= 0) return;
  const instrument = track?.instrument || 'piano';
  if (!midi_.output) synth.noteOff(n.midi, false, instrument);
  else if (instrument === 'piano') midi_.send([0x80, n.midi, 0]);
  else midi_.send([0x80 | MIDI_CHANNELS[(n.part || 0) % MIDI_CHANNELS.length], n.midi, 0]);
}

const player = new Player({
  onNoteOn(n) {
    trackSoundOn(n);
    ownSounds.set(n.midi, performance.now());
    auto.set(n.midi, n.hand);
    autoCount.set(n.midi, (autoCount.get(n.midi) || 0) + 1);
  },
  onNoteOff(n) {
    const c = (autoCount.get(n.midi) || 1) - 1;
    if (c <= 0) {
      autoCount.delete(n.midi);
      auto.delete(n.midi);
      trackSoundOff(n);
    } else autoCount.set(n.midi, c);
  },
  onEnd(stats) {
    releaseWakeLock();
    updatePlayButton();
    showEnd(stats);
  },
  onLoop(pass) {
    captureTake(player.loop.b);
    updateStats();
    if (ramp.on && player.mode !== 'listen') rampStep(pass.clean, tr('tour'));
    else if (pass.clean) toast(tr('Tour sans faute ! 👏'));
  },
});

// --- Notes jouées par l'utilisateur ---
let lastInputAt = -Infinity; // dernière note jouée (pour compter le temps de pratique)
// mic : note reconnue par le micro, late = retard de cette reconnaissance (s)
function userNoteOn(midi, velocity, fromPiano, { mic: heard = false, late = 0 } = {}) {
  lastInputAt = performance.now();
  if (!fromPiano) {
    const inst = $('userInstrument').value || 'piano';
    userInst.set(midi, inst);
    synth.noteOn(midi, velocity, inst);
  }
  recorder.noteOn(midi, velocity, late);
  if (freePlay.on) freeNoteOn(midi, velocity);
  if (reading.trainer) {
    pressed.set(midi, reading.trainer.done ? 'free' : readingAnswer({ midi }) ? 'good' : 'wrong');
    return;
  }
  if (drill.trainer) {
    pressed.set(midi, drillNote(midi, velocity, fromPiano));
    return;
  }
  if (fix.on) {
    fixKey(midi);
    return;
  }
  takeNoteOn(midi, velocity, late);
  const result = player.userNoteOn(midi, late);
  pressed.set(midi, result);
  if (result === 'good') {
    progress.addNotes(1);
    onGoodNote(midi, player.lastHit);
    if (fromPiano && !heard && player.lastHit) judgeSongDynamic(player.lastHit.note, velocity);
  }
  else if (result === 'wrong') onWrongNote(midi);
  updateStats();
  updatePlayedChord();
}

// --- Effets spéciaux et combo ---
const QUALITY = {
  perfect: { label: tr('Parfait !'), color: 'rgba(255,214,10,1)', size: 24, power: 1.25, count: 36 },
  great: { label: tr('Super !'), color: 'rgba(100,210,255,1)', size: 20, power: 1, count: 26 },
  good: { label: tr('Bien'), color: 'rgba(48,209,88,1)', size: 17, power: 0.75, count: 16 },
};
const CELEBRATION_COLORS = ['rgba(255,214,10,1)', 'rgba(10,132,255,1)', 'rgba(255,128,40,1)', 'rgba(48,209,88,1)', 'rgba(191,90,242,1)'];
let combo = 0;
let bestCombo = 0;
const fxOn = () => $('fxToggle').checked;
$('lightLevel').addEventListener('input', (e) => (renderer.light = e.target.value / 100));
$('lightDim').addEventListener('change', (e) => (renderer.autoDim = e.target.checked));
$('fxLevel').addEventListener('input', (e) => (effects.level = e.target.value / 100));
$('fxToggle').addEventListener('change', () => ($('fxLevel').disabled = !fxOn()));

function onGoodNote(midi, hit) {
  combo++;
  bestCombo = Math.max(bestCombo, combo);
  updateCombo(true);
  if (!fxOn() || !hit) return;
  const k = renderer.keys.get(midi);
  if (!k) return;
  const x = k.x + k.w / 2;
  const y = renderer.kbTop;
  const q = QUALITY[hit.quality] || QUALITY.good;
  const color = (HAND_COLORS[hit.note.hand] || HAND_COLORS.A).glow;
  effects.burst(x, y, color, { count: q.count, power: q.power });
  effects.burst(x, y, 'rgba(255,255,255,1)', { count: 8, power: q.power * 0.7 });
  effects.ring(x, y, color, k.w * 1.4 + 34);
  effects.beam(x, k.w, color);
  if (hit.chordDone) effects.text(x, y - 34, q.label, q.color, q.size);

  const milestone = combo === 10 || combo === 25 || combo === 50 || (combo >= 100 && combo % 50 === 0);
  if (milestone) {
    effects.celebrate(renderer.w, renderer.kbTop, CELEBRATION_COLORS);
    effects.text(renderer.w / 2, renderer.kbTop * 0.5, tr`Combo ×${combo} !`, 'rgba(255,214,10,1)', 40);
  }
}

function onWrongNote(midi) {
  combo = 0;
  updateCombo(false);
  if (!fxOn()) return;
  const k = renderer.keys.get(midi);
  if (k) effects.burst(k.x + k.w / 2, renderer.kbTop, 'rgba(255,69,58,1)', { count: 8, power: 0.35 });
}

function updateCombo(pop) {
  const el = $('combo');
  $('comboN').textContent = combo;
  el.classList.toggle('show', combo >= 3 && player.mode !== 'listen');
  el.classList.toggle('hot', combo >= 25);
  if (pop && combo >= 3) {
    el.classList.remove('pop');
    void el.offsetWidth; // relance l'animation
    el.classList.add('pop');
  }
}

function resetCombo() {
  combo = 0;
  bestCombo = 0;
  updateCombo(false);
}
function userNoteOff(midi, fromPiano) {
  if (!fromPiano) {
    synth.noteOff(midi, false, userInst.get(midi) || 'piano');
    userInst.delete(midi);
  }
  recorder.noteOff(midi);
  takeNoteOff(midi);
  if (freePlay.on) freeNoteOff(midi);
  pressed.delete(midi);
  drill.trainer?.noteOff?.(midi);
  if (player.song?.sheet) updatePlayedChord();
}

const midi_ = new MidiConnection({
  onNoteOn: (m, v) => userNoteOn(m, v, true),
  onNoteOff: (m) => userNoteOff(m, true),
  onPedal: (down) => recorder.pedal(down),
  onChange: () => {
    updateMidiStatus();
    applyPianoVoice();
  },
  onProgram: (v) => pianoProgramChanged(v),
  onPedalCommand: (which, down) => pedalCommand(which, down),
});
// --- Micro : piano non connecté, écouté par le téléphone ---
function micExpected() {
  if (reading.trainer) return reading.trainer.current ? [reading.trainer.current.midi] : [];
  if (drill.trainer) return drill.busy || drill.trainer.done || drill.trainer.q?.input !== 'piano' ? [] : drill.trainer.hintKeys?.() || [];
  return player.expected().keys();
}
const mic = new MicInput({
  context() {
    const now = performance.now();
    for (const [m, t] of ownSounds) if (now - t > 550) ownSounds.delete(m);
    return { expected: new Set(micExpected()), app: new Set(ownSounds.keys()) };
  },
  onNoteOn(midi, velocity, late) {
    showHeard(midi);
    // L'appli joue elle-même : ce que le micro entend n'est pas votre jeu
    const playing = player.playing && player.mode === 'listen' && !reading.trainer && !drill.trainer;
    if (playing || improv.on || review || fix.on) return;
    userNoteOn(midi, velocity, true, { mic: true, late });
  },
  onNoteOff: (midi) => userNoteOff(midi, true),
  onChange: () => updateMic(),
});
let micWanted = false; // à rouvrir au retour dans l'appli
let heardTimer = 0;
function showHeard(midi) {
  $('micHeard').textContent = noteName(midi);
  clearTimeout(heardTimer);
  heardTimer = setTimeout(() => ($('micHeard').textContent = '–'), 1500);
}
async function setMic(on) {
  micWanted = on;
  if (!on) return mic.stop();
  try {
    await mic.start();
    if (!micWanted) mic.stop();
  } catch (e) {
    micWanted = false;
    toast(e.message);
  }
}
let micMeter = 0;
function updateMic() {
  player.inputLag = mic.on ? 0.25 : 0;
  $('micToggle').checked = mic.on;
  $('micBox').hidden = !mic.on;
  updateMidiStatus();
  clearInterval(micMeter);
  if (mic.on) micMeter = setInterval(() => ($('micLevel').style.width = `${Math.round(mic.level * 100)}%`), 80);
}
$('micToggle').disabled = !mic.supported;
$('micToggle').addEventListener('change', (e) => setMic(e.target.checked));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) mic.stop(); // jamais à l'écoute en arrière-plan
  else if (micWanted) setMic(true);
});

// Piano choisi pour l'accompagnement : propre à cet appareil, donc hors des sauvegardes
const OUTPUT_KEY = 'notes-filantes-output';
try {
  midi_.wanted = localStorage.getItem(OUTPUT_KEY) || '';
} catch {
  /* stockage indisponible */
}

const keyboard = new ComputerKeyboard({
  onNoteOn: (m, v) => userNoteOn(m, v, false),
  onNoteOff: (m) => userNoteOff(m, false),
});

// --- Écran tactile / souris sur le clavier dessiné ---
const pointers = new Map();
const canvas = $('canvas');
function pointerKey(e) {
  const r = canvas.getBoundingClientRect();
  return renderer.keyAt(e.clientX - r.left, e.clientY - r.top);
}
canvas.addEventListener('pointerdown', (e) => {
  if (fingerEdit.on && fingerPointerDown(e)) return;
  const m = pointerKey(e);
  if (m === null) return;
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, m);
  userNoteOn(m, 90, false);
});
canvas.addEventListener('pointermove', (e) => {
  if (fingerDrag && fingerDrag.id === e.pointerId) return fingerPointerMove(e);
  if (!pointers.has(e.pointerId)) return;
  const m = pointerKey(e);
  const prev = pointers.get(e.pointerId);
  if (m === prev) return;
  userNoteOff(prev, false);
  if (m === null) pointers.delete(e.pointerId);
  else {
    pointers.set(e.pointerId, m);
    userNoteOn(m, 90, false);
  }
});
const endPointer = (e) => {
  if (fingerDrag && fingerDrag.id === e.pointerId) return fingerPointerUp(e);
  const m = pointers.get(e.pointerId);
  if (m === undefined) return;
  pointers.delete(e.pointerId);
  userNoteOff(m, false);
};
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);

// --- Édition des doigtés : toucher une note, puis choisir 1 à 5 ---
const fingerEdit = { on: false, note: null };
let fingerDrag = null; // { id, y, t0, moved, note }
let fingerSaveTimer = 0;

function setFingerEdit(on) {
  if (on && (!player.song || !current)) {
    toast(tr('Ouvrez un morceau de la bibliothèque pour modifier ses doigtés.'));
    return;
  }
  fingerEdit.on = on;
  fingerEdit.note = null;
  if (on) {
    if (player.playing) togglePlay();
    if (view === 'score' || view === 'pages') setView('both', false);
    $('settingsDialog').open && $('settingsDialog').close();
  }
  document.body.classList.toggle('finger-edit', on);
  $('fingerBar').hidden = !on;
  $('btnFingerPill').classList.toggle('active', on);
  updateFingerBar();
}

function updateFingerBar() {
  const n = fingerEdit.note;
  for (const b of $('fingerDigits').querySelectorAll('button')) {
    b.disabled = !n;
    b.classList.toggle('active', !!n && +b.dataset.f === (n.finger || 0) && b.dataset.f !== '0');
  }
  if (n) $('fingerHint').textContent = tr`${noteName(n.midi)}, ${n.hand === 'L' ? tr('main gauche') : n.hand === 'R' ? tr('main droite') : tr('accompagnement')} : choisissez le doigt (clavier : touches 1 à 5, 0 pour effacer).`;
  else $('fingerHint').textContent = tr('Touchez une note, puis son doigté (1 = pouce). Glissez sur les notes pour avancer ou reculer.');
}

function selectFingerNote(n) {
  fingerEdit.note = n;
  updateFingerBar();
}

function setFinger(f) {
  const n = fingerEdit.note;
  if (!n || !current) return;
  if (f) n.finger = f;
  else delete n.finger;
  hands.song = null; // les autres doigtés s'adaptent à celui-ci
  current.fingers = { ...(current.fingers || {}), [fingerId(n)]: f };
  clearTimeout(fingerSaveTimer);
  fingerSaveTimer = setTimeout(() => library.put(current).catch(() => {}), 500);
  // Note suivante de la même main, pour enchaîner rapidement
  const notes = player.song.notes;
  const i = notes.indexOf(n);
  const next = f ? notes.slice(i + 1).find((x) => x.hand === n.hand && !x.hidden) : null;
  selectFingerNote(next || n);
  if (next) {
    const visible = (renderer.kbTop - renderer.topInset) / renderer.pps;
    if (next.start > player.time + visible * 0.8) player.seek(next.start - visible * 0.3);
  }
}

function fingerPointerDown(e) {
  const r = canvas.getBoundingClientRect();
  const y = e.clientY - r.top;
  if (y >= renderer.kbTop) return false; // le clavier reste jouable
  canvas.setPointerCapture(e.pointerId);
  fingerDrag = { id: e.pointerId, y: e.clientY, t0: player.time, moved: false, note: renderer.noteAt(e.clientX - r.left, y) };
  return true;
}
function fingerPointerMove(e) {
  const dy = e.clientY - fingerDrag.y;
  if (Math.abs(dy) > 8) fingerDrag.moved = true;
  // Glisser vers le bas fait avancer le morceau (les notes descendent vers le clavier)
  if (fingerDrag.moved) player.seek(fingerDrag.t0 + dy / renderer.pps);
}
function fingerPointerUp() {
  if (!fingerDrag.moved) selectFingerNote(fingerDrag.note);
  fingerDrag = null;
}

$('fingerDigits').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-f]');
  if (b) setFinger(+b.dataset.f);
});
$('btnFingerDone').onclick = () => setFingerEdit(false);
$('btnFingerPill').onclick = () => setFingerEdit(!fingerEdit.on);
$('btnSongFingers').onclick = () => setFingerEdit(true);
$('btnSongTracks').onclick = () => {
  if (!current) return;
  $('settingsDialog').close();
  editTracks(current);
};
window.addEventListener('keydown', (e) => {
  if (!fingerEdit.on || !fingerEdit.note || document.querySelector('dialog[open]')) return;
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target?.tagName)) return;
  const f = '012345'.indexOf(e.key);
  if (f < 0 && e.key !== 'Backspace' && e.key !== 'Delete') return;
  e.preventDefault();
  e.stopImmediatePropagation();
  setFinger(f < 0 ? 0 : f);
}, true);

// --- Mode « Mains » : position des mains sur le clavier, calculée pour tout le morceau ---
const hands = { song: null, plan: null };
const handsOn = () => $('showHands').checked;
// Affiché pendant un morceau seulement (pas en lecture de notes, exercice, jeu libre, improvisation ou révision)
const handsVisible = () =>
  handsOn() && !!player.song && !review && !reading.trainer && !drill.trainer && !freePlay.on && !improv.on;
function handPlan() {
  if (hands.song !== player.song) {
    hands.song = player.song;
    hands.plan = planSong(player.song.notes);
  }
  return hands.plan;
}
$('showHands').addEventListener('change', () => {
  $('btnHandsPill').classList.toggle('active', handsOn());
  $('btnHandsPill').setAttribute('aria-pressed', String(handsOn()));
});
$('handSkin').innerHTML = Object.entries(SKINS).map(([k, s]) => `<option value="${k}">${s.label}</option>`).join('');
$('handSkin').value = handLook.skin;
$('handSkin').addEventListener('change', (e) => (handLook.skin = e.target.value));
$('btnHandsPill').onclick = () => $('showHands').click();

// Outils du morceau (réglages) : disponibles pour un morceau de la bibliothèque
function updateSongTools() {
  const ok = !!(player.song && current);
  updateSimplePill();
  renderVoiceSelects();
  $('songPianoVoice').disabled = !ok || !pianoVoices.length;
  $('btnSongTracks').disabled = !ok;
  const split = ok && current.assign?.find(isSplit);
  $('songHandSplit').disabled = !split;
  $('songHandSplit').value = split || '';
  const doubts = ok && !simpleOf(current) ? songDoubts(current, player.song).length : 0;
  $('songDoubtRow').hidden = !doubts;
  $('btnSongDoubts').textContent = tr`Vérifier les mains (${doubts} passage${doubts > 1 ? 's' : ''})`;
  $('btnSongFingers').disabled = !ok;
  $('btnFingerPill').disabled = !ok;
  $('btnSongFix').disabled = !ok || !fixable(current);
  $('btnSongHeat').disabled = !ok;
  $('btnFix').hidden = !ok || !fixable(current);
  $('btnHeat').hidden = !ok;
  $('songToolsHint').hidden = ok;
}

// --- Répartition des mains, quand le fichier ne l'indique pas ---
// Nouveaux morceaux : réglage général ; morceau en cours : D (calcul automatique) ou S (limite à Do3)
const guessHands = (parts) => guessAssignment(parts, $('handSplit').value);
// Passages dont les mains restent à vérifier (dans « Modifier les notes »)
function songDoubts(entry, song) {
  if (!entry || !song || !canEdit(entry)) return [];
  return doubtPassages(markDoubts(entry, song.notes));
}
// Après une vérification interrompue, les notes qui restent à vérifier sont gardées avec le morceau
function markDoubts(entry, notes) {
  if (!entry.handDoubts?.length || entry.assign?.includes('D')) return notes;
  return notes.map((n) => (entry.handDoubts.some(([ms, midi]) => midi === n.midi && Math.abs(ms - n.start * 1000) < 15) ? { ...n, doubt: true } : n));
}
const isSplit = (a) => a === 'D' || a === 'S';
$('songHandSplit').addEventListener('change', async (e) => {
  const entry = current;
  if (!entry?.assign?.some(isSplit)) return;
  const to = e.target.value;
  entry.assign = entry.assign.map((a) => (isSplit(a) ? to : a));
  entry.assignAt = Date.now(); // le choix le plus récent l'emporte sur les autres appareils
  if (player.playing) togglePlay();
  await openEntry(entry);
});

// --- Choix des pistes ---
let pendingTracks = null; // { parts, resolve }

// Réglages des pistes d'un morceau : instrument (programme du fichier par défaut) et volume
function trackSettings(parts, saved) {
  return parts.map((p, i) => ({
    instrument: INSTRUMENTS[saved?.[i]?.instrument] ? saved[i].instrument : defaultInstrument(p.program),
    volume: typeof saved?.[i]?.volume === 'number' ? saved[i].volume : 1,
  }));
}

// Affiche les pistes et renvoie { assign, tracks } (attribution, instruments et volumes), ou null si annulé.
function chooseTracks(parts, assign, okLabel = tr('Commencer'), saved = null) {
  $('tracksOk').textContent = okLabel;
  const list = $('tracksList');
  list.innerHTML = '';
  const tracks = trackSettings(parts, saved);
  parts.forEach((p, i) => {
    let lo = 127, hi = 0;
    for (const n of p.notes) {
      lo = Math.min(lo, n.midi);
      hi = Math.max(hi, n.midi);
    }
    const row = document.createElement('div');
    row.className = 'track';
    row.innerHTML = `
      <div>
        <div class="name"></div>
        <div class="meta">${esc(p.instrument)} · ${p.notes.length} notes · ${noteName(lo)} → ${noteName(hi)}</div>
      </div>
      <select data-index="${i}" class="t-assign" aria-label="${tr`Rôle de la piste`}">
        ${Object.entries(ASSIGN_LABELS).map(([k, label]) => `<option value="${k}">${label}</option>`).join('')}
      </select>
      <div class="track-sound">
        <select class="t-inst" aria-label="${tr`Instrument de l’accompagnement`}">
          ${Object.entries(INSTRUMENTS).map(([k, x]) => `<option value="${k}">${x.label}</option>`).join('')}
        </select>
        <label class="t-vol"><span>Volume</span><input type="range" min="0" max="1" step="0.05" aria-label="${tr`Volume de la piste`}"></label>
      </div>`;
    row.querySelector('.name').textContent = p.name;
    row.querySelector('.t-assign').value = assign[i];
    const inst = row.querySelector('.t-inst');
    const vol = row.querySelector('.t-vol input');
    inst.value = tracks[i].instrument;
    vol.value = tracks[i].volume;
    paintRange(vol);
    // Aperçu du son : une note au milieu de la tessiture de la piste (synthé intégré)
    const preview = () => {
      const m = Math.round((lo + hi) / 2);
      synth.noteOn(m, 90, inst.value, +vol.value);
      setTimeout(() => synth.noteOff(m, false, inst.value), 450);
    };
    inst.addEventListener('change', preview);
    vol.addEventListener('input', () => paintRange(vol));
    vol.addEventListener('change', preview);
    const sync = () => row.classList.toggle('silent-role', row.querySelector('.t-assign').value === 'M');
    row.querySelector('.t-assign').addEventListener('change', sync);
    sync();
    list.append(row);
  });
  $('tracksDialog').returnValue = '';
  $('tracksDialog').showModal();
  return new Promise((resolve) => (pendingTracks = { resolve }));
}

$('tracksDialog').addEventListener('close', () => {
  const ok = $('tracksDialog').returnValue === 'ok';
  const rows = [...$('tracksList').querySelectorAll('.track')];
  const assign = rows.map((r) => r.querySelector('.t-assign').value);
  const tracks = rows.map((r) => ({ instrument: r.querySelector('.t-inst').value, volume: +r.querySelector('.t-vol input').value }));
  pendingTracks?.resolve(ok ? { assign, tracks } : null);
  pendingTracks = null;
});

// --- Petite fenêtre de question (confirmation ou saisie) ---
function ask({ title, message = '', input = null, okLabel = 'OK', danger = false }) {
  $('askTitle').textContent = title;
  $('askMessage').textContent = message;
  $('askInput').hidden = input === null;
  $('askInput').value = input ?? '';
  $('askOk').textContent = okLabel;
  $('askOk').classList.toggle('danger', danger);
  $('askDialog').returnValue = '';
  $('askDialog').showModal();
  if (input !== null) $('askInput').select();
  return new Promise((resolve) => {
    $('askDialog').addEventListener(
      'close',
      () => {
        if ($('askDialog').returnValue !== 'ok') resolve(null);
        else resolve(input === null ? true : $('askInput').value.trim());
      },
      { once: true }
    );
  });
}

// --- Bibliothèque ---
const library = new Library();
let current = null; // entrée de la bibliothèque en cours de lecture

// Parties et informations de partition (mesures, armure) d'un morceau
const isMusicXml = (entry) => entry.format === 'musicxml' || (entry.data && !isMidi(entry.data));
function sourceOf(entry) {
  if (entry.id === DEMO_ID) return { parts: demoParts(), meta: demoMeta() };
  if (entry.kind === 'sheet') {
    const sheet = parseSheet(entry.sheet.text);
    const b = buildSheetSong(sheet, { ...entry.sheet, letters: naming.letters });
    return { parts: b.parts, meta: b.meta, chords: b.chords, sheet };
  }
  if (entry.data && isMusicXml(entry)) return parseMusicXml(new TextDecoder('utf-8').decode(entry.data));
  if (entry.data) {
    const src = parseMidi(entry.data);
    if (entry.pickup !== undefined && src.meta) src.meta.pickup = entry.pickup; // anacrouse lue sur la partition
    return src;
  }
  return { parts: catalogParts(entry.catalog), meta: catalogMeta(entry.catalog) };
}
const partsOf = (entry) => sourceOf(entry).parts;

// --- Version simplifiée : 0 = original, 1 à 3 = de plus en plus simple (retenue pour chaque morceau) ---
const canSimplify = (entry) => !!entry && entry.kind !== 'sheet';
const simpleOf = (entry) => (canSimplify(entry) ? Math.min(SIMPLE_LEVELS.length - 1, entry.settings?.simple || 0) : 0);
// Les doigtés de chaque version sont gardés à part : ils ne valent pas pour les autres
const fingerId = (n) => (simpleOf(current) ? `v${simpleOf(current)}|` : '') + fingerKey(n);

function buildEntrySong(entry, src) {
  const level = simpleOf(entry);
  let song = buildSong(entry.title, src.parts, entry.assign);
  song.meta = src.meta;
  const count = song.notes.length;
  if (level) {
    song = simplifySong(song, src.meta, level);
    const own = Object.entries(entry.fingers || {}).filter(([k]) => k.startsWith(`v${level}|`));
    applyFingers(song, Object.fromEntries(own.map(([k, f]) => [k.slice(3), f])));
  } else applyFingers(song, entry.fingers);
  song.tracks = trackSettings(src.parts, entry.tracks);
  return { song, count };
}

function setSimple(level) {
  if (!canSimplify(current) || !player.song || level === simpleOf(current)) return;
  reloadCurrent(level);
  library.put(current).catch(() => {});
}

// Reconstruit le morceau ouvert (version simplifiée, mains) sans perdre la position ni les réglages
function reloadCurrent(level = simpleOf(current)) {
  clearTimeout(saveTimer);
  const t = player.time;
  const hands_ = (player.hands.R ? 'R' : '') + (player.hands.L ? 'L' : '');
  const { a, b, on } = player.loop;
  saveSessionErrors();
  current.settings = { mode: player.mode, hands: hands_, tempo: Math.round(player.speed * 100), loop: { a, b, on }, simple: level };
  const { song } = buildEntrySong(current, sourceOf(current));
  loadSong(song);
  applySettings(current.settings);
  player.seek(Math.max(player.startTime, Math.min(t, player.endTime)));
  syncLayout();
}

function updateSimplePill() {
  const level = simpleOf(current);
  $('btnSimple').disabled = !player.song || !canSimplify(current);
  $('btnSimple').classList.toggle('active', level > 0);
  $('btnSimple').textContent = level ? SIMPLE_LEVELS[level].name : tr('Simplifier');
}

$('btnSimple').onclick = () => {
  if (!canSimplify(current)) return;
  if (player.playing) togglePlay();
  const src = sourceOf(current);
  const full = buildSong(current.title, src.parts, current.assign);
  let before = -1;
  $('simpleList').innerHTML = SIMPLE_LEVELS.map((l, i) => {
    const { full: all, kept } = simplifySong(full, src.meta, i);
    const same = kept === before;
    before = kept;
    const info = i === 0 ? `${all} notes` : same ? tr('aucune note de moins') : tr`${Math.round((kept / Math.max(1, all)) * 100)} % des notes`;
    const on = i === simpleOf(current);
    return `<button type="button" class="simple-item${on ? ' active' : ''}" role="radio" aria-checked="${on}" data-level="${i}">
      <span><b>${l.name}</b><small>${l.hint}</small></span><span class="simple-count">${info}</span></button>`;
  }).join('');
  $('simpleDialog').showModal();
};
$('simpleList').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-level]');
  if (!b) return;
  $('simpleDialog').close();
  try {
    setSimple(+b.dataset.level);
  } catch (err) {
    toast(err.message || tr('Impossible de simplifier ce morceau.'));
  }
});
$('btnSimpleClose').onclick = () => $('simpleDialog').close();

async function openEntry(entry) {
  try {
    if (!launchingLesson) setLesson(null);
    leaveSight();
    const src = sourceOf(entry);
    const { parts } = src;
    if (!entry.assign || entry.assign.length !== parts.length) entry.assign = guessHands(parts);
    const { song, count } = buildEntrySong(entry, src);
    if (src.sheet) {
      song.chords = src.chords;
      song.sheet = src.sheet;
      if (view === 'notes') setView('both', false); // les paroles s'affichent au-dessus des notes
    }
    current = entry;
    loadSong(song);
    applySettings(entry.settings);
    entry.lastPlayed = Date.now();
    entry.duration = song.duration;
    entry.noteCount = count;
    await library.put(entry);
    showLibrary(false);
  } catch (e) {
    toast(e.message || tr('Impossible d’ouvrir ce morceau.'));
  }
}

// Fichier importé : MIDI tel quel ; partition MusicXML (.mxl décompressé) gardée en texte
async function readEntry(file) {
  const entry = await library.entryFromFile(file);
  if (isMidi(entry.data)) {
    entry.format = 'midi';
    return entry;
  }
  let xml;
  if (isZip(entry.data)) xml = await unzipMxl(entry.data);
  else xml = new TextDecoder('utf-8').decode(entry.data);
  if (!looksLikeMusicXml(xml)) throw new Error(tr`« ${file.name} » n’est ni un fichier MIDI ni une partition MusicXML.`);
  const parsed = parseMusicXml(xml);
  entry.data = new TextEncoder().encode(xml).buffer;
  entry.size = entry.data.byteLength;
  entry.format = 'musicxml';
  if (parsed.title) entry.title = parsed.title;
  return entry;
}

// --- Import d'une partition PDF : lecture des notes ---
let omrAbort = null;
$('btnOmrCancel').onclick = () => {
  omrAbort?.abort();
  $('omrStatus').textContent = tr('Annulation…');
};
$('omrDialog').addEventListener('cancel', (e) => {
  e.preventDefault();
  omrAbort?.abort();
});
// Réglages de l'ancienne lecture par l'IA : la clé ne doit pas rester sur l'appareil
for (const k of ['notes-filantes-apikey', 'notes-filantes-ai-always']) localStorage.removeItem(k);

async function importScore(file) {
  const entry = await library.entryFromFile(file);
  const existing = await library.get(entry.id);
  if (existing) {
    toast(tr('Cette partition est déjà dans la bibliothèque.'));
    return openEntry(existing);
  }
  $('omrFile').textContent = file.name;
  $('omrStatus').textContent = tr('Lecture du fichier…');
  $('omrDialog').showModal();
  requestWakeLock();
  omrAbort = new AbortController();
  try {
    let model;
    try {
      model = await readScorePdf(entry.data);
    } catch (err) {
      if (!err.scanned) throw new Error(tr`Lecture de ce PDF impossible (${err.message}).`, { cause: err });
      throw new Error(tr('Ce PDF est un scan (une image) et ne peut pas être lu. Cherchez une version créée par un logiciel de partition, ou un fichier MusicXML ou MIDI.'), { cause: err });
    }
    omrAbort.signal.throwIfAborted();
    $('omrStatus').textContent = tr('Création du morceau…');
    const built = modelToSong(model);
    const title = model.title && model.title.length > 2 ? model.title : entry.title;
    const tracks = built.parts.map((p) => ({ name: p.name, notes: p.notes }));
    const bytes = writeMidi(tracks, { title, meta: built.meta });
    Object.assign(entry, {
      title,
      data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      size: bytes.byteLength,
      format: 'midi',
      fromScore: 'pdf',
      pickup: built.meta.pickup,
      assign: built.parts.length === 2 ? ['R', 'L'] : null,
      noteCount: built.noteCount,
    });
    // Doigtés lus sur la partition : rattachés aux notes du fichier MIDI
    const src = sourceOf(entry);
    if (!entry.assign) entry.assign = guessHands(src.parts);
    const song = buildSong(entry.title, src.parts, entry.assign);
    entry.duration = song.duration;
    const fingers = {};
    built.parts.forEach((p, k) => {
      for (const n of p.notes) {
        if (!n.finger) continue;
        const m = song.notes.find((x) => (x.part ?? 0) === k && x.midi === n.midi && Math.abs(x.start - n.start) < 0.02);
        if (m) fingers[fingerKey(m)] = n.finger;
      }
    });
    if (Object.keys(fingers).length) entry.fingers = fingers;
    await library.put(entry);
    $('omrDialog').close();
    const warn = model.warnings?.length ? tr(' Quelques passages sont douteux : écoutez-le et corrigez-les sur la partition en pages, bouton « Corriger ».') : tr(' Écoutez-le pour vérifier ; sur la partition en pages, « Corriger » permet de rectifier une note.');
    const bars = model.repeats ? tr`${model.written} mesures écrites, ${built.measures} jouées avec les reprises` : tr`${built.measures} mesures`;
    toast(tr`Partition lue : ${bars}, ${built.noteCount} notes.${warn}`);
    await openEntry(entry);
  } catch (err) {
    $('omrDialog').close();
    if (err?.name === 'AbortError') toast(tr('Lecture annulée.'));
    else {
      console.error(err);
      toast(err.message || tr('Impossible de lire cette partition.'));
    }
  } finally {
    omrAbort = null;
    if (!player.playing) releaseWakeLock();
  }
}

// --- Import d'un enregistrement audio : transcription en notes ---
let trCancelled = false;
$('btnTrCancel').onclick = () => {
  trCancelled = true;
  $('trStatus').textContent = tr('Annulation…');
};
$('transcribeDialog').addEventListener('cancel', (e) => {
  e.preventDefault(); // la touche Retour ne ferme pas la fenêtre pendant le calcul
  trCancelled = true;
});

async function importAudio(file) {
  const entry = await library.entryFromFile(file);
  const existing = await library.get(entry.id);
  if (existing) {
    toast(tr('Cet enregistrement a déjà été transcrit.'));
    return openEntry(existing);
  }
  trCancelled = false;
  $('trFile').textContent = file.name;
  $('trBar').style.width = '0%';
  $('trStatus').textContent = tr('Lecture du fichier audio…');
  $('transcribeDialog').showModal();
  requestWakeLock();
  const STEPS = { decode: tr('Lecture du fichier audio…'), engine: tr('Chargement du moteur de transcription…'), notes: tr('Recherche des notes…') };
  try {
    const { notes, duration } = await transcribe(entry.data, {
      isCancelled: () => trCancelled,
      onProgress: (step, p) => {
        if (step === 'analyse') {
          $('trBar').style.width = `${Math.round(p * 100)}%`;
          $('trStatus').textContent = tr`Écoute de l’enregistrement : ${Math.round(p * 100)} %`;
        } else $('trStatus').textContent = STEPS[step];
      },
    });
    if (notes.length < 4) throw new Error(tr('Presque aucune note détectée : l’enregistrement est-il bien du piano, assez fort ?'));
    // Tempo, mesures et tonalité : pour une partition lisible
    const timing = analyseTiming(notes);
    let meta = null;
    let finalNotes = notes;
    if (timing) {
      const first = Math.min(...notes.map((n) => n.start));
      const built = buildTimingMeta(timing.beats, timing, Math.max(...notes.map((n) => n.end)), first);
      meta = built.meta;
      finalNotes = notes.map((n) => ({ ...n, start: n.start + built.shift, end: n.end + built.shift }));
    }
    const title = `${entry.title} (transcription)`;
    const bytes = writeMidi([{ name: 'Piano (transcription)', notes: finalNotes }], { title, meta });
    Object.assign(entry, {
      title,
      data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      size: bytes.byteLength,
      format: 'midi',
      transcribed: true,
      timing: !!meta,
      assign: [$('handSplit').value],
      duration,
      noteCount: notes.length,
    });
    await library.put(entry);
    $('transcribeDialog').close();
    toast(timing
      ? tr`${notes.length} notes trouvées, environ ${bpmOf(timing.beats)} à la noire, mesure à ${timing.num} temps. Pour corriger : bouton « Modifier les notes » dans la bibliothèque.`
      : tr`${notes.length} notes trouvées. La transcription est approximative : la partition peut être imprécise.`);
    await openEntry(entry);
  } catch (err) {
    $('transcribeDialog').close();
    if (err?.name === 'AbortError') toast(tr('Transcription annulée.'));
    else {
      console.error(err);
      toast(err.message || tr('La transcription a échoué.'));
    }
  } finally {
    if (!player.playing) releaseWakeLock();
  }
}

// Un fichier MIDI se reconnaît à son contenu : selon l'appareil, son type est « audio/mid »,
// inconnu ou faux, et son nom peut avoir perdu son extension.
async function markMidi(file) {
  try {
    if (!isMidi(await file.slice(0, 12).arrayBuffer())) return file;
  } catch {
    return file; // illisible : l'import le signalera
  }
  const name = /\.(midi?|kar)$/i.test(file.name) ? file.name : `${file.name}.mid`;
  return new File([file], name, { type: 'audio/midi' });
}

async function importFiles(files) {
  files = await Promise.all([...files].map(markMidi));
  if (!files.length) return;
  // Morceaux envoyés depuis un autre appareil, ou sauvegarde complète
  const packs = files.filter(isPackFile);
  if (packs.length) {
    files = files.filter((f) => !isPackFile(f));
    for (const f of packs) {
      try {
        await importBackup(await f.text());
      } catch (err) {
        toast(err.message || tr`« ${f.name} » est illisible.`);
      }
    }
    if (!files.length) return;
  }
  // Partitions PDF : lues une à une ; les photos ne sont pas lisibles
  const scores = files.filter(isScoreFile);
  if (scores.length) {
    files = files.filter((f) => !isScoreFile(f));
    if (files.length) await importFiles(files);
    const pdfs = scores.filter((f) => !isImageFile(f));
    for (const f of pdfs) await importScore(f);
    if (pdfs.length < scores.length) toast(tr('Les photos de partition ne peuvent pas être lues. Importez plutôt un PDF créé par un logiciel de partition, ou un fichier MusicXML ou MIDI.'));
    return;
  }
  // Enregistrements audio : transcrits un par un
  const audio = files.filter(isAudioFile);
  if (audio.length) {
    files = files.filter((f) => !isAudioFile(f));
    if (files.length) await importFiles(files);
    for (const f of audio) await importAudio(f);
    return;
  }
  library.persist();
  const existing = new Set((await library.all()).map((e) => e.id));

  // Un seul fichier : on montre les pistes puis on l'ouvre directement
  if (files.length === 1) {
    try {
      const entry = await readEntry(files[0]);
      if (existing.has(entry.id)) {
        toast(tr('Ce morceau est déjà dans la bibliothèque.'));
        return openEntry(await library.get(entry.id));
      }
      const parts = sourceOf(entry).parts;
      const chosen = await chooseTracks(parts, guessHands(parts));
      if (!chosen) return;
      entry.assign = chosen.assign;
      entry.tracks = chosen.tracks;
      await library.put(entry);
      await openEntry(entry);
      const doubts = songDoubts(entry, player.song).length;
      if (doubts) toast(tr`Mains réparties automatiquement : ${doubts} passage${doubts > 1 ? 's' : ''} à vérifier (Réglages › Morceau en cours).`);
    } catch (e) {
      toast(e.message || tr('Impossible de lire ce fichier.'));
    }
    return;
  }

  // Plusieurs fichiers : ajout direct avec attribution automatique des pistes
  let added = 0;
  let dup = 0;
  const failed = [];
  for (const file of files) {
    try {
      const entry = await readEntry(file);
      if (existing.has(entry.id)) {
        dup++;
        continue;
      }
      const parts = sourceOf(entry).parts;
      entry.assign = guessHands(parts);
      const song = buildSong(entry.title, parts, entry.assign);
      entry.duration = song.duration;
      entry.noteCount = song.notes.length;
      await library.put(entry);
      existing.add(entry.id);
      added++;
    } catch {
      failed.push(file.name);
    }
  }
  const msg = [tr`${added} morceau${added > 1 ? 'x' : ''} ajouté${added > 1 ? 's' : ''}`];
  if (dup) msg.push(tr`${dup} déjà présent${dup > 1 ? 's' : ''}`);
  if (failed.length) msg.push(tr`${failed.length} illisible${failed.length > 1 ? 's' : ''}`);
  toast(msg.join(' · '));
  renderLibrary();
}

const relTime = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
function ago(ts) {
  const diff = (ts - Date.now()) / 1000;
  const units = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];
  for (const [unit, s] of units) if (Math.abs(diff) >= s) return relTime.format(Math.round(diff / s), unit);
  return tr('à l’instant');
}

function bestText(best = {}) {
  const parts = [];
  if (best.wait != null) parts.push(tr`Apprendre ${best.wait} %`);
  if (best.rhythm != null) parts.push(tr`En rythme ${best.rhythm} %`);
  return parts.length ? tr`Record : ${parts.join(' · ')}` : '';
}

const stroke = (d) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const ICONS = {
  pencil: stroke('M4 20h4L18.5 9.5a2.12 2.12 0 0 0-3-3L5 17v3zM13.5 8.5l2 2'),
  tracks: stroke('M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01'),
  trash: stroke('M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3'),
  export: stroke('M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19h14'),
  edit: stroke('M4 6h7M4 12h4M4 18h9M14 6h6M11 12h9M16 18h4'),
  share: stroke('M12 15V4M7.5 8.5 12 4l4.5 4.5M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5'),
};
const NOTE_SVG = '<svg class="note-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18.5a2.5 2.5 0 1 1-2-2.45V6.3a1 1 0 0 1 .78-.98l10-2.2A1 1 0 0 1 19 4.1v11.4a2.5 2.5 0 1 1-2-2.45V7.3l-8 1.76z"/></svg>';
const MIC_SVG = '<svg class="note-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zm-6 9a1 1 0 0 1 2 0 4 4 0 0 0 8 0 1 1 0 1 1 2 0 6 6 0 0 1-5 5.9V20h2a1 1 0 1 1 0 2H9a1 1 0 1 1 0-2h2v-2.1A6 6 0 0 1 6 12z"/></svg>';
const PLAY_SVG = '<svg class="play-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.1a1 1 0 0 1 1.5-.9l10 6.4a1.6 1.6 0 0 1 0 2.8l-10 6.4A1 1 0 0 1 8 18.9z"/></svg>';

// Pochette colorée propre à chaque titre, façon Apple Music
const ART = [
  ['#5E5CE6', '#0A84FF'], ['#FF375F', '#FF9F0A'], ['#30D158', '#64D2FF'], ['#BF5AF2', '#5E5CE6'],
  ['#FF9F0A', '#FFD60A'], ['#64D2FF', '#5E5CE6'], ['#FF453A', '#BF5AF2'], ['#0A84FF', '#30D158'],
];
function artColors(title) {
  let h = 0;
  for (const c of title) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return ART[h % ART.length];
}

async function renderLibrary() {
  const entries = await library.all();
  const q = $('libSearch').value.trim().toLowerCase();
  const sort = $('libSort').value;
  const list = entries.filter((e) => !q || e.title.toLowerCase().includes(q));
  list.sort((a, b) => {
    if (sort === 'title') return a.title.localeCompare(b.title, locale);
    if (sort === 'added') return b.addedAt - a.addedAt;
    return (b.lastPlayed || b.addedAt) - (a.lastPlayed || a.addedAt);
  });

  const box = $('libList');
  box.innerHTML = '';
  if (!list.length) {
    box.innerHTML = `<div class="lib-empty">${q ? tr('Aucun morceau ne correspond à la recherche.') : ''}</div>`;
  }
  list.forEach((e, i) => {
    const item = document.createElement('div');
    item.className = 'lib-item' + (current?.id === e.id ? ' current' : '');
    item.style.animationDelay = `${Math.min(i, 12) * 25}ms`;
    const meta = [fmt(e.duration || 0), `${e.noteCount || '?'} notes`, e.lastPlayed ? tr`joué ${ago(e.lastPlayed)}` : tr('jamais joué')];
    const [ca, cb] = artColors(e.title);
    const best = bestText(e.best);
    const isRec = e.kind === 'recording';
    item.innerHTML = `
      <button class="lib-open" title="${isRec ? tr('Réécouter cet enregistrement') : tr('Jouer ce morceau')}">
        <span class="art${isRec ? ' rec-art' : ''}" style="--a:${ca};--b:${cb}">${isRec ? MIC_SVG : NOTE_SVG}${PLAY_SVG}</span>
        <span class="lib-text">
          <div class="lib-title"></div>
          <div class="lib-meta">${meta.join(' · ')}</div>
          ${best ? `<div class="lib-meta record">${best}</div>` : ''}
        </span>
      </button>
      <div class="lib-actions">
        <button data-act="rename" title="${tr`Renommer`}" aria-label="${tr`Renommer`}">${ICONS.pencil}</button>
        <button data-act="tracks" title="${tr`Choisir les pistes des mains`}" aria-label="${tr`Pistes`}">${ICONS.tracks}</button>
        ${canEdit(e) ? `<button data-act="edit" title="${tr`Modifier les notes`}" aria-label="${tr`Modifier les notes`}">${ICONS.edit}</button>` : ''}
        ${e.kind === 'sheet' ? `<button data-act="sheet" title="${tr`Modifier la grille d’accords`}" aria-label="${tr`Modifier la grille`}">${ICONS.edit}</button>` : ''}
        ${e.builtin ? '' : `<button data-act="share" title="${tr`Envoyer vers un autre appareil`}" aria-label="${tr`Envoyer`}">${ICONS.share}</button>`}
        <button data-act="export" title="${tr`Exporter le fichier`}" aria-label="${tr`Exporter`}">${ICONS.export}</button>
        ${e.builtin ? '' : `<button data-act="delete" class="danger" title="${tr`Supprimer`}" aria-label="${tr`Supprimer`}">${ICONS.trash}</button>`}
      </div>`;
    item.querySelector('.lib-title').textContent = e.title;
    item.querySelector('.lib-open').onclick = () => openEntry(e);
    item.querySelector('[data-act=rename]').onclick = () => renameEntry(e);
    item.querySelector('[data-act=tracks]').onclick = () => editTracks(e);
    item.querySelector('[data-act=export]').onclick = () => exportEntry(e);
    item.querySelector('[data-act=edit]')?.addEventListener('click', () => openEditor(e));
    item.querySelector('[data-act=sheet]')?.addEventListener('click', () => openSheetDialog(e));
    item.querySelector('[data-act=share]')?.addEventListener('click', () => shareEntry(e));
    item.querySelector('[data-act=delete]')?.addEventListener('click', () => deleteEntry(e));
    box.append(item);
  });

  const own = entries.filter((e) => !e.builtin);
  const size = own.reduce((s, e) => s + (e.size || 0), 0);
  $('libFoot').textContent = own.length
    ? tr`${own.length} morceau${own.length > 1 ? 'x' : ''} · ${Math.max(1, Math.round(size / 1024))} Ko sur cet appareil`
    : tr('Importez vos fichiers MIDI (.mid), partitions MusicXML (.musicxml, .mxl) ou enregistrements audio de piano (.mp3, .wav…), ou ajoutez des morceaux du catalogue.');
  if (libTab === 'catalog') renderCatalog(entries);
}

// --- Catalogue intégré ---
let libTab = 'mine';
const catalogId = (id) => `cat-${id}`;

function setLibTab(tab) {
  libTab = tab;
  for (const b of $('libTabs').querySelectorAll('button')) b.classList.toggle('active', b.dataset.tab === tab);
  $('libList').hidden = tab !== 'mine';
  $('libTools').hidden = tab !== 'mine';
  $('libFoot').hidden = tab !== 'mine';
  $('catalogView').hidden = tab !== 'catalog';
  $('readingSetup').hidden = tab !== 'reading';
  $('progressView').hidden = tab !== 'progress';
  $('courseView').hidden = tab !== 'course';
  $('drillSetup').hidden = tab !== 'drills';
  if (tab === 'course') renderCourse();
  if (tab === 'drills') renderDrillSetup();
  if (tab === 'reading') {
    renderReadingSetup();
    renderSightSetup();
  }
  if (tab === 'progress') renderProgress();
  renderLibrary();
}
$('libTabs').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) setLibTab(b.dataset.tab);
});

function renderCatalog(entries) {
  const inLibrary = new Set(entries.map((e) => e.id));
  const view = $('catalogView');
  view.innerHTML = `<p class="cat-intro">${tr`Œuvres du domaine public, transcrites pour Notes Filantes. Touchez « Ajouter » pour les mettre dans votre bibliothèque.`}</p>`;
  for (const level of Object.keys(LEVELS)) {
    const pieces = CATALOG.filter((p) => String(p.level) === level);
    if (!pieces.length) continue;
    const h = document.createElement('h2');
    h.className = 'cat-level';
    h.textContent = LEVELS[level];
    const list = document.createElement('div');
    list.className = 'lib-list';
    pieces.forEach((p, i) => {
      const added = inLibrary.has(catalogId(p.id));
      const [ca, cb] = artColors(p.title);
      const duration = p.file ? p.duration : buildSong(p.title, catalogParts(p.id), ['R', 'L']).duration;
      const item = document.createElement('div');
      item.className = 'lib-item';
      item.style.animationDelay = `${i * 25}ms`;
      item.innerHTML = `
        <button class="lib-open" title="${tr`Jouer ce morceau`}">
          <span class="art" style="--a:${ca};--b:${cb}">${NOTE_SVG}${PLAY_SVG}</span>
          <span class="lib-text">
            <div class="lib-title"></div>
            <div class="lib-meta"></div>
          </span>
        </button>
        <button class="cat-add${added ? ' added' : ''}">${added ? tr('Ajouté') : tr('Ajouter')}</button>`;
      item.querySelector('.lib-title').textContent = p.title;
      item.querySelector('.lib-meta').textContent = [p.composer, p.note, fmt(duration)].filter(Boolean).join(' · ');
      if (p.file) {
        const credit = document.createElement('div');
        credit.className = 'lib-meta cat-credit';
        credit.innerHTML = `Mutopia · ${p.license} · <a target="_blank" rel="noopener">source</a>`;
        credit.querySelector('a').href = p.url;
        credit.querySelector('a').onclick = (ev) => ev.stopPropagation();
        item.querySelector('.lib-text').append(credit);
      }
      item.querySelector('.lib-open').onclick = () => addFromCatalog(p, true);
      item.querySelector('.cat-add').onclick = () => (added ? addFromCatalog(p, true) : addFromCatalog(p, false));
      list.append(item);
    });
    view.append(h, list);
  }
}

async function addFromCatalog(piece, open) {
  const id = catalogId(piece.id);
  let entry = await library.get(id);
  if (!entry) {
    let data = null;
    let parts;
    try {
      if (piece.file) {
        toast(tr`Chargement de « ${piece.title} »…`);
        data = await loadCatalogFile(piece.id);
        parts = parseMidi(data).parts;
      } else parts = catalogParts(piece.id);
    } catch (err) {
      toast(err.message || tr('Impossible de charger ce morceau.'));
      return;
    }
    const assign = piece.file ? guessHands(parts) : ['R', 'L'];
    const song = buildSong(piece.title, parts, assign);
    entry = {
      id,
      catalog: piece.id,
      builtin: false,
      title: piece.title,
      data,
      size: data ? data.byteLength : 0,
      addedAt: Date.now(),
      lastPlayed: null,
      assign,
      settings: null,
      best: {},
      duration: song.duration,
      noteCount: song.notes.length,
    };
    await library.put(entry);
    if (!open) toast(tr`« ${piece.title} » ajouté à votre bibliothèque.`);
  }
  if (open) await openEntry(entry);
  else renderLibrary();
}

// --- Export en fichier .mid ---
function exportEntry(e) {
  if (e.kind === 'sheet') {
    downloadFile(new File([e.sheet.text], `${safeName(e.title)}.txt`, { type: 'text/plain' }));
    return;
  }
  if (e.data && isMusicXml(e)) {
    // Partition MusicXML : on rend le fichier d'origine
    downloadFile(new File([e.data], `${safeName(e.title)}.musicxml`, { type: 'application/vnd.recordare.musicxml+xml' }));
    return;
  }
  try {
    const bytes = e.data
      ? new Uint8Array(e.data)
      : writeMidi(partsOf(e).map((p) => ({ name: p.name, notes: p.notes })), { title: e.title });
    const name = `${e.title.replace(/[\\/:*?"<>|]+/g, '-').trim() || tr('morceau')}.mid`;
    downloadFile(new File([bytes], name, { type: 'audio/midi' })).then((saved) => {
      if (saved) toast(tr`Fichier « ${name} » enregistré${native ? '' : tr(' dans vos téléchargements')}.`);
    });
  } catch (err) {
    toast(err.message || tr('Export impossible.'));
  }
}

// --- Enregistrement de votre jeu ---
const recorder = new Recorder();
const recDate = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function toggleRecording() {
  if (!recorder.active) {
    synth.ensure();
    recorder.start();
    document.body.classList.add('recording');
    $('btnRecord').classList.add('recording');
    $('recBadge').hidden = false;
    $('btnRecord').setAttribute('aria-label', tr('Arrêter l’enregistrement'));
    toast(tr('Enregistrement en cours : jouez !'));
    return;
  }
  const take = recorder.stop();
  document.body.classList.remove('recording');
  $('btnRecord').classList.remove('recording');
  $('recBadge').hidden = true;
  $('btnRecord').setAttribute('aria-label', tr('Enregistrer ce que vous jouez'));
  if (!take.notes.length) {
    toast(tr('Aucune note jouée : rien n’a été enregistré.'));
    return;
  }
  saveRecording(take);
}

async function saveRecording(take) {
  const title = tr`Enregistrement du ${recDate.format(new Date())}`;
  const bytes = writeMidi([{ name: 'Piano', notes: take.notes, controls: take.controls }], { title });
  const entry = {
    id: `rec-${Date.now()}`,
    kind: 'recording',
    builtin: false,
    title,
    data: bytes.buffer,
    size: bytes.byteLength,
    addedAt: Date.now(),
    lastPlayed: null,
    assign: [$('handSplit').value],
    settings: { mode: 'listen', hands: 'RL', tempo: 100, loop: { a: null, b: null, on: false } },
    best: {},
    duration: take.duration,
    noteCount: take.notes.length,
  };
  try {
    await library.put(entry);
    toast(tr`Enregistré : ${take.notes.length} notes. Retrouvez-le dans la bibliothèque.`);
    if (!$('library').hidden) renderLibrary();
  } catch {
    toast(tr('Impossible d’enregistrer sur cet appareil.'));
  }
}

$('btnRecord').onclick = toggleRecording;
$('recBadge').onclick = toggleRecording;

async function renameEntry(e) {
  const title = await ask({ title: tr('Renommer le morceau'), input: e.title, okLabel: tr('Renommer') });
  if (!title) return;
  e.title = title;
  e.titledAt = Date.now(); // le nom le plus récent l'emporte sur les autres appareils
  await library.put(e);
  if (current?.id === e.id) {
    current.title = title;
    current.titledAt = e.titledAt;
    $('songTitle').textContent = title;
  }
  renderLibrary();
}

async function editTracks(e) {
  try {
    const parts = partsOf(e);
    const chosen = await chooseTracks(parts, e.assign || guessHands(parts), tr('Enregistrer'), e.tracks);
    if (!chosen) return;
    buildSong(e.title, parts, chosen.assign); // vérifie qu'il reste des notes
    e.assign = chosen.assign;
    e.assignAt = Date.now();
    e.tracks = chosen.tracks;
    await library.put(e);
    if (current?.id === e.id) await openEntry(e);
    else renderLibrary();
  } catch (err) {
    toast(err.message);
  }
}

async function deleteEntry(e) {
  const ok = await ask({
    title: tr('Supprimer ce morceau ?'),
    message: tr`« ${e.title} » sera retiré de la bibliothèque de cet appareil, avec ses records et réglages.`,
    okLabel: tr('Supprimer'),
    danger: true,
  });
  if (!ok) return;
  await library.delete(e.id);
  // retenu pour que la suppression gagne aussi vos autres appareils
  localStorage.setItem(DELETED_KEY, mergeDeleted(localStorage.getItem(DELETED_KEY), JSON.stringify({ [e.id]: Date.now() })));
  if (current?.id === e.id) current = null;
  toast(tr('Morceau supprimé.'));
  renderLibrary();
}

function showLibrary(show = true) {
  if (show && fingerEdit.on) setFingerEdit(false);
  $('library').hidden = !show;
  document.body.classList.toggle('in-library', show);
  syncLayout();
  if (show) {
    if (reading.trainer) closeReading(false);
    if (player.playing) togglePlay();
    $('btnCloseLibrary').hidden = false; // sans morceau : jeu libre sur le clavier (pour s'enregistrer)
    if (review) exitReview();
    stopImprov();
    $('btnCloseLibrary').title = freePlay.on ? tr('Retour au jeu libre') : player.song ? tr('Retour au morceau') : tr('Jeu libre');
    $('btnCloseLibrary').setAttribute('aria-label', $('btnCloseLibrary').title);
    renderLibrary();
  }
}

// --- Réglages propres à chaque morceau ---
function applySettings(s) {
  if (!s) {
    setTempo(100); // nouveau morceau : tempo normal, mode et mains inchangés
    return;
  }
  setMode(s.mode || 'wait');
  setHands(s.hands || 'RL');
  if (s.tempo) setTempo(s.tempo);
  if (s.loop && s.loop.a !== null) {
    player.setLoopA(s.loop.a);
    if (s.loop.b !== null) player.setLoopB(s.loop.b);
    player.loop.on = !!s.loop.on && s.loop.b !== null;
    if (player.loopActive) player.jumpToLoopStart();
  }
  updateLoopUI();
  updateStats();
}

let saveTimer;
function saveSettings() {
  if (!current) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const hands = (player.hands.L ? 'L' : '') + (player.hands.R ? 'R' : '');
    const { a, b, on } = player.loop;
    current.settings = {
      mode: player.mode,
      hands: hands === 'LR' ? 'RL' : hands,
      tempo: Math.round(player.speed * 100),
      loop: { a, b, on },
      simple: simpleOf(current),
    };
    library.put(current).catch(() => {});
  }, 400);
}

function loadSong(song) {
  if (fingerEdit.on) setFingerEdit(false);
  if (!fix.reloading) {
    saveSessionErrors();
    if (fix.on) setFix(false);
    if (heat.on) setHeat(false);
  }
  dropReview();
  stopFreePlay();
  if (ramp.on) stopRamp();
  player.load(song);
  unfoldChrome();
  if (metro.on) {
    applyLeadIn();
    player.seek(player.startTime);
  }
  scoreFor = null;
  songDyn = songHasDynamics(song.notes, song.meta);
  dynStats = { ok: 0, total: 0, ref: player.stats };
  applyKeyboardRange();
  $('songTitle').textContent = song.name;
  $('endCard').hidden = true;
  $('btnPlay').disabled = false;
  $('btnRestart').disabled = false;
  $('seek').disabled = false;
  $('btnLoopA').disabled = false;
  $('btnHandsPill').disabled = false;
  $('btnLoopB').disabled = false;
  updateLoopUI();
  $('durationLabel').textContent = fmt(song.duration);
  updatePlayButton();
  updateStats();
  queueMicrotask(() => {
    // `current` est fixé juste après le chargement
    updateSongTools();
    updateSectionsPill();
    applyPianoVoice();
  });
}

$('fileInput').addEventListener('change', (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  importFiles(files);
});
// Android grise dans son sélecteur les fichiers dont il ne connaît pas le type, souvent les .mid :
// on y laisse tout choisir, l'import vérifie ensuite le contenu.
if (/Android/i.test(navigator.userAgent)) $('fileInput').removeAttribute('accept');
$('btnImport').onclick = () => $('fileInput').click();
$('btnLibrary').onclick = () => showLibrary($('library').hidden);
$('btnCloseLibrary').onclick = () => (!player.song && !freePlay.on ? startFreePlay() : showLibrary(false));
$('libSearch').addEventListener('input', renderLibrary);
$('libSort').addEventListener('change', renderLibrary);

// Glisser-déposer des fichiers sur la page (ordinateur)
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  if (e.dataTransfer?.files?.length) importFiles(e.dataTransfer.files);
});

// --- Commandes de lecture ---
function togglePlay() {
  if (!player.song) return;
  if (fingerEdit.on && !player.playing) setFingerEdit(false);
  synth.ensure(); // le son doit être activé par un geste de l'utilisateur
  if (player.playing) {
    player.pause();
    releaseWakeLock();
  } else {
    if (fix.on) setFix(false);
    if (heat.on) setHeat(false);
    $('endCard').hidden = true;
    player.play();
    requestWakeLock();
    foldChrome();
  }
  updatePlayButton();
}

function updatePlayButton() {
  if (!player.playing && player.time >= player.endTime) unfoldChrome();
  updateReviewButtons();
  $('btnPlay').classList.toggle('playing', player.playing);
  $('btnPlay').setAttribute('aria-label', player.playing ? 'Pause' : tr('Lecture'));
}

$('btnPlay').onclick = togglePlay;
$('btnRestart').onclick = () => {
  player.restart();
  updateStats();
};
$('btnAgain').onclick = () => {
  player.restart();
  updateStats();
  togglePlay();
};
$('btnCloseEnd').onclick = () => ($('endCard').hidden = true);

window.addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || e.repeat || document.querySelector('dialog[open]') || !$('library').hidden || reading.trainer || drill.trainer || editing || freePlay.on) return;
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target?.tagName)) return;
  e.preventDefault();
  document.activeElement?.blur();
  togglePlay();
});

function setActive(seg, btn) {
  for (const b of seg.querySelectorAll('button')) b.classList.toggle('active', b === btn);
}

function setMode(mode) {
  const btn = $('modeSeg').querySelector(`[data-mode="${mode}"]`);
  if (!btn) return;
  setActive($('modeSeg'), btn);
  player.setMode(mode);
  for (const b of $('handSeg').querySelectorAll('button')) b.disabled = mode === 'listen';
  $('btnRamp').disabled = !player.song || mode === 'listen';
  if (mode === 'listen' && ramp.on) stopRamp(tr('Tempo progressif arrêté (mode Écouter).'));
  updateStats();
  updateCombo(false);
}

function setHands(hands) {
  const btn = $('handSeg').querySelector(`[data-hands="${hands}"]`);
  if (!btn) return;
  setActive($('handSeg'), btn);
  player.setHands({ R: hands.includes('R'), L: hands.includes('L') });
}

$('modeSeg').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  setMode(btn.dataset.mode);
  saveSettings();
});

$('handSeg').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn || btn.disabled) return;
  setHands(btn.dataset.hands);
  saveSettings();
});

function setTempo(pct) {
  $('tempo').value = pct;
  player.speed = pct / 100;
  $('tempoLabel').textContent = tr`${pct} %`;
  paintRange($('tempo'));
  saveSettings();
}
$('tempo').addEventListener('input', (e) => setTempo(+e.target.value));

// --- Boucle A → B ---
function updateLoopUI() {
  const { a, b, on } = player.loop;
  const hasA = a !== null;
  const hasB = b !== null;
  $('btnLoopA').classList.toggle('set', hasA);
  $('btnLoopB').classList.toggle('set', hasB);
  $('btnLoop').disabled = !(hasA && hasB);
  $('btnLoop').classList.toggle('active', player.loopActive);
  $('btnTools').classList.toggle('active', player.loopActive);
  $('btnLoopClear').hidden = !hasA && !hasB;
  $('btnRamp').disabled = !player.song || player.mode === 'listen';

  const band = $('loopBand');
  band.hidden = !player.song || !hasA;
  if (!band.hidden) {
    const span = player.endTime - player.startTime;
    const pos = (t) => ((t - player.startTime) / span) * 100;
    const end = hasB ? pos(b) : pos(a) + 0.6;
    band.style.left = `${pos(a)}%`;
    band.style.width = `${Math.max(0.6, end - pos(a))}%`;
    band.classList.toggle('off', !on || !hasB);
  }
  updateSectionsPill();
  saveSettings();
}

$('btnLoopA').onclick = () => {
  player.setLoopA();
  updateLoopUI();
  if (player.loop.b === null) toast(tr('Début placé. Avancez jusqu’à la fin du passage puis touchez B.'));
};
$('btnLoopB').onclick = () => {
  if (!player.setLoopB()) {
    toast(tr('La fin de la boucle doit être après le début (A).'));
    return;
  }
  player.jumpToLoopStart();
  updateLoopUI();
  updateStats();
  toast(tr('Boucle activée : le passage va se répéter.'));
};
$('btnLoop').onclick = () => {
  player.toggleLoop();
  if (player.loopActive) player.jumpToLoopStart();
  updateLoopUI();
  updateStats();
};
$('btnLoopClear').onclick = () => {
  player.clearLoop();
  updateLoopUI();
  updateStats();
};

// --- Sections : passages du morceau à apprendre en boucle ---
let sectionBars = { song: null, bars: null }; // mesures du morceau ouvert, calculées une seule fois
function songBars() {
  const song = player.song;
  if (sectionBars.song !== song) {
    const bars = song?.notes.length ? barsOf(song) : null;
    if (bars) {
      bars.first = bars.barOf(song.firstStart);
      bars.last = Math.min(bars.last, bars.barOf(song.notes[song.notes.length - 1].start));
    }
    sectionBars = { song, bars };
  }
  return sectionBars.bars;
}

// Section qui correspond à la boucle en cours
function activeSection() {
  if (!current?.sections?.length || !player.loopActive) return null;
  const bars = songBars();
  if (!bars) return null;
  const near = (x, y) => Math.abs(x - y) < 0.03;
  return current.sections.find((s) => {
    const t = sectionTimes(s, bars.range);
    return near(Math.max(player.startTime, t.a), player.loop.a) && near(Math.min(player.endTime, t.b), player.loop.b);
  }) || null;
}

function updateSectionsPill() {
  const btn = $('btnSections');
  const active = activeSection();
  btn.disabled = !current || !player.song;
  btn.classList.toggle('active', !!active);
  btn.textContent = active ? active.name || sectionLabel(active) : 'Sections';
}

function saveSections(list) {
  current.sections = sortSections(list);
  current.sectionsAt = Date.now();
  library.put(current).catch(() => toast(tr('Impossible d’enregistrer les sections.')));
  updateSectionsPill();
  renderSections();
}

function startSection(s) {
  const { a, b } = sectionTimes(s, songBars().range);
  $('sectionsDialog').close();
  player.clearLoop();
  player.setLoopA(a);
  player.setLoopB(b);
  player.jumpToLoopStart();
  updateLoopUI();
  updateStats();
  if (!player.playing) togglePlay();
}

function renderSections() {
  const list = current.sections || [];
  const bars = songBars();
  const active = activeSection();
  $('sectionsIntro').textContent = list.length
    ? tr('Touchez « Lancer » pour travailler une section en boucle. Touchez un nom pour le changer.')
    : tr`Ce morceau va de la mesure ${bars.first} à la mesure ${bars.last}. Découpez-le automatiquement, ou ajoutez vos propres sections.`;
  $('btnSectionsSplit').textContent = list.length ? tr`Remplacer mes sections (${list.length})` : tr('Découper');
  const box = $('sectionsList');
  box.textContent = '';
  for (const s of list) {
    const row = document.createElement('div');
    row.className = `section-item${s === active ? ' active' : ''}`;
    row.innerHTML = `<div class="section-main"><input type="text" class="text-input" maxlength="40" aria-label="${tr`Nom de la section`}">
      <span class="muted small"></span></div>
      <button type="button" class="btn small primary">${tr`Lancer`}</button>
      <button type="button" class="btn small" title="${tr`Supprimer la section`}" aria-label="${tr`Supprimer la section`}">✕</button>`;
    const name = row.querySelector('input');
    name.value = s.name;
    name.placeholder = tr('Sans nom');
    name.onchange = () => {
      s.name = name.value.trim();
      saveSections(current.sections);
    };
    const { a, b } = sectionTimes(s, bars.range);
    row.querySelector('span').textContent = `${sectionLabel(s)} · ${fmt(a + 0.05)} – ${fmt(b)}`;
    const [play, del] = row.querySelectorAll('button');
    play.onclick = () => startSection(s);
    del.onclick = () => saveSections(current.sections.filter((x) => x !== s));
    box.append(row);
  }
  // Prochaine section proposée : la boucle A–B placée à la main, sinon la suite de la dernière section
  const { a, b } = player.loop;
  let from = Math.min(bars.last, list.length ? Math.max(...list.map((s) => s.to)) + 1 : bars.first);
  let to = Math.min(bars.last, from + 3);
  if (a !== null && b !== null && !active) {
    from = Math.max(bars.first, bars.barOf(a + 0.06));
    to = Math.min(bars.last, Math.max(from, bars.barOf(b - 0.06)));
  }
  for (const [id, v] of [['sectionFrom', from], ['sectionTo', to]]) {
    $(id).min = bars.first;
    $(id).max = bars.last;
    $(id).value = v;
  }
}

$('btnSections').onclick = () => {
  if (!current || !player.song) return;
  if (!songBars()) {
    toast(tr('Impossible de trouver les mesures de ce morceau : utilisez les boutons A et B.'));
    return;
  }
  if (player.playing) togglePlay();
  $('sectionName').value = '';
  renderSections();
  $('sectionsDialog').showModal();
};
$('btnSectionsClose').onclick = () => $('sectionsDialog').close();
$('btnSectionsSplit').onclick = () => {
  const { first, last } = songBars();
  saveSections(splitSections(first, last, +$('sectionSize').value));
};
$('sectionsForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const { first, last } = songBars();
  const s = makeSection($('sectionName').value, $('sectionFrom').valueAsNumber, $('sectionTo').valueAsNumber, first, last);
  if (!s) {
    $('sectionsIntro').textContent = tr`Choisissez des mesures entre ${first} et ${last}, la première avant la dernière.`;
    $('sectionsIntro').scrollIntoView({ block: 'nearest' });
    return;
  }
  $('sectionName').value = '';
  saveSections([...(current.sections || []), s]);
});

let seeking = false;
$('seek').addEventListener('input', (e) => {
  seeking = true;
  if (!player.song) return;
  const t = player.startTime + (e.target.value / 1000) * (player.endTime - player.startTime);
  player.seek(t);
});
$('seek').addEventListener('change', () => (seeking = false));

// --- Statistiques ---
function updateStats() {
  const s = player.stats;
  if (!player.song || player.mode === 'listen' || !s) {
    $('stats').innerHTML = '';
    return;
  }
  const missed = player.mode === 'rhythm' ? `<span>${tr`Ratées`} <b>${s.missed}</b></span>` : '';
  const pass = player.loopActive ? `<span class="loop">${tr`Tour`} <b>${player.loop.pass}</b></span>` : '';
  $('stats').innerHTML = `${pass}<span class="good">${tr`Justes`} <b>${s.correct}</b></span>
    <span class="bad">${tr`Fausses`} <b>${s.wrong}</b></span>${missed}`;
}

function showEnd(s) {
  updateStats();
  if (player.mode === 'listen') return;
  lastTake = null;
  captureTake(player.endTime);
  $('btnReview').hidden = !lastTake;
  saveSessionErrors();
  $('btnEndHeat').hidden = !current || !Object.keys(current.errors || {}).length;
  const total = s.correct + s.wrong + s.missed;
  const pct = total ? Math.round((s.correct / total) * 100) : 0;
  const simple = simpleOf(current);
  if (total > 0) {
    if (sight) progress.record({ kind: 'sight', level: sight.level, mode: player.mode, pct, title: player.song.name });
    else progress.record({ kind: 'song', id: current ? current.id + (simple ? `|v${simple}` : '') : null, title: player.song.name + (simple ? ` (${SIMPLE_LEVELS[simple].name.toLowerCase()})` : ''), mode: player.mode, pct, tempo: Math.round(player.speed * 100) });
  }
  $('btnNextSight').hidden = !sight;
  $('btnNextLesson').hidden = true;
  if (total > 0) songLessonResult(pct);
  const dynLine = dynStats.total >= 5 ? tr` · Nuances justes : ${Math.round((dynStats.ok / dynStats.total) * 100)} %` : '';
  if (ramp.on && total > 0) rampStep(s.wrong + s.missed === 0 && s.correct > 0, tr('morceau'));

  // Record : seulement quand le morceau est travaillé aux 2 mains
  let record = '';
  const bothHands = player.hands.R && player.hands.L;
  if (current && s.correct > 0 && bothHands) {
    current.best = current.best || {};
    // Un record par version : la simplifiée ne remplace pas celui de l'original
    const key = player.mode + (simple ? `@${simple}` : '');
    const prev = current.best[key];
    if (prev == null || pct > prev) {
      current.best[key] = pct;
      library.put(current).catch(() => {});
      record = prev == null
        ? `<br><span class="record">${tr`Premier record enregistré`}</span>`
        : `<br><span class="record">${tr`Nouveau record ! Avant : ${prev} %`}</span>`;
    } else {
      record = `<br>${tr`Record : ${prev} %`}`;
    }
  }

  $('endTitle').textContent =
    pct >= 95 ? tr('Magnifique !') : pct >= 85 ? tr('Très bien joué !') : pct >= 65 ? tr('Bien joué') : tr('Continuez, ça vient !');
  const s_ = (n) => (n > 1 ? 's' : '');
  const parts = [tr`${s.correct} juste${s_(s.correct)}`, tr`${s.wrong} fausse${s_(s.wrong)}`];
  if (player.mode === 'rhythm') parts.push(tr`${s.missed} ratée${s_(s.missed)}`);
  $('endStats').innerHTML = `${parts.join(' · ')}<br>${tr`Meilleur combo : ${bestCombo}${dynLine}${record}`}`;
  $('endCard').hidden = false;

  // Anneau de précision animé + compteur
  const ring = $('ringFg');
  const C = 2 * Math.PI * 52;
  ring.style.transition = 'none';
  ring.style.strokeDashoffset = C;
  void ring.getBoundingClientRect();
  ring.style.transition = '';
  requestAnimationFrame(() => (ring.style.strokeDashoffset = C * (1 - pct / 100)));
  const t0 = performance.now();
  const count = (now) => {
    const k = Math.min(1, (now - t0) / 1200);
    $('ringPct').textContent = Math.round(pct * (1 - (1 - k) ** 3));
    if (k < 1) requestAnimationFrame(count);
  };
  requestAnimationFrame(count);
  if (pct >= 90 && fxOn()) effects.celebrate(renderer.w, renderer.kbTop, CELEBRATION_COLORS);
}

// --- État de la connexion MIDI et réglages ---
function updateMidiStatus() {
  const chip = $('midiStatus');
  const inputs = midi_.inputs;
  chip.classList.toggle('ok', inputs.length > 0 || mic.on);
  chip.classList.toggle('err', !!midi_.error && !inputs.length && !mic.on);
  chip.querySelector('.label').textContent = inputs.length
    ? inputs.map((i) => i.name).join(', ')
    : mic.on ? tr('Micro') : midi_.reconnecting
      ? tr('Reconnexion…')
      : midi_.error
        ? tr('MIDI indisponible')
        : tr('Aucun piano');

  const info = $('midiInfo');
  if (inputs.length) {
    info.innerHTML = `${tr`Connecté :`}<ul></ul>`;
    for (const i of inputs) {
      const li = document.createElement('li');
      li.textContent = i.name;
      info.querySelector('ul').append(li);
    }
  } else info.textContent = midi_.error || tr('Aucun piano détecté pour le moment.');

  const sel = $('outputSelect');
  // Piano éteint puis rallumé, ou appli rouverte : le piano retenu reprend l'accompagnement
  const best = midi_.bestOutput;
  if (best !== midi_.output) switchOutput(() => midi_.setOutput(best?.id));
  sel.innerHTML = `<option value="">${tr`Son intégré de l’appareil`}</option>`;
  for (const o of midi_.outputs) {
    const opt = document.createElement('option');
    opt.value = o.id;
    opt.textContent = tr`Le piano : ${o.name}`;
    sel.append(opt);
  }
  if (midi_.wanted && !midi_.output) {
    const opt = document.createElement('option');
    opt.value = 'attente';
    opt.textContent = tr('Le piano, dès qu’il sera connecté');
    sel.append(opt);
  }
  sel.value = midi_.output?.id || (midi_.wanted ? 'attente' : '');
}

// Change de sortie sans laisser de note tenue sur l'ancienne
function switchOutput(change) {
  player.stopAuto();
  synth.allOff();
  change();
  sentPrograms.output = null; // un piano rallumé a oublié les instruments choisis
}

$('midiStatus').onclick = () => $('settingsDialog').showModal();
$('btnSettings').onclick = () => {
  updateSongTools();
  $('settingsDialog').showModal();
};
$('btnReconnect').onclick = () => midi_.connect();
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) midi_.resume();
});
$('btnBluetooth').hidden = !midi_.bluetoothSupported;
$('btnBluetooth').onclick = async () => {
  const btn = $('btnBluetooth');
  const info = $('midiInfo');
  btn.disabled = true;
  info.textContent = tr('Connexion au piano en Bluetooth…');
  try {
    await midi_.connectBluetooth();
    updateMidiStatus();
  } catch (e) {
    updateMidiStatus();
    info.textContent = tr`La connexion Bluetooth a échoué. Fermez complètement l’appli Yamaha, éteignez puis rallumez le piano, et réessayez. (${e.message || e.name})`;
  } finally {
    btn.disabled = false;
  }
};
$('outputSelect').addEventListener('change', (e) => {
  let wanted = '';
  switchOutput(() => (wanted = midi_.chooseOutput(e.target.value)));
  try {
    localStorage.setItem(OUTPUT_KEY, wanted);
  } catch {
    /* stockage indisponible */
  }
  updateMidiStatus();
});
$('volume').addEventListener('input', (e) => {
  synth.setVolume(+e.target.value);
  paintRange(e.target);
});
$('showNames').addEventListener('change', (e) => {
  renderer.showNames = e.target.checked;
  updateFreeChord();
});
$('scoreNames').addEventListener('change', (e) => (scoreView.showNames = e.target.checked));
$('showFingers').addEventListener('change', (e) => {
  renderer.showFingers = e.target.checked;
  scoreView.showFingers = e.target.checked;
});
$('noteNaming').addEventListener('change', (e) => setNaming(e.target.value === 'letters'));
if (lang !== 'fr') {
  $('noteNaming').value = 'letters';
  setNaming(true);
}
$('langSelect').value = savedLang();
$('langSelect').addEventListener('change', (e) => {
  try {
    if (e.target.value) localStorage.setItem(LANG_KEY, e.target.value);
    else localStorage.removeItem(LANG_KEY);
  } catch {
    return; // stockage indisponible : le choix ne pourrait pas être retenu
  }
  // Les noms de notes suivent la langue choisie ; ils restent réglables ensuite
  const next = pickLang(savedLang(), navigator.language);
  if (next !== lang) {
    $('noteNaming').value = next === 'fr' ? 'solfege' : 'letters';
    $('noteNaming').dispatchEvent(new Event('change'));
    location.reload();
  }
});

// Apparence : couleur des mains et décor
for (const hand of ['R', 'L']) {
  const sel = $(`color${hand}`);
  sel.innerHTML = Object.entries(HAND_PALETTE).map(([k, p]) => `<option value="${k}">${p.label}</option>`).join('');
  sel.value = DEFAULT_HANDS[hand];
  sel.addEventListener('change', () => applyHandColor(hand, sel.value));
  applyHandColor(hand, sel.value);
}
$('backdrop').innerHTML = Object.entries(BACKDROPS).map(([k, b]) => `<option value="${k}">${b.label}</option>`).join('');
$('backdrop').addEventListener('change', () => applyBackdrop(renderer, $('backdrop').value));
$('lookahead').addEventListener('input', (e) => {
  renderer.lookahead = +e.target.value;
  paintRange(e.target);
});
$('scoreSpace').addEventListener('input', (e) => {
  scoreView.stretch = +e.target.value;
  scoreView.layout();
  paintRange(e.target);
});

// Remplissage des curseurs (partie à gauche du bouton en blanc)
function paintRange(el) {
  const p = ((el.value - el.min) / (el.max - el.min)) * 100;
  el.style.setProperty('--p', `${p}%`);
}
// --- Partition ---
const scoreView = new ScoreView($('scoreCanvas'));
const pageView = new PageView($('pageCanvas'));
let view = 'notes'; // 'notes' | 'both' | 'score'
let scoreFor = null; // morceau dont la partition est affichée

let userView = 'notes'; // affichage choisi par l'utilisateur (la lecture à vue impose la partition seule)
function setView(v, save = true) {
  view = v;
  if (save) userView = v;
  setActive($('viewSeg'), $('viewSeg').querySelector(`[data-view="${v}"]`));
  syncLayout();
  if (save) savePrefs();
}
$('viewSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) setView(b.dataset.view);
});

// Construit la partition du morceau en cours (une seule fois par morceau)
function ensureScore() {
  const song = player.song;
  if (!song || scoreFor === song) return;
  try {
    const score = buildScore(song, song.meta);
    scoreView.setScore(score);
    pageView.setScore(score);
    scoreFor = song;
  } catch (err) {
    console.error(err);
    toast(tr('Impossible d’afficher la partition de ce morceau.'));
    setView('notes');
  }
}

// Répartition de l'écran : barres du haut, partition, notes qui tombent, clavier
function syncLayout() {
  const chromeH = $('chrome').getBoundingClientRect().height;
  const root = document.documentElement.style;
  // Écran bas (téléphone en paysage) : la partition et les notes passent avant le bas des mains
  const room = renderer.h - chromeH - renderer.kbH;
  const palmMax = Math.max(0, room - (view === 'both' ? 190 : view === 'notes' ? 80 : 150));
  if (renderer.palmMax !== palmMax) {
    renderer.palmMax = palmMax;
    renderer.layout();
  }
  root.setProperty('--kb-h', `${renderer.bottomH}px`);
  const canScore = !!player.song && $('library').hidden && !reading.trainer;
  const isSheet = !!player.song?.sheet;
  const showSheet = isSheet && view !== 'notes' && canScore;
  const showScore = (view === 'both' || view === 'score') && canScore && !isSheet;
  const showPages = view === 'pages' && canScore && !isSheet;
  $('sheetWrap').hidden = !showSheet;
  $('sheetWrap').classList.toggle('full', showSheet && view === 'pages');
  $('scoreWrap').hidden = !showScore;
  $('pageWrap').hidden = !showPages;
  document.body.classList.toggle('page-view', showPages);
  if (showPages) {
    ensureScore();
    pageView.resize();
  }
  let inset = chromeH;
  if (showScore || (showSheet && view !== 'pages')) {
    const avail = renderer.h - chromeH - renderer.bottomH;
    const h = view === 'score'
      ? Math.max(130, Math.min(avail - 24, 440))
      : Math.max(130, Math.min(avail * 0.46, 300));
    root.setProperty('--score-h', `${Math.round(h)}px`);
    inset = chromeH + h + 16;
    if (showScore) {
      ensureScore();
      scoreView.resize();
    }
  }
  renderer.topInset = inset;
  renderer.clipTop = inset > chromeH ? inset - 8 : 0;
  root.setProperty('--notes-top', `${inset}px`);
}

// Partition en pages : toucher une mesure pour s'y rendre
$('pageCanvas').addEventListener('pointerdown', (e) => {
  if (!player.song || !scoreFor) return;
  const r = $('pageCanvas').getBoundingClientRect();
  if (fix.on) {
    selectFix(pageView.noteAt(e.clientX - r.left, e.clientY - r.top), false);
    return;
  }
  const bar = pageView.barAtPoint(e.clientX - r.left, e.clientY - r.top, player.time);
  if (bar) onTap(e, bar.sec - 0.05);
});
new ResizeObserver(() => {
  if (!$('pageWrap').hidden) pageView.resize();
}).observe($('pageWrap'));
$('pageZoom').addEventListener('change', (e) => {
  pageView.zoom = +e.target.value || 1;
  pageView.layout();
});

// Toucher la partition : aller au début de cette mesure
$('scoreCanvas').addEventListener('pointerdown', (e) => {
  if (!player.song || !scoreFor) return;
  const r = $('scoreCanvas').getBoundingClientRect();
  const bar = scoreView.barAtX(e.clientX - r.left, player.time);
  if (bar) onTap(e, bar.sec - 0.05);
});

// --- Double toucher à gauche ou à droite : reculer ou avancer de 10 secondes ---
const skipTaps = new SkipTaps();
const songLoop = () => (player.loopActive ? player.loop : null);
let skipHintTimer = 0;
function canSkip(e) {
  return e.isPrimary && !(e.button > 0) && inGestureZone(e);
}
function inGestureZone(e) {
  if (!player.song || !$('library').hidden) return false;
  if (editing || fix.on || fingerEdit.on || freePlay.on || improv.on || reading.trainer || drill.trainer) return false;
  if (e.target === canvas) return pointerKey(e) === null; // les touches du clavier restent jouables
  return e.target === $('scoreCanvas') || e.target === $('pageCanvas') || $('sheetLines').contains(e.target);
}
function skipBy(dir, from) {
  player.seek(skipTarget(from, dir, player.startTime, player.endTime, songLoop()));
  updateStats();
  const hint = $('skipHint');
  hint.textContent = dir < 0 ? `◀◀ ${SKIP_SECONDS} s` : `${SKIP_SECONDS} s ▶▶`;
  hint.classList.remove('center');
  hint.classList.toggle('right', dir > 0);
  hint.hidden = false;
  clearTimeout(skipHintTimer);
  skipHintTimer = setTimeout(() => (hint.hidden = true), 700);
}
// En capture : le deuxième toucher ne doit pas aussi déplacer la lecture à la mesure touchée
$('stage').addEventListener('pointerdown', (e) => {
  if (e.isPrimary) touches.clear();
  if (e.pointerType === 'touch' && inGestureZone(e) && !$('sheetLines').contains(e.target)) {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size > 1) {
      e.stopPropagation();
      if (touches.size === 2) startPinch(e.target);
      return;
    }
  }
  if (!canSkip(e)) return skipTaps.reset();
  const skip = skipTaps.down(e.pointerId, e.clientX, e.clientY, e.timeStamp, window.innerWidth, player.time);
  if (!skip) return startScrub(e);
  e.stopPropagation();
  undoTapPlay();
  skipBy(skip.dir, skip.from);
}, true);
window.addEventListener('pointermove', (e) => skipTaps.move(e.pointerId, e.clientX, e.clientY));
window.addEventListener('pointerup', (e) => skipTaps.up(e.pointerId, e.timeStamp));
window.addEventListener('pointercancel', () => skipTaps.reset());

// --- Glisser sur les notes ou la partition : avancer ou reculer finement ---
const touches = new Map(); // doigts posés sur les notes ou la partition
const SCRUB_START = 10; // px : en deçà, c'est un toucher
const WIDTH_SECONDS = 30; // glissement horizontal hors partition défilante : durée parcourue en traversant l'écran
let scrub = null; // { id, x, y, t0, from, target, moved, vertical, resume, tap }

function startScrub(e) {
  if ($('sheetLines').contains(e.target)) return; // les paroles défilent déjà sous le doigt
  scrub = { id: e.pointerId, x: e.clientX, y: e.clientY, t0: player.time, from: player.time, target: e.target, moved: false, resume: false, tap: null };
  clearTimeout(pressTimer);
  pressTimer = setTimeout(startBarPick, PRESS_MS);
}
// Toucher une mesure : on s'y rend au lâcher, si le doigt n'a pas glissé
function onTap(e, t) {
  if (scrub?.id === e.pointerId) scrub.tap = t;
  else {
    player.seek(Math.max(player.startTime, t));
    updateStats();
  }
}
// Le contenu reste sous le doigt : les notes descendent, la partition défile vers la gauche
function scrubTime(dx, dy) {
  if (scrub.vertical) return scrub.t0 + dy / renderer.pps;
  if (scrub.target === $('scoreCanvas')) return scoreView.timeAtDrag(dx, scrub.t0) ;
  return scrub.t0 + (dx / window.innerWidth) * WIDTH_SECONDS;
}
window.addEventListener('pointermove', (e) => {
  if (scrub?.id !== e.pointerId) return;
  let dx = e.clientX - scrub.x;
  let dy = e.clientY - scrub.y;
  if (!scrub.moved) {
    const vertical = scrub.target === canvas && Math.abs(dy) >= Math.abs(dx);
    if (Math.abs(vertical ? dy : dx) < SCRUB_START) return;
    scrub.moved = true;
    clearTimeout(pressTimer);
    scrub.vertical = vertical;
    // On repart d'ici : pas d'à-coup au moment où le glissement commence
    scrub.x = e.clientX;
    scrub.y = e.clientY;
    scrub.t0 = player.time;
    dx = dy = 0;
    scrub.resume = player.playing;
    player.pause();
    scrub.target.setPointerCapture?.(e.pointerId);
    skipTaps.reset();
    document.body.classList.add('scrubbing');
  }
  player.seek(clampTime(scrubTime(dx, dy), player.startTime, player.endTime, songLoop()));
  const gap = player.time - scrub.from;
  centerHint(`${fmt(player.time)}  (${gap < 0 ? '−' : '+'}${Math.abs(gap).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s)`);
});
// Message au milieu de l'écran ; ms : durée d'affichage (sans durée, il reste)
function centerHint(text, ms = 0) {
  const hint = $('skipHint');
  hint.textContent = text;
  hint.classList.remove('right');
  hint.classList.add('center');
  hint.hidden = false;
  clearTimeout(skipHintTimer);
  if (ms) skipHintTimer = setTimeout(() => (hint.hidden = true), ms);
}
function endScrub(e) {
  if (scrub?.id !== e.pointerId) return;
  const s = scrub;
  scrub = null;
  clearTimeout(pressTimer);
  if (s.moved) {
    document.body.classList.remove('scrubbing');
    skipHintTimer = setTimeout(() => ($('skipHint').hidden = true), 400);
    if (s.resume && player.time < player.endTime) player.play();
    else if (s.resume) updatePlayButton();
    updateStats();
  } else if (s.tap !== null && e.type === 'pointerup') {
    player.seek(Math.max(player.startTime, s.tap));
    updateStats();
  } else if (s.target === canvas && e.type === 'pointerup' && skipTaps.last) tapPlay();
}
window.addEventListener('pointerup', endScrub);
window.addEventListener('pointercancel', endScrub);

// --- Toucher les notes qui tombent : lecture ou pause ---
// La pause est immédiate. La lecture attend de savoir si un deuxième toucher arrive (saut de 10 s).
const tapPlayer = { timer: 0, paused: false };
function tapPlay() {
  synth.ensure();
  if (tapPlayer.timer) return cancelTapPlay();
  tapPlayer.paused = player.playing;
  if (player.playing) {
    togglePlay();
    centerHint(tr('Pause'), 600);
    return;
  }
  tapPlayer.timer = setTimeout(() => {
    tapPlayer.timer = 0;
    if (player.playing || !$('library').hidden || document.querySelector('dialog[open]')) return;
    togglePlay();
    centerHint(tr('Lecture'), 600);
  }, 330);
}
function cancelTapPlay() {
  clearTimeout(tapPlayer.timer);
  tapPlayer.timer = 0;
}
// Le toucher était le premier d'un double toucher : la lecture reprend comme avant
function undoTapPlay() {
  cancelTapPlay();
  if (tapPlayer.paused && !player.playing) togglePlay();
  tapPlayer.paused = false;
}

// --- Appui long sur une mesure, puis glisser : boucle sur les mesures choisies ---
const PRESS_MS = 450;
let pressTimer = 0;
let barPick = null; // { id, target, x, y, x0, y0, from, to, moved, resume, old, timer }

function barAtPointer(target, x, y) {
  const r = target.getBoundingClientRect();
  let t = null;
  if (target === canvas) t = player.time + (renderer.kbTop - (y - r.top)) / renderer.pps;
  else if (scoreFor) {
    const bar = target === $('scoreCanvas') ? scoreView.barAtX(x - r.left, player.time) : pageView.barAtPoint(x - r.left, y - r.top, player.time);
    if (bar) t = bar.sec + 0.01;
  }
  return t === null ? null : songBars().barOf(t);
}
function startBarPick() {
  if (!scrub || scrub.moved || !songBars()) return;
  const { id, target, x, y } = scrub;
  const bar = barAtPointer(target, x, y);
  if (bar === null) return;
  scrub = null;
  skipTaps.reset();
  barPick = { id, target, x, y, x0: x, y0: y, from: bar, to: bar, moved: false, resume: player.playing, old: { ...player.loop }, timer: setInterval(scrollBarPick, 40) };
  player.pause();
  target.setPointerCapture?.(id);
  navigator.vibrate?.(15);
  showBarPick();
}
function showBarPick() {
  const bars = songBars();
  const s = barSpan(barPick.from, barPick.to, bars.first, bars.last);
  const { a, b } = sectionTimes(s, bars.range);
  player.clearLoop();
  player.setLoopA(a);
  player.setLoopB(b);
  centerHint(tr`Boucle : ${sectionLabel(s)}`);
}
function extendBarPick() {
  const bar = barAtPointer(barPick.target, barPick.x, barPick.y);
  if (bar === null || bar === barPick.to) return;
  barPick.to = bar;
  showBarPick();
}
// Doigt au bord : le morceau défile pour atteindre les mesures suivantes ou précédentes
function scrollBarPick() {
  const { target, x, y, moved } = barPick;
  if (!moved || target === $('pageCanvas')) return;
  const r = target.getBoundingClientRect();
  let dir = 0;
  if (target === canvas) dir = y - r.top < renderer.topInset + 40 ? 1 : y - r.top > renderer.kbTop - 30 ? -1 : 0;
  else dir = x > r.right - 45 ? 1 : x < r.left + scoreView.headerW + 15 ? -1 : 0;
  if (!dir) return;
  player.seek(clampTime(player.time + dir * 0.1, player.startTime, player.endTime));
  extendBarPick();
}
window.addEventListener('pointermove', (e) => {
  if (barPick?.id !== e.pointerId) return;
  barPick.x = e.clientX;
  barPick.y = e.clientY;
  if (Math.hypot(barPick.x - barPick.x0, barPick.y - barPick.y0) > 15) barPick.moved = true;
  if (barPick.moved) extendBarPick();
});
function endBarPick(keep) {
  const { timer, old, resume } = barPick;
  clearInterval(timer);
  barPick = null;
  if (keep) {
    player.jumpToLoopStart();
    skipHintTimer = setTimeout(() => ($('skipHint').hidden = true), 900);
  } else {
    player.loop = old;
    $('skipHint').hidden = true;
  }
  if (resume) player.play();
  updateLoopUI();
  updatePlayButton();
  updateStats();
}
window.addEventListener('pointerup', (e) => barPick?.id === e.pointerId && endBarPick(true));
window.addEventListener('pointercancel', (e) => barPick?.id === e.pointerId && endBarPick(false));
$('stage').addEventListener('contextmenu', (e) => e.target.tagName === 'CANVAS' && e.preventDefault());

// --- Pincer : espacer ou resserrer les notes, agrandir la partition en pages ---
let pinch = null; // { dist, input, from }
const pinchDist = () => {
  const [p, q] = [...touches.values()];
  return Math.max(20, Math.hypot(p.x - q.x, p.y - q.y));
};
function startPinch(target) {
  if (barPick) endBarPick(false);
  if (scrub) endScrub({ pointerId: scrub.id, type: 'pointercancel' });
  skipTaps.reset();
  cancelTapPlay();
  const input = $(target === canvas ? 'lookahead' : target === $('scoreCanvas') ? 'scoreSpace' : 'pageZoom');
  pinch = { dist: pinchDist(), input, from: +input.value };
}
window.addEventListener('pointermove', (e) => {
  const p = touches.get(e.pointerId);
  if (!p) return;
  p.x = e.clientX;
  p.y = e.clientY;
  if (!pinch) return;
  const { input, from } = pinch;
  let ratio = pinchDist() / pinch.dist;
  if (input.id === 'lookahead') ratio = 1 / ratio; // notes plus espacées = moins de secondes à l'écran
  const v = input.tagName === 'SELECT'
    ? nearest([...input.options].map((o) => +o.value), from * ratio)
    : pinchValue(from, ratio, +input.min, +input.max);
  if (Math.abs(v - input.value) < 0.02) return;
  input.value = v;
  input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input'));
});
for (const type of ['pointerup', 'pointercancel']) {
  window.addEventListener(type, (e) => {
    touches.delete(e.pointerId);
    if (touches.size < 2) pinch = null;
  });
}

// --- Correction de la partition (partition en pages) ---
function fixable(e) {
  return !!e?.data && !isMusicXml(e) && e.kind !== 'sheet';
}
const fixRef = (n) => ({ part: n.part ?? 0, midi: n.midi, start: n.start });
const handPart = (hand) => (current?.assign || []).indexOf(hand);

function setFix(on) {
  if (on && (!player.song || !current || !fixable(current))) {
    toast(tr('Ouvrez un morceau importé (MIDI ou PDF) pour corriger sa partition.'));
    return;
  }
  if (on && simpleOf(current)) {
    setSimple(0); // la correction porte sur la vraie partition
    toast(tr('Retour à la version originale pour corriger la partition.'));
  }
  if (on && heat.on) setHeat(false);
  if (on && fingerEdit.on) setFingerEdit(false);
  fix.on = on;
  fix.adding = false;
  fix.undo = [];
  if (on) {
    if (player.playing) togglePlay();
    if (view !== 'pages') setView('pages', false);
    $('settingsDialog').open && $('settingsDialog').close();
    $('endCard').hidden = true;
    const first = player.song.notes.find((n) => n.start >= player.time - 0.01 && !n.hidden);
    fix.sel = null;
    if (first) selectFix(first, false);
  } else {
    fix.sel = null;
    if (view !== userView) setView(userView, false);
  }
  document.body.classList.toggle('fixing', on);
  $('fixBar').hidden = !on;
  $('btnFix').classList.toggle('active', on);
  updateFixBar();
}

function selectFix(n, follow = true) {
  fix.sel = n || null;
  fix.adding = false;
  if (n) {
    soundOn(n.midi, 80);
    setTimeout(() => soundOff(n.midi), 350);
    // La page suit la note choisie
    if (follow && pageView.score) {
      const sys = pageView.systemAt(beatAt(pageView.score.meta, n.start));
      const shown = pageView.visible(beatAt(pageView.score.meta, player.time)).out.some((o) => o.k === sys);
      if (!shown) player.seek(Math.max(player.startTime, n.start - 0.01));
    }
  }
  updateFixBar();
}

function updateFixBar() {
  if (!fix.on) return;
  const n = fix.sel;
  for (const b of $('fixTools').querySelectorAll('button')) b.disabled = !n;
  $('btnFixUndo').disabled = !fix.undo.length;
  $('btnFixAdd').classList.toggle('armed', fix.adding);
  const meta = player.song?.meta;
  if (!n) {
    $('fixName').textContent = '—';
    $('fixHint').textContent = tr('Touchez une note de la partition pour la corriger.');
    for (const b of $('fixDurations').querySelectorAll('button')) b.classList.remove('active');
    return;
  }
  $('fixName').textContent = noteName(n.midi);
  const v = meta?.tempo?.length ? noteValue(meta, n) : null;
  fix.dot = !!v?.dotted;
  for (const b of $('fixDurations').querySelectorAll('button')) {
    if (b.dataset.dot) b.classList.toggle('active', fix.dot);
    else b.classList.toggle('active', !!v && +b.dataset.beats === v.base);
    if (!meta?.tempo?.length) b.disabled = true;
  }
  const r = handPart('R');
  const l = handPart('L');
  $('btnFixHandR').disabled = r < 0 || l < 0 || (n.part ?? 0) === r;
  $('btnFixHandL').disabled = r < 0 || l < 0 || (n.part ?? 0) === l;
  const hand = n.hand === 'R' ? tr('main droite') : n.hand === 'L' ? tr('main gauche') : tr('accompagnement');
  $('fixHint').textContent = fix.adding
    ? tr('Jouez la note à ajouter à cet accord (au piano ou sur les touches à l’écran).')
    : tr`${noteName(n.midi)}, ${hand}. Jouez la bonne note au piano pour la remplacer, ou utilisez les boutons. Changer la durée décale la suite de la mesure.`;
}

// Applique une correction : fichier réécrit, morceau rechargé, note gardée sélectionnée
async function applyFix(op) {
  if (!fix.sel || !current) return;
  const src = sourceOf(current);
  src.parts.forEach((p, k) => {
    for (const n of p.notes) {
      const f = current.fingers?.[fingerKey({ ...n, part: k })];
      if (f) n.finger = f;
    }
  });
  let res;
  try {
    res = fixNote(src.parts, src.meta, fixRef(fix.sel), op);
  } catch (err) {
    toast(err.message);
    return;
  }
  const before = { data: current.data, fingers: current.fingers, ref: fixRef(fix.sel) };
  if (!(await writeFixed(res.parts, src.meta, res.ref, src.parts.length))) return;
  fix.undo.push(before);
  if (fix.undo.length > 60) fix.undo.shift();
  updateFixBar();
}

async function writeFixed(parts, meta, ref, partCount) {
  const tracks = parts.map((p) => ({ name: p.name, notes: p.notes }));
  const bytes = writeMidi(tracks, { title: current.title, meta });
  const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  let back;
  try {
    back = parseMidi(data);
  } catch {
    back = null;
  }
  if (!back || back.parts.length !== partCount) {
    toast(tr('Cette correction ne peut pas être enregistrée pour ce morceau.'));
    return false;
  }
  const fingers = carryFingers(parts, back.parts, fingerKey);
  await reloadFixed(data, Object.keys(fingers).length ? fingers : undefined, ref);
  return true;
}

async function reloadFixed(data, fingers, ref) {
  Object.assign(current, { data, size: data.byteLength, format: 'midi', edited: Date.now() });
  if (fingers) current.fingers = fingers;
  else delete current.fingers;
  delete current.errors; // les notes ont changé : la carte des erreurs repart de zéro
  const t = player.time;
  const src = sourceOf(current);
  const song = buildSong(current.title, src.parts, current.assign);
  song.meta = src.meta;
  song.tracks = trackSettings(src.parts, current.tracks);
  applyFingers(song, current.fingers);
  fix.reloading = true;
  try {
    loadSong(song);
  } finally {
    fix.reloading = false;
  }
  ensureScore();
  player.seek(Math.max(player.startTime, Math.min(t, player.endTime)));
  current.duration = song.duration;
  current.noteCount = song.notes.length;
  fix.sel = ref ? song.notes.find((n) => (n.part ?? 0) === ref.part && n.midi === ref.midi && Math.abs(n.start - ref.start) < 0.02) || null : null;
  library.put(current).catch(() => toast(tr('Impossible d’enregistrer sur cet appareil.')));
}

function fixKey(midi) {
  if (!fix.sel) return;
  if (fix.adding) applyFix({ type: 'add', midi });
  else if (midi !== fix.sel.midi) applyFix({ type: 'pitch', midi });
}

function stepFix(dir) {
  const notes = player.song?.notes.filter((n) => !n.hidden) || [];
  if (!notes.length) return;
  if (!fix.sel) return selectFix(notes[0]);
  const i = notes.indexOf(fix.sel);
  selectFix(notes[Math.max(0, Math.min(notes.length - 1, i + dir))]);
}

$('btnFix').onclick = () => setFix(!fix.on);
$('btnSongFix').onclick = () => setFix(true);
$('btnFixDone').onclick = () => {
  const n = fix.undo.length;
  setFix(false);
  if (n) toast(tr`Partition corrigée (${n} modification${n > 1 ? 's' : ''}), enregistrée sur vos appareils.`);
};
$('btnFixUp').onclick = () => fix.sel && applyFix({ type: 'pitch', midi: fix.sel.midi + 1 });
$('btnFixDown').onclick = () => fix.sel && applyFix({ type: 'pitch', midi: fix.sel.midi - 1 });
$('btnFixDelete').onclick = () => applyFix({ type: 'delete' });
$('btnFixHandR').onclick = () => applyFix({ type: 'part', to: handPart('R') });
$('btnFixHandL').onclick = () => applyFix({ type: 'part', to: handPart('L') });
$('btnFixAdd').onclick = () => {
  fix.adding = !fix.adding;
  updateFixBar();
};
$('btnFixPrev').onclick = () => stepFix(-1);
$('btnFixNext').onclick = () => stepFix(1);
$('fixDurations').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || b.disabled || !fix.sel) return;
  const v = noteValue(player.song.meta, fix.sel);
  if (b.dataset.dot) {
    if (!v.base) return toast(tr('Choisissez d’abord une valeur (noire, croche…).'));
    applyFix({ type: 'duration', beats: v.base * (fix.dot ? 1 : 1.5) });
  } else applyFix({ type: 'duration', beats: +b.dataset.beats * (fix.dot ? 1.5 : 1) });
});
$('btnFixUndo').onclick = async () => {
  const last = fix.undo.pop();
  if (!last) return;
  await reloadFixed(last.data, last.fingers, last.ref);
  updateFixBar();
};
window.addEventListener('keydown', (e) => {
  if (!fix.on || document.querySelector('dialog[open]') || ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target?.tagName)) return;
  const acts = {
    ArrowUp: () => $('btnFixUp').click(),
    ArrowDown: () => $('btnFixDown').click(),
    ArrowLeft: () => stepFix(-1),
    ArrowRight: () => stepFix(1),
    Delete: () => $('btnFixDelete').click(),
    Backspace: () => $('btnFixDelete').click(),
    Escape: () => $('btnFixDone').click(),
  };
  if (e.key === 'z' && (e.ctrlKey || e.metaKey)) acts.z = () => $('btnFixUndo').click();
  const act = acts[e.key === 'z' ? 'z' : e.key];
  if (!act) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (fix.sel || !/Arrow(Up|Down)|Delete|Backspace/.test(e.key)) act();
}, true);

// --- Carte des erreurs ---
player.onWrong = (notes) => {
  for (const n of notes) sessionErrors.set(n, (sessionErrors.get(n) || 0) + 1);
};
player.onMiss = (n) => sessionErrors.set(n, (sessionErrors.get(n) || 0) + 1);

// Ajoute les erreurs de la séance à celles du morceau (enregistrées et synchronisées)
function saveSessionErrors() {
  if (!sessionErrors.size) return;
  const entry = current;
  const song = player.song;
  const errs = sessionErrors;
  sessionErrors = new Map();
  if (!entry || !song || !song.notes.includes(errs.keys().next().value)) return;
  const session = {};
  for (const [n, v] of errs) session[fingerKey(n)] = (session[fingerKey(n)] || 0) + v;
  entry.errors = mergeErrors(entry.errors, session);
  library.put(entry).catch(() => {});
}

function setHeat(on) {
  if (on && (!player.song || !current)) {
    toast(tr('Ouvrez un morceau de la bibliothèque pour voir sa carte des erreurs.'));
    return;
  }
  if (on) {
    saveSessionErrors();
    if (fix.on) setFix(false);
    if (player.playing) togglePlay();
    if (view !== 'pages') setView('pages', false);
    ensureScore();
    $('settingsDialog').open && $('settingsDialog').close();
    $('endCard').hidden = true;
    const errors = current.errors || {};
    const notes = new Map();
    let max = 0;
    for (const n of player.song.notes) {
      const v = errors[fingerKey(n)];
      if (v) {
        notes.set(n, v);
        max = Math.max(max, v);
      }
    }
    const top = Math.max(3, max);
    for (const [n, v] of notes) notes.set(n, Math.max(0.15, v / top));
    const score = pageView.score;
    const ranked = score ? hardestBars(player.song.notes, errors, fingerKey, score.bars, score.meta) : [];
    const barTop = Math.max(4, ranked[0]?.errors || 0);
    heat.notes = notes;
    heat.bars = new Map(ranked.map((b) => [b.bar, b.errors / barTop]));
    heat.worst = ranked[0] || null;
    if (!ranked.length) $('heatHint').textContent = tr('Aucune erreur enregistrée pour ce morceau : jouez-le en mode Apprendre ou En rythme, la carte se remplira.');
    else {
      const list = ranked.slice(0, 4).map((b) => b.num);
      const names = list.length > 1 ? tr`${list.slice(0, -1).join(', ')} et ${list[list.length - 1]}` : `${list[0]}`;
      $('heatHint').textContent = tr`Erreurs de vos dernières séances (les plus anciennes s’estompent). ${list.length > 1 ? tr('Mesures les plus difficiles') : tr('Mesure la plus difficile')} : ${names}. Touchez une mesure pour vous y rendre.`;
      // Première mesure difficile à l'écran
      const bar = score.bars[ranked[0].bar];
      const t = secAt(score.meta, bar.beat);
      const shown = pageView.visible(beatAt(score.meta, player.time)).out.some((o) => o.k === pageView.systemAt(bar.beat));
      if (!shown) player.seek(Math.max(player.startTime, t - 0.01));
    }
    $('btnHeatLoop').hidden = !heat.worst;
    if (heat.worst) $('btnHeatLoop').textContent = tr`Travailler la mesure ${heat.worst.num} en boucle`;
    $('btnHeatClear').hidden = !ranked.length;
  } else {
    heat.notes = heat.bars = heat.worst = null;
    if (view !== userView && !fix.on) setView(userView, false);
  }
  heat.on = on;
  document.body.classList.toggle('heat-map', on);
  $('heatBar').hidden = !on;
}

$('btnHeat').onclick = () => setHeat(!heat.on);
$('btnSongHeat').onclick = () => setHeat(true);
$('btnEndHeat').onclick = () => setHeat(true);
$('btnHeatDone').onclick = () => setHeat(false);
$('btnHeatClear').onclick = async () => {
  const ok = await ask({ title: tr('Effacer la carte des erreurs ?'), message: tr('Les erreurs enregistrées pour ce morceau seront oubliées.'), okLabel: tr('Effacer'), danger: true });
  if (!ok || !current) return;
  delete current.errors;
  library.put(current).catch(() => {});
  setHeat(false);
  toast(tr('Carte des erreurs effacée.'));
};
$('btnHeatLoop').onclick = () => {
  const score = pageView.score;
  const w = heat.worst;
  if (!score || !w) return;
  const bar = score.bars[w.bar];
  setHeat(false);
  // Boucle sur la mesure, en commençant un peu avant pour s'y préparer
  player.loop.a = null;
  player.loop.b = null;
  player.setLoopA(Math.max(player.startTime, secAt(score.meta, bar.beat) - 0.05));
  player.setLoopB(secAt(score.meta, bar.beat + bar.len) - 0.02);
  player.jumpToLoopStart();
  updateLoopUI();
  updateStats();
  toast(tr`Boucle sur la mesure ${w.num} : touchez lecture pour la travailler.`);
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden) saveSessionErrors();
});

// --- Lecture de notes ---
const READ_KEY = 'notes-filantes-reading';
const readingView = new ReadingView($('readCanvas'));
const reading = {
  trainer: null,
  clef: 'treble',
  level: 1,
  length: 20,
  state: 'idle',
  changedAt: 0,
  hint: false,
  alter: 0,
  hintKeys: new Map(),
  saved: { stats: {}, best: {} },
};
try {
  Object.assign(reading.saved, JSON.parse(localStorage.getItem(READ_KEY) || '{}'));
  for (const k of ['clef', 'level', 'length']) if (reading.saved[k]) reading[k] = reading.saved[k];
} catch {
  /* données illisibles : on repart de zéro */
}
function saveReading() {
  try {
    localStorage.setItem(READ_KEY, JSON.stringify({ ...reading.saved, clef: reading.clef, level: reading.level, length: reading.length }));
  } catch {
    /* stockage indisponible */
  }
}
const CLEF_LABELS = { treble: tr('Clé de sol'), bass: tr('Clé de fa'), both: tr('Les deux clés') };

function renderReadingSetup() {
  setActive($('readClefSeg'), $('readClefSeg').querySelector(`[data-clef="${reading.clef}"]`));
  setActive($('readLevelSeg'), $('readLevelSeg').querySelector(`[data-level="${reading.level}"]`));
  setActive($('readLengthSeg'), $('readLengthSeg').querySelector(`[data-length="${reading.length}"]`));
  $('readLevelHint').textContent = READING_LEVELS[reading.level];
  const best = reading.saved.best[`${reading.clef}-${reading.level}`];
  $('readBest').textContent = best != null ? tr`Votre record à ce niveau : ${best} % du premier coup.` : '';
}
$('readClefSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  reading.clef = b.dataset.clef;
  saveReading();
  renderReadingSetup();
});
$('readLevelSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  reading.level = +b.dataset.level;
  saveReading();
  renderReadingSetup();
});
$('readLengthSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  reading.length = +b.dataset.length;
  saveReading();
  renderReadingSetup();
});

// Boutons des noms de notes (Do … Si)
LETTERS.forEach((name, letter) => {
  const b = document.createElement('button');
  b.textContent = name;
  b.dataset.letter = letter;
  $('readingNames').append(b);
});
$('readingNames').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || !reading.trainer) return;
  synth.ensure();
  const ok = readingAnswer({ letter: +b.dataset.letter, alter: reading.alter });
  b.classList.remove('ok', 'bad');
  void b.offsetWidth;
  b.classList.add(ok ? 'ok' : 'bad');
  setTimeout(() => b.classList.remove('ok', 'bad'), 450);
});
$('readingAlter').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  reading.alter = +b.dataset.alter;
  setActive($('readingAlter'), b);
});
function resetAlter() {
  reading.alter = 0;
  setActive($('readingAlter'), $('readingAlter').querySelector('[data-alter="0"]'));
}

function startReading() {
  synth.ensure();
  if (player.playing) togglePlay();
  reading.trainer = new ReadingTrainer({ clef: reading.clef, level: reading.level, length: activeLesson?.type === 'reading' ? activeLesson.length : reading.length, stats: reading.saved.stats });
  showLibrary(false);
  document.body.classList.add('in-reading');
  $('reading').hidden = false;
  $('readingPlay').hidden = false;
  $('readingEnd').hidden = true;
  $('readingAlter').hidden = reading.level < 3;
  $('readingConfig').textContent = tr`${CLEF_LABELS[reading.clef]} · Niveau ${reading.level}`;
  $('readingTotal').textContent = reading.trainer.length;
  if (activeLesson?.type === 'reading') $('readingConfig').textContent = lessonLabel(activeLesson);
  resetAlter();
  setReadingState('idle');
  setFeedback(tr('Jouez cette note sur le piano, ou touchez son nom.'), '');
  updateReadingStats();
  // Clavier : moins haut, et juste l'étendue des notes de l'exercice
  renderer.kbFrac = 0.22;
  renderer.layout();
  if (!$('fullKeyboard').checked) {
    const midis = reading.trainer.pool.map((n) => n.midi);
    renderer.setRange(Math.min(...midis) - 2, Math.max(...midis) + 2);
  }
  syncLayout();
  requestAnimationFrame(() => readingView.resize());
}

function closeReading(backToLibrary = true) {
  reading.trainer = null;
  reading.hintKeys = new Map();
  renderer.kbFrac = 0.3;
  $('reading').hidden = true;
  document.body.classList.remove('in-reading');
  applyKeyboardRange();
  if (backToLibrary) {
    showLibrary(true);
    setLibTab('reading');
  }
}

function setReadingState(state) {
  reading.state = state;
  reading.changedAt = performance.now();
}
function setFeedback(text, cls) {
  $('readingFeedback').textContent = text;
  $('readingFeedback').className = `reading-feedback ${cls}`;
}

// Réponse (piano ou nom) : renvoie true si elle est juste
function readingAnswer(a) {
  const t = reading.trainer;
  if (!t || t.done || !t.current) return false;
  const res = t.answer(a);
  if (!res) return false;
  if (res.correct) {
    const name = readingName(res.expected);
    setFeedback(res.firstTry ? tr`${name} : bravo !` : tr`${name} : c’est ça.`, 'ok');
    if (a.letter !== undefined) {
      // Réponse par le nom : on fait entendre la note
      soundOn(res.expected.midi, 80);
      setTimeout(() => soundOff(res.expected.midi), 500);
    }
    reading.hint = false;
    reading.hintKeys = new Map();
    reading.prev = res.expected;
    progress.addNotes(1);
    setReadingState('ok');
    resetAlter();
    if (fxOn()) {
      const k = renderer.keys.get(res.expected.midi);
      if (k) effects.burst(k.x + k.w / 2, renderer.kbTop, 'rgba(48,209,88,1)', { count: 18, power: 0.8 });
    }
    if (t.done) finishReading();
  } else {
    const n = res.expected;
    setFeedback(res.sameName ? tr('Bonne note, mais pas à la bonne octave.') : tr('Ce n’est pas cette note. Réessayez !'), 'bad');
    setReadingState('bad');
    if (t.mistakesOnCurrent >= 2) {
      reading.hint = true;
      reading.hintKeys = new Map([[n.midi, n.clef === 'bass' ? 'L' : 'R']]);
      setFeedback(tr`C’est un ${readingName(n)} : jouez-le pour continuer.`, 'bad');
    }
  }
  updateReadingStats();
  return res.correct;
}

function updateReadingStats() {
  const t = reading.trainer;
  if (!t) return;
  $('readingCount').textContent = t.count;
  $('readingBar').style.width = `${(t.count / t.length) * 100}%`;
  const avg = t.times.length ? (t.times.reduce((x, y) => x + y, 0) / t.times.length).toFixed(1).replace('.', decimal) : '–';
  $('readingStats').innerHTML = `<span>${tr`Du premier coup`} <b>${t.firstTry}</b></span><span>${tr`Série`} <b>${t.streak}</b></span><span>${tr`Temps moyen`} <b>${avg} s</b></span>`;
}

function finishReading() {
  const t = reading.trainer;
  const r = t.results;
  const key = `${reading.clef}-${reading.level}`;
  const prev = reading.saved.best[key];
  if (prev == null || r.accuracy > prev) reading.saved.best[key] = r.accuracy;
  saveReading();
  progress.record({ kind: 'reading', clef: reading.clef, level: reading.level, pct: r.accuracy, avgTime: Math.round(r.avgTime * 10) / 10 });
  $('btnReadingLesson').hidden = true;
  if (activeLesson?.type === 'reading' && activeLesson.clef === reading.clef && activeLesson.level === reading.level) lessonResult(r.accuracy, 'btnReadingLesson');
  $('readingPlay').hidden = true;
  $('readingEnd').hidden = false;
  $('readingPct').textContent = r.accuracy;
  $('readingEndTitle').textContent = r.accuracy >= 95 ? tr('Lecture parfaite !') : r.accuracy >= 80 ? tr('Très bonne lecture') : r.accuracy >= 60 ? tr('Bien, continuez !') : tr('Ça viendra avec la pratique');
  const avg = r.avgTime ? tr`${r.avgTime.toFixed(1).replace('.', decimal)} s par note` : '';
  const record = prev == null ? tr('Premier record à ce niveau.') : r.accuracy > prev ? tr`Nouveau record ! Avant : ${prev} %.` : tr`Record : ${prev} %.`;
  $('readingEndStats').textContent = [tr`${r.firstTry} / ${r.total} du premier coup`, avg, tr`meilleure série : ${r.bestStreak}`].filter(Boolean).join(' · ') + `. ${record}`;
  // Do central : Do3 en français, C4 en anglais
  const review = [...new Set(r.toReview.map((n) => tr`${readingName(n)}${Math.floor(n.step / 7) - (lang === 'fr' ? 1 : 0)} (clé de ${n.clef === 'treble' ? tr('sol') : tr('fa')})`))];
  $('readingReview').textContent = review.length ? tr`À revoir : ${review.slice(0, 8).join(', ')}.` : tr('Aucune erreur : passez au niveau suivant !');
  if (r.accuracy >= 90 && fxOn()) effects.celebrate(renderer.w, renderer.kbTop, CELEBRATION_COLORS);
}

function drawReading(now) {
  const t = reading.trainer;
  const since = (now - reading.changedAt) / 1000;
  // Après une bonne réponse, la note juste s'efface puis la suivante arrive
  let note = t.current;
  let state = reading.state;
  if (state === 'ok' && since < 0.35 && reading.prev) note = reading.prev;
  else if (state === 'ok') state = 'idle';
  readingView.draw({ note, clef: reading.clef, state, since: state === 'idle' && reading.state === 'ok' ? since - 0.35 : since, hint: reading.hint });
}

$('btnReadingStart').onclick = () => {
  setLesson(null);
  startReading();
};
$('btnReadingAgain').onclick = startReading;
$('btnReadingOptions').onclick = () => closeReading(true);
$('btnCloseReading').onclick = () => closeReading(true);
new ResizeObserver(() => readingView.resize()).observe($('readCanvas'));


// --- Lecture à vue ---
let sight = null; // { level, mode } pendant un exercice de lecture à vue
const sightPrefs = { level: 1, mode: 'wait' };
try {
  Object.assign(sightPrefs, JSON.parse(localStorage.getItem('notes-filantes-sight') || '{}'));
} catch {
  /* préférences illisibles */
}
function saveSightPrefs() {
  try {
    localStorage.setItem('notes-filantes-sight', JSON.stringify(sightPrefs));
  } catch {
    /* stockage indisponible */
  }
}

function renderSightSetup() {
  setActive($('sightLevelSeg'), $('sightLevelSeg').querySelector(`[data-level="${sightPrefs.level}"]`));
  setActive($('sightModeSeg'), $('sightModeSeg').querySelector(`[data-mode="${sightPrefs.mode}"]`));
  $('sightLevelHint').textContent = SIGHT_LEVELS[sightPrefs.level];
  const stats = progress.byLevel('sight').find((x) => x.level === sightPrefs.level);
  $('sightBest').textContent = stats
    ? tr`Niveau ${sightPrefs.level} : ${stats.sessions} morceau${stats.sessions > 1 ? 'x' : ''} déchiffré${stats.sessions > 1 ? 's' : ''}, meilleur résultat ${stats.best} %.`
    : '';
}
$('sightLevelSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  sightPrefs.level = +b.dataset.level;
  saveSightPrefs();
  renderSightSetup();
});
$('sightModeSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  sightPrefs.mode = b.dataset.mode;
  saveSightPrefs();
  renderSightSetup();
});

function startSight() {
  synth.ensure();
  const g = generateSight(sightPrefs.level, (Date.now() ^ (Math.random() * 1e9)) >>> 0);
  const song = buildSong(g.title, g.parts, g.parts.map((_, i) => (i ? 'L' : 'R')));
  song.meta = g.meta;
  current = null; // pas enregistré dans la bibliothèque
  sight = { level: sightPrefs.level };
  if (reading.trainer) closeReading(false);
  loadSong(song);
  setMode(sightPrefs.mode);
  setHands('RL');
  setTempo(100);
  showLibrary(false);
  setView('score', false);
  toast(tr`${g.info.key}, ${g.info.meter} : prenez le temps de lire la partition, puis lancez la lecture.`);
}

function leaveSight() {
  if (!sight) return;
  sight = null;
  $('btnNextSight').hidden = true;
  setView(userView, false);
}

$('btnSightStart').onclick = () => {
  setLesson(null);
  startSight();
};
$('btnNextSight').onclick = () => {
  $('endCard').hidden = true;
  startSight();
};

// --- Suivi de progression ---
const progress = new Progress(localStorage);
let lastProgressSave = 0;
let lastGoalChip = 0;

// Le temps compte quand on joue vraiment : morceau en cours (hors écoute), entraînement, ou notes jouées récemment
function trackPractice(now, dt) {
  if (document.hidden) return;
  const idleWait = player.waiting && player.waitedFor > 30;
  const active =
    (player.playing && player.mode !== 'listen' && !idleWait) ||
    (reading.trainer && !reading.trainer.done && now - lastInputAt < 30000) ||
    (drill.trainer && !drill.trainer.done && now - lastInputAt < 30000) ||
    now - lastInputAt < 8000;
  if (active && progress.addTime(dt)) onGoalReached();
  if (now - lastProgressSave > 10000) {
    lastProgressSave = now;
    progress.save();
  }
  if (now - lastGoalChip > 1000) {
    lastGoalChip = now;
    updateGoalChip();
  }
}

function onGoalReached() {
  progress.save();
  updateGoalChip();
  toast(tr`Objectif du jour atteint : ${progress.goal} minutes de pratique ! Bravo 🎉`);
  if (fxOn()) effects.celebrate(renderer.w, renderer.kbTop, CELEBRATION_COLORS);
}

const fmtMin = (sec) => {
  const m = Math.floor(sec / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`;
};

function updateGoalChip() {
  const sec = progress.day().seconds;
  const ratio = Math.min(1, sec / (progress.goal * 60));
  $('goalRing').style.strokeDashoffset = 88 * (1 - ratio);
  $('goalLabel').textContent = `${Math.floor(sec / 60)} / ${progress.goal} min`;
  $('goalChip').classList.toggle('done', ratio >= 1);
  $('goalChip').title = tr`Pratique aujourd’hui : ${fmtMin(sec)} sur un objectif de ${progress.goal} min`;
}
$('goalChip').onclick = () => {
  showLibrary(true);
  setLibTab('progress');
};
window.addEventListener('pagehide', () => progress.save());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) progress.save();
});

const dateFmt = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' });
const narrowDay = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
const shortDate = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' });
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Mini-courbe (une seule série) cadrée sur l'écart des résultats, pour rendre la tendance visible
function sparkline(values) {
  const v = values.slice(-12);
  if (v.length < 2) return v.length ? `<span class="pv-empty">${tr`${v[0]} %`}</span>` : '';
  const w = 90;
  const h = 26;
  const lo = Math.max(0, Math.min(...v) - 5);
  const hi = Math.min(100, Math.max(...v) + 5);
  const span = Math.max(10, hi - lo);
  const pts = v.map((x, i) => [2 + (i / (v.length - 1)) * (w - 6), 3 + (1 - (x - lo) / span) * (h - 6)]);
  const [lx, ly] = pts[pts.length - 1];
  return `<svg class="pv-spark" viewBox="0 0 ${w} ${h}" role="img" aria-label="${tr`Évolution : ${v.join(', ')} %`}">
    <polyline points="${pts.map((p) => p.map((n) => n.toFixed(1)).join(',')).join(' ')}" fill="none" stroke="#0a84ff" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="3" fill="#0a84ff" stroke="#1c1c1e" stroke-width="1.5"/></svg>`;
}

const KIND_LABEL = { song: tr('Morceau'), sight: tr('Lecture à vue'), reading: tr('Lecture de notes'), ear: tr('Exercice'), theory: tr('Exercice'), dynamics: tr('Exercice'), improv: 'Improvisation' };
const MODE_LABEL = { wait: tr('Apprendre'), rhythm: tr('En rythme') };
const CLEF_SHORT = { treble: tr('Clé de sol'), bass: tr('Clé de fa'), both: tr('Les deux clés') };

function renderProgress() {
  const box = $('progressView');
  const today = progress.day();
  const goal = progress.goal;
  const ratio = Math.min(1, today.seconds / (goal * 60));
  const streak = progress.streak();
  const best = progress.bestStreak();
  const week = progress.lastDays(7);
  const weekSec = week.reduce((a, d) => a + d.seconds, 0);
  const totals = progress.totals();
  const C = 2 * Math.PI * 23;

  // Minutes par jour sur 14 jours, avec la ligne d'objectif
  const days = progress.lastDays(14);
  const maxMin = Math.max(goal * 1.25, ...days.map((d) => d.seconds / 60));
  const bars = days.map((d, i) => {
    const min = d.seconds / 60;
    const pct = (min / maxMin) * 100;
    const cls = ['pv-bar', min >= goal ? 'met' : '', d.seconds < 30 ? 'zero' : '', i === days.length - 1 ? 'today' : ''].join(' ');
    const tip = `${dateFmt.format(d.date)} · ${fmtMin(d.seconds)}${d.notes ? tr` · ${d.notes} notes justes` : ''}`;
    return `<div class="${cls}" tabindex="0" data-tip="${esc(tip)}"><i style="height:${pct.toFixed(1)}%"></i></div>`;
  }).join('');
  const axis = days.map((d, i) => `<span>${i === days.length - 1 ? tr('Auj.') : narrowDay.format(d.date)}</span>`).join('');

  // Calendrier : 26 semaines, du lundi au dimanche
  const todayDate = new Date();
  const dow = (todayDate.getDay() + 6) % 7; // lundi = 0
  const cells = progress.lastDays(26 * 7 - (6 - dow));
  const calendar = [...cells, ...Array.from({ length: 6 - dow }, () => null)].map((d) => {
    if (!d) return '<i class="future"></i>';
    const min = d.seconds / 60;
    const l = d.seconds < 30 ? 0 : min < 5 ? 1 : min < goal ? 2 : min < goal * 2 ? 3 : 4;
    return `<i data-l="${l}" data-tip="${esc(`${dateFmt.format(d.date)} · ${fmtMin(d.seconds)}`)}"></i>`;
  }).join('');

  const songs = progress.songs().slice(0, 12);
  const songRows = songs.map((s) => `<tr><td class="title">${esc(s.title)}</td><td class="num">${s.plays}</td><td class="num"><b>${tr`${s.best} %`}</b></td>
      <td>${sparkline(s.series)}</td><td class="num">${shortDate.format(new Date(s.last))}</td></tr>`).join('');

  const readingRows = progress.byLevel('reading').sort((a, b) => a.key.localeCompare(b.key)).map((r) => {
    const t = r.times.length ? `${r.times[r.times.length - 1].toFixed(1).replace('.', decimal)} s` : '–';
    return `<tr><td>${tr`${CLEF_SHORT[r.clef] || ''} · niveau ${r.level}`}</td><td class="num">${r.sessions}</td><td class="num"><b>${tr`${r.best} %`}</b></td><td class="num">${t}</td><td>${sparkline(r.series)}</td></tr>`;
  }).join('');

  const sightRows = progress.byLevel('sight').sort((a, b) => a.level - b.level).map((r) => {
    const avg = Math.round(r.series.reduce((a, b) => a + b, 0) / r.series.length);
    return `<tr><td>${tr`Niveau ${r.level}`}</td><td class="num">${r.sessions}</td><td class="num"><b>${tr`${r.best} %`}</b></td><td class="num">${tr`${avg} %`}</td><td>${sparkline(r.series)}</td></tr>`;
  }).join('');

  const EX_NAME = (h) => h.kind === 'ear' ? tr`Oreille · ${EAR_MODES[h.mode]}` : h.kind === 'theory' ? THEORY_MODES[h.mode] : tr('Nuances');
  const drillRows = ['ear', 'theory', 'dynamics'].flatMap((kind) => progress.byLevel(kind).map((r) => ({ ...r, kind })))
    .sort((a, b) => a.kind.localeCompare(b.kind) || String(a.mode).localeCompare(String(b.mode)) || a.level - b.level)
    .map((r) => `<tr><td>${tr`${EX_NAME(r)} · niveau ${r.level}`}</td><td class="num">${r.sessions}</td><td class="num"><b>${tr`${r.best} %`}</b></td><td>${sparkline(r.series)}</td></tr>`).join('');
  const course = courseState.count();

  const recent = progress.recent(8).map((h) => {
    const what = h.kind === 'reading' ? tr`${CLEF_SHORT[h.clef]}, niveau ${h.level}` : ['ear', 'theory', 'dynamics'].includes(h.kind) ? tr`${EX_NAME(h)}, niveau ${h.level}` : h.title;
    const mode = MODE_LABEL[h.mode] ? ` · ${MODE_LABEL[h.mode]}` : '';
    return `<li><span>${KIND_LABEL[h.kind]} — ${esc(what)}${mode}</span><span>${tr`${h.pct} % · ${ago(h.t)}`}</span></li>`;
  }).join('');

  box.innerHTML = `
    <div class="pv-tiles">
      <div class="pv-tile pv-goal">
        <svg viewBox="0 0 54 54" aria-hidden="true"><circle class="g-bg" cx="27" cy="27" r="23"/>
          <circle class="g-fg" cx="27" cy="27" r="23" stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${(C * (1 - ratio)).toFixed(1)}"/></svg>
        <div><div class="k">${tr`Aujourd’hui`}</div><div class="v">${Math.floor(today.seconds / 60)}<small>/ ${goal} min</small></div>
          <div class="s">${ratio >= 1 ? tr('Objectif atteint ✓') : tr`Encore ${Math.max(1, Math.ceil(goal - today.seconds / 60))} min`}</div></div>
      </div>
      <div class="pv-tile"><div class="k">${tr`Série`}</div><div class="v">${streak}<small>${streak > 1 || (!streak && lang !== 'fr') ? tr('jours') : tr('jour')}</small></div>
        <div class="s">${tr`Record : ${best} jour${best > 1 ? 's' : ''}`}</div></div>
      <div class="pv-tile"><div class="k">${tr`7 derniers jours`}</div><div class="v">${fmtMin(weekSec).replace(' min', '')}<small>${weekSec >= 3600 ? '' : 'min'}</small></div>
        <div class="s">${tr`${week.filter((d) => d.seconds >= STREAK_MIN_SECONDS).length} jour(s) de pratique`}</div></div>
      <div class="pv-tile"><div class="k">${tr`Depuis le début`}</div><div class="v">${fmtMin(totals.seconds).replace(' min', '')}<small>${totals.seconds >= 3600 ? '' : 'min'}</small></div>
        <div class="s">${tr`${totals.notes.toLocaleString(locale)} notes justes`}</div></div>
    </div>

    <section class="pv-section">
      <div class="pv-head"><h3>${tr`Temps de pratique`}</h3>
        <div class="pv-goal-pick">${tr`Objectif`}
          <div class="segmented" id="goalSeg">${[10, 15, 20, 30, 45].map((m) => `<button data-goal="${m}" class="${m === goal ? 'active' : ''}">${m}</button>`).join('')}</div> ${tr`min/jour`}
        </div>
      </div>
      <p class="sub">${tr`Minutes par jour, sur les deux dernières semaines.`}</p>
      <div class="pv-bars">${bars}<div class="pv-goal-line" style="bottom:${((goal / maxMin) * 100).toFixed(1)}%"><span>${tr('objectif')}</span></div></div>
      <div class="pv-axis">${axis}</div>
      <div class="pv-legend"><span><b style="background:#30d158"></b>${tr`Objectif atteint`}</span><span><b style="background:#0a84ff"></b>${tr`En dessous de l’objectif`}</span></div>
    </section>

    <section class="pv-section">
      <h3>${tr`Régularité`}</h3>
      <p class="sub">${tr`Les 6 derniers mois, une case par jour (lundi en haut).`}</p>
      <div class="pv-cal">${calendar}</div>
      <div class="pv-scale">${tr`Moins`} <i style="background:rgba(255,255,255,0.07)"></i><i style="background:#0b3a1a"></i><i style="background:#13682e"></i><i style="background:#1f9d4c"></i><i style="background:#4ee37f"></i> ${tr`Plus`}</div>
    </section>

    <section class="pv-section">
      <h3>${tr`Morceaux`}</h3>
      <p class="sub">${tr`Précision à la fin de chaque séance (modes Apprendre et En rythme).`}</p>
      ${songRows ? `<table class="pv-table"><thead><tr><th>${tr`Morceau`}</th><th>${tr`Séances`}</th><th>${tr`Meilleur`}</th><th>${tr`Évolution`}</th><th>${tr`Dernière`}</th></tr></thead><tbody>${songRows}</tbody></table>`
        : `<p class="pv-empty">${tr`Jouez un morceau jusqu’au bout pour voir vos progrès ici.`}</p>`}
    </section>

    <section class="pv-section">
      <h3>${tr`Lecture de notes`}</h3>
      <p class="sub">${tr`Réussite du premier coup et temps moyen par note.`}</p>
      ${readingRows ? `<table class="pv-table"><thead><tr><th>${tr`Exercice`}</th><th>${tr`Séances`}</th><th>${tr`Meilleur`}</th><th>${tr`Temps`}</th><th>${tr`Évolution`}</th></tr></thead><tbody>${readingRows}</tbody></table>`
        : `<p class="pv-empty">${tr`Aucune séance pour l’instant (onglet Lecture).`}</p>`}
    </section>

    <section class="pv-section">
      <h3>${tr`Lecture à vue`}</h3>
      <p class="sub">${tr`Précision sur les morceaux déchiffrés.`}</p>
      ${sightRows ? `<table class="pv-table"><thead><tr><th>${tr`Niveau`}</th><th>${tr`Morceaux`}</th><th>${tr`Meilleur`}</th><th>${tr`Moyenne`}</th><th>${tr`Évolution`}</th></tr></thead><tbody>${sightRows}</tbody></table>`
        : `<p class="pv-empty">${tr`Aucun morceau déchiffré pour l’instant (onglet Lecture).`}</p>`}
    </section>

    <section class="pv-section">
      <h3>${tr`Exercices`}</h3>
      <p class="sub">${tr`Oreille musicale, accords et gammes, nuances : réussite du premier coup.`}</p>
      ${drillRows ? `<table class="pv-table"><thead><tr><th>${tr`Exercice`}</th><th>${tr`Séances`}</th><th>${tr`Meilleur`}</th><th>${tr`Évolution`}</th></tr></thead><tbody>${drillRows}</tbody></table>`
        : `<p class="pv-empty">${tr`Aucun exercice pour l’instant (onglet Exercices).`}</p>`}
    </section>

    <section class="pv-section">
      <h3>${tr`Parcours`}</h3>
      <p class="sub">${tr`${course.done} leçon${course.done > 1 ? 's' : ''} réussie${course.done > 1 ? 's' : ''} sur ${course.total}.`}</p>
      <div class="course-top" style="margin:0"><div class="bar"><i style="width:${(course.done / course.total) * 100}%"></i></div><b>${tr`${Math.round((course.done / course.total) * 100)} %`}</b></div>
    </section>

    <section class="pv-section">
      <h3>${tr`Activité récente`}</h3>
      ${recent ? `<ul class="pv-recent">${recent}</ul>` : `<p class="pv-empty">${tr`Rien pour l’instant : à vos claviers !`}</p>`}
    </section>`;

  // Calendrier : afficher les semaines les plus récentes sur petit écran
  const cal = box.querySelector('.pv-cal');
  cal.scrollLeft = cal.scrollWidth;
  $('goalSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    progress.goal = +b.dataset.goal;
    progress.save();
    updateGoalChip();
    renderProgress();
  });
}

// Infobulle des graphiques (survol à la souris, appui sur écran tactile)
const tip = document.createElement('div');
tip.className = 'pv-tip';
tip.hidden = true;
document.body.append(tip);
function showTip(el) {
  tip.textContent = el.dataset.tip;
  tip.hidden = false;
  const r = el.getBoundingClientRect();
  const w = tip.offsetWidth;
  tip.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2))}px`;
  tip.style.top = `${Math.max(8, r.top - tip.offsetHeight - 8)}px`;
}
$('progressView').addEventListener('pointerover', (e) => {
  const el = e.target.closest('[data-tip]');
  if (el) showTip(el);
});
$('progressView').addEventListener('pointerout', (e) => {
  if (e.target.closest('[data-tip]')) tip.hidden = true;
});
$('progressView').addEventListener('focusin', (e) => {
  const el = e.target.closest('[data-tip]');
  if (el) showTip(el);
});
$('progressView').addEventListener('focusout', () => (tip.hidden = true));
$('library').addEventListener('scroll', () => (tip.hidden = true));

// --- Métronome ---
const metro = { on: false, grid: null, gridFor: null, last: null, lastT: 0, flashes: [] };

function metroGrid() {
  const song = player.song;
  if (!song) return null;
  if (metro.gridFor !== song) {
    let pickup = 0;
    try {
      pickup = buildScore(song, song.meta).pickup || 0;
    } catch {
      /* partition impossible : pas d'anacrouse */
    }
    metro.grid = new PulseGrid(song.meta, song.duration + 2, pickup);
    metro.gridFor = song;
  }
  return metro.grid;
}

// Décompte : une mesure complète avant la première note quand le métronome est actif
function applyLeadIn() {
  const grid = metro.on && $('metroCountIn').checked ? metroGrid() : null;
  const bar = grid ? grid.barSeconds() : 0;
  player.leadIn = grid ? Math.max(2.5, bar + 0.05) : 2.5;
}

function setMetronome(on, save = true) {
  metro.on = on;
  metro.last = null;
  $('btnMetro').setAttribute('aria-pressed', on);
  if (on) synth.ensure();
  const wasAtStart = player.song && !player.playing && player.time <= player.startTime + 0.01;
  applyLeadIn();
  if (wasAtStart) player.seek(player.startTime);
  if (save) savePrefs();
}
$('btnMetro').onclick = () => {
  setMetronome(!metro.on);
  toast(metro.on ? tr('Métronome activé') : tr('Métronome désactivé'));
};
$('metroCountIn').addEventListener('change', () => setMetronome(metro.on, false));

// Programme les clics des 120 prochaines millisecondes sur l'horloge audio (plus précis que l'image)
function tickMetronome(now) {
  if (!metro.on || !player.playing || !player.song || reading.trainer) {
    metro.last = null;
    return;
  }
  const grid = metroGrid();
  const t = player.time;
  // Saut dans le morceau (retour au début, boucle, curseur) : on repart de la position actuelle
  if (metro.last === null || t < metro.lastT - 0.01 || t > metro.lastT + 1) metro.last = t - 1e-4;
  metro.lastT = t;
  let horizon = t + 0.12 * player.speed;
  if (player.mode === 'wait') {
    const g = player.groups[player.groupIdx];
    if (g) horizon = Math.min(horizon, Math.max(t, g.time));
  }
  if (horizon <= metro.last) return;
  const ctx = synth.ensure();
  for (const p of grid.between(metro.last, horizon)) {
    const delay = Math.max(0, (p.sec - t) / player.speed);
    synth.click(ctx.currentTime + delay, p.accent, +$('metroVolume').value);
    metro.flashes.push({ at: now + delay * 1000, accent: p.accent });
  }
  metro.last = horizon;
  // Voyant du métronome
  const dot = $('metroDot');
  while (metro.flashes.length && metro.flashes[0].at <= now) {
    const f = metro.flashes.shift();
    dot.className = `metro-dot ${f.accent ? 'accent' : 'beat'}`;
    clearTimeout(metro.flashTimer);
    metro.flashTimer = setTimeout(() => (dot.className = 'metro-dot'), 110);
  }
}

// --- Tempo progressif ---
const ramp = new TempoRamp();
function rampOptions() {
  return { start: +$('rampStart').value, step: +$('rampStep').value, target: +$('rampTarget').value };
}
function updateRampUI() {
  $('btnRamp').classList.toggle('active', ramp.on);
  $('rampLabel').textContent = ramp.on ? tr`${ramp.pct} → ${ramp.target} %` : tr('Progressif');
}
function startRamp() {
  const pct = ramp.begin(rampOptions());
  setTempo(pct);
  if (player.mode === 'listen') setMode('wait');
  if (player.loopActive) player.jumpToLoopStart();
  else player.restart();
  updateRampUI();
  updateStats();
  const what = player.loopActive ? tr('chaque tour de boucle') : tr('chaque morceau joué');
  toast(tr`Tempo progressif : départ à ${pct} %, +${ramp.step} % après ${what} sans faute, jusqu’à ${ramp.target} %.`);
}
function stopRamp(message) {
  ramp.stop();
  updateRampUI();
  if (message) toast(message);
}
function rampStep(clean, unit) {
  const r = ramp.pass(clean);
  if (r.change === 'up') {
    setTempo(r.pct);
    toast(tr`${unit === tr('tour') ? tr('Tour') : tr('Morceau')} sans faute ! Tempo ${r.pct} %${r.pct >= ramp.target ? tr(' : dernier palier, encore un sans faute !') : ''}`);
  } else if (r.change === 'down') {
    setTempo(r.pct);
    toast(tr`On ralentit un peu pour consolider : tempo ${r.pct} %`);
  } else if (r.change === 'done') {
    toast(tr`Bravo, ${unit === tr('tour') ? tr('passage maîtrisé') : tr('morceau maîtrisé')} à ${r.pct} % ! 🎉`);
    if (fxOn()) effects.celebrate(renderer.w, renderer.kbTop, CELEBRATION_COLORS);
  }
  updateRampUI();
}
$('btnRamp').onclick = () => {
  if (ramp.on) stopRamp(tr('Tempo progressif arrêté.'));
  else startRamp();
};
$('tempo').addEventListener('input', () => {
  if (ramp.on) stopRamp(tr('Tempo progressif arrêté (tempo réglé à la main).'));
});
for (const id of ['rampStart', 'rampStep', 'rampTarget']) $(id).addEventListener('change', () => {
  if (ramp.on) Object.assign(ramp, rampOptions());
  updateRampUI();
});

// --- Sauvegarde ---
const backupDate = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeStyle: 'short' });
function showBackupInfo() {
  const t = localStorage.getItem('notes-filantes-last-backup');
  $('backupInfo').textContent = t ? tr`Dernière sauvegarde exportée le ${backupDate.format(new Date(+t))}.` : tr('Aucune sauvegarde exportée depuis cet appareil.');
}
showBackupInfo();

$('btnBackupExport').onclick = async () => {
  try {
    progress.save();
    const backup = makeBackup(await library.all(), localStorage);
    const blob = new Blob([JSON.stringify(backup)], { type: 'application/json' });
    const d = new Date();
    const name = `notes-filantes-sauvegarde-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
    if (!(await downloadFile(new File([blob], name, { type: blob.type })))) return;
    localStorage.setItem('notes-filantes-last-backup', String(Date.now()));
    showBackupInfo();
    toast(tr`Sauvegarde créée : ${name} (${backup.library.length} morceau${backup.library.length > 1 ? 'x' : ''}).${native ? '' : tr(' Elle se trouve dans vos téléchargements.')}`);
  } catch (err) {
    console.error(err);
    toast(tr('Impossible de créer la sauvegarde.'));
  }
};
$('btnBackupImport').onclick = () => $('backupInput').click();
$('backupInput').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    await importBackup(await file.text());
  } catch (err) {
    console.error(err);
    toast(err.message || tr('Impossible de lire cette sauvegarde.'));
  }
});

// Fusionne des données venues d'un autre appareil (fichier ou compte partagé)
async function applyBackup(text) {
  const b = readBackup(text);
  let added = 0;
  let merged = 0;
  let removed = 0;
  // suppressions faites sur l'un ou l'autre appareil
  const deleted = JSON.parse(mergeDeleted(localStorage.getItem(DELETED_KEY), b.local[DELETED_KEY] || null));
  for (const theirs of b.library) {
    if (isDeleted(deleted, theirs)) continue;
    const mine = await library.get(theirs.id);
    if (!mine) {
      await library.put(theirs);
      added++;
    } else {
      const next = mergeEntry(mine, theirs);
      const sig = (e) => JSON.stringify({ ...e, data: null });
      if (sig(next) !== sig(mine)) {
        await library.put(next);
        merged++;
        if (current?.id === next.id && current.title !== next.title) {
          // Morceau ouvert, renommé sur l'autre appareil
          current.title = next.title;
          current.titledAt = next.titledAt;
          $('songTitle').textContent = next.title;
        }
        if (current?.id === next.id && (next.assignAt || 0) > (current.assignAt || 0) && (next.edited || 0) === (current.edited || 0)) {
          // … ou dont les mains ont été réparties autrement (pendant la lecture : à la prochaine ouverture)
          current.assign = next.assign;
          current.assignAt = next.assignAt;
          current.tracks = next.tracks;
          if (player.song && !player.playing && !review && !editing && !fix.on && !freePlay.on && !reading.trainer && !drill.trainer) reloadCurrent();
        }
      }
    }
  }
  for (const mine of await library.all()) {
    if (isDeleted(deleted, mine)) {
      await library.delete(mine.id);
      if (current?.id === mine.id) current = null;
      removed++;
    }
  }
  progress.save();
  const changed = mergeLocal(localStorage, b.local);
  if (changed.includes('notes-filantes-progress')) {
    progress.data = new Progress(localStorage).data;
    progress.dirty = false;
    updateGoalChip();
  }
  if (changed.includes('notes-filantes-reading')) {
    try {
      Object.assign(reading.saved, JSON.parse(localStorage.getItem(READ_KEY) || '{}'));
    } catch {
      /* ignoré */
    }
  }
  await renderLibrary();
  if (!$('progressView').hidden) renderProgress();
  return { b, added, merged, removed, changed };
}

async function importBackup(text) {
  const { b, added, merged, changed } = await applyBackup(text);
  const parts = [];
  if (added) parts.push(tr`${added} morceau${added > 1 ? 'x' : ''} ajouté${added > 1 ? 's' : ''}`);
  if (merged) parts.push(tr`${merged} mis à jour`);
  if (changed.length) parts.push(tr('progression fusionnée'));
  // Morceaux envoyés depuis un autre appareil (sans réglages ni progression)
  if (!Object.keys(b.local).length && b.library.length) {
    const names = b.library.map((e) => tr`« ${e.title} »`).join(', ');
    toast(added ? tr`Reçu : ${names}, ajouté${added > 1 ? 's' : ''} à vos morceaux.` : tr`${names} : déjà dans vos morceaux.`);
    return;
  }
  toast(parts.length ? tr`Sauvegarde importée : ${parts.join(', ')}.` : tr('Sauvegarde importée : rien de nouveau, tout était déjà là.'));
}

// --- Nuances pendant un morceau ---
let songDyn = false; // le morceau a de vraies nuances
let dynStats = { ok: 0, total: 0, ref: null };
let dynHudTimer = 0;
// Position sur la jauge : six cases égales, de pp à ff
function gaugePct(v) {
  const i = velocityLevel(v);
  const lo = DYN[i].min;
  const hi = DYN[i + 1]?.min ?? 128;
  return ((i + Math.max(0, Math.min(1, (v - lo) / (hi - lo)))) / DYN.length) * 100;
}
const zoneOf = (from, to) => ({ left: `${(from / DYN.length) * 100}%`, width: `${((to - from + 1) / DYN.length) * 100}%` });

function judgeSongDynamic(note, velocity) {
  if (!songDyn || !$('dynFeedback').checked || !note?.velocity) return;
  if (dynStats.ref !== player.stats) dynStats = { ok: 0, total: 0, ref: player.stats };
  const j = judgeDynamic(note.velocity, velocity);
  dynStats.total++;
  if (j.ok) dynStats.ok++;
  const t = DYN[j.target];
  $('dynTarget').textContent = t.mark;
  Object.assign($('dynZone').style, zoneOf(Math.max(0, j.target - 1), Math.min(DYN.length - 1, j.target + 1)));
  $('dynMark').style.left = `${gaugePct(velocity)}%`;
  $('dynVerdict').textContent = j.verdict === tr('juste') ? tr('Nuance juste') : j.verdict === tr('trop fort') ? tr('Trop fort') : tr('Trop doux');
  $('dynVerdict').className = `dyn-verdict ${j.ok ? 'ok' : 'bad'}`;
  $('dynHud').hidden = false;
  $('dynHud').classList.remove('fade');
  clearTimeout(dynHudTimer);
  dynHudTimer = setTimeout(() => $('dynHud').classList.add('fade'), 1600);
}

// --- Exercices : oreille musicale, accords et gammes, nuances ---
const drill = { trainer: null, kind: null, mode: null, level: 1, hintKeys: new Map(), busy: false, timers: [], nextTimer: 0 };
const drillPrefs = { earMode: 'intervals', earLevel: 1, theoryMode: 'chords', theoryLevel: 1, dynLevel: 1 };
try {
  Object.assign(drillPrefs, JSON.parse(localStorage.getItem('notes-filantes-drills') || '{}'));
} catch {
  /* préférences illisibles */
}
const saveDrillPrefs = () => {
  try {
    localStorage.setItem('notes-filantes-drills', JSON.stringify(drillPrefs));
  } catch {
    /* stockage indisponible */
  }
};
const DRILL_TITLES = { ear: tr('Oreille musicale'), theory: tr('Accords et gammes'), dynamics: tr('Nuances') };
const THEORY_MODES = { chords: tr('Accords'), scales: tr('Gammes') };

function drillBest(kind, mode, level) {
  const x = progress.byLevel(kind).find((r) => r.level === level && (r.mode || null) === (mode || null));
  return x ? tr`Niveau ${level} : ${x.sessions} séance${x.sessions > 1 ? 's' : ''}, meilleur résultat ${x.best} %.` : '';
}

function renderDrillSetup() {
  const pick = (seg, attr, value) => setActive($(seg), $(seg).querySelector(`[data-${attr}="${value}"]`));
  renderAccSetup();
  renderImprovSetup();
  pick('earModeSeg', 'mode', drillPrefs.earMode);
  pick('earLevelSeg', 'level', drillPrefs.earLevel);
  pick('theoryModeSeg', 'mode', drillPrefs.theoryMode);
  pick('theoryLevelSeg', 'level', drillPrefs.theoryLevel);
  pick('dynLevelSeg', 'level', drillPrefs.dynLevel);
  $('earLevelHint').textContent = EAR_LEVELS[drillPrefs.earMode][drillPrefs.earLevel];
  $('theoryLevelHint').textContent = THEORY_LEVELS[drillPrefs.theoryMode][drillPrefs.theoryLevel];
  $('dynLevelHint').textContent = DYN_LEVELS[drillPrefs.dynLevel];
  $('earBest').textContent = drillBest('ear', drillPrefs.earMode, drillPrefs.earLevel);
  $('theoryBest').textContent = drillBest('theory', drillPrefs.theoryMode, drillPrefs.theoryLevel);
  $('dynBest').textContent = drillBest('dynamics', null, drillPrefs.dynLevel);
}
for (const [seg, key, attr, num] of [
  ['earModeSeg', 'earMode', 'mode', false], ['earLevelSeg', 'earLevel', 'level', true],
  ['theoryModeSeg', 'theoryMode', 'mode', false], ['theoryLevelSeg', 'theoryLevel', 'level', true],
  ['dynLevelSeg', 'dynLevel', 'level', true],
]) {
  $(seg).addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    drillPrefs[key] = num ? +b.dataset[attr] : b.dataset[attr];
    saveDrillPrefs();
    renderDrillSetup();
  });
}
$('btnEarStart').onclick = () => {
  setLesson(null);
  startDrill('ear', drillPrefs.earMode, drillPrefs.earLevel);
};
$('btnTheoryStart').onclick = () => {
  setLesson(null);
  startDrill('theory', drillPrefs.theoryMode, drillPrefs.theoryLevel);
};
$('btnDynStart').onclick = () => {
  setLesson(null);
  startDrill('dynamics', null, drillPrefs.dynLevel);
};

function makeTrainer(kind, mode, level, length) {
  if (kind === 'ear') return new EarTrainer({ mode, level, length: length || (mode === 'melody' ? 8 : 10) });
  if (kind === 'theory') return new TheoryTrainer({ mode, level, length: length || (mode === 'scales' ? 6 : 8) });
  return new DynamicsTrainer({ level, length: length || (level === 1 ? 9 : 12) });
}

function startDrill(kind, mode, level, length) {
  if (!launchingLesson) setLesson(null);
  synth.ensure();
  if (player.playing) togglePlay();
  if (reading.trainer) closeReading(false);
  Object.assign(drill, { kind, mode, level, length, trainer: makeTrainer(kind, mode, level, length) });
  showLibrary(false);
  document.body.classList.add('in-reading');
  $('drill').hidden = false;
  $('drillPlay').hidden = false;
  $('drillEnd').hidden = true;
  $('drillTitle').textContent = DRILL_TITLES[kind];
  $('drillConfig').textContent = activeLesson
    ? lessonLabel(activeLesson)
    : tr`${kind === 'ear' ? EAR_MODES[mode] : kind === 'theory' ? THEORY_MODES[mode] : tr('Nuances')} · Niveau ${level}`;
  $('drillTotal').textContent = drill.trainer.length;
  renderer.kbFrac = 0.26;
  renderer.layout();
  if (!$('fullKeyboard').checked) renderer.setRange(kind === 'ear' && mode === 'melody' ? 50 : 48, 84);
  syncLayout();
  renderDrillQuestion();
}

function stopDrillSound() {
  for (const t of drill.timers) clearTimeout(t);
  drill.timers = [];
}

function playDrill(list) {
  stopDrillSound();
  synth.ensure();
  for (const n of list) {
    drill.timers.push(setTimeout(() => soundOn(n.midi, 84), 250 + n.t * 1000));
    drill.timers.push(setTimeout(() => soundOff(n.midi), 250 + (n.t + n.d) * 1000));
  }
}

function renderDrillQuestion() {
  const t = drill.trainer;
  const q = t.q;
  drill.busy = false;
  drill.hintKeys = new Map();
  $('drillCount').textContent = t.index;
  $('drillBar').style.width = `${(t.index / t.length) * 100}%`;
  const prompt = $('drillPrompt');
  prompt.className = `drill-prompt ${q.promptClass || ''}`;
  prompt.innerHTML = '';
  prompt.append(q.prompt);
  if (q.symbol) {
    const small = document.createElement('small');
    small.textContent = tr`Symbole : ${q.symbol}`;
    prompt.append(small);
  }
  let sub = q.sub;
  if (drill.kind === 'dynamics' && !midi_.inputs.length) sub += tr(' (piano non détecté : branchez-le ou connectez-le pour cet exercice)');
  $('drillSub').textContent = sub;
  renderDrillSteps();
  $('drillMeter').hidden = !q.meter;
  if (q.meter) {
    Object.assign($('drillMeterTarget').style, zoneOf(Math.min(...q.levels), Math.max(...q.levels)));
    $('drillMeterMark').style.left = '-10px';
  }
  const box = $('drillChoices');
  box.innerHTML = '';
  for (const c of q.choices || []) {
    const b = document.createElement('button');
    b.textContent = c.label;
    if (c.title) b.title = c.title;
    b.dataset.id = c.id;
    box.append(b);
  }
  box.hidden = !q.choices;
  $('btnDrillReplay').hidden = !q.play;
  $('btnDrillHint').hidden = drill.kind === 'dynamics' || q.input === 'choice';
  $('btnDrillNext').hidden = true;
  setDrillFeedback(q.input === 'choice' ? tr('Écoutez, puis choisissez la réponse.') : q.kind === 'melody' ? tr('Écoutez, puis rejouez la mélodie au piano.') : '', '');
  updateDrillStats();
  if (q.play) playDrill(q.play);
}

function renderDrillSteps() {
  const q = drill.trainer.q;
  const box = $('drillSteps');
  box.innerHTML = '';
  if (!q.steps) return;
  const t = drill.trainer;
  const pos = q.kind === 'scale' ? (t.base === null ? 0 : t.pos) : t.pos;
  q.steps.forEach((label, i) => {
    const el = document.createElement('span');
    el.textContent = label;
    if (i < pos) el.className = 'done';
    else if (i === pos) el.className = 'next';
    box.append(el);
  });
}

function setDrillFeedback(text, cls) {
  $('drillFeedback').textContent = text;
  $('drillFeedback').className = `reading-feedback ${cls}`;
}

function updateDrillStats() {
  const t = drill.trainer;
  $('drillStats').textContent = t.index ? tr`${t.firstTry} / ${t.index} du premier coup · série ${t.streak}` : '';
}

function drillAfterAnswer(r) {
  updateDrillStats();
  $('drillCount').textContent = drill.trainer.index;
  $('drillBar').style.width = `${(drill.trainer.index / drill.trainer.length) * 100}%`;
  if (!r.final) return;
  drill.busy = true;
  if (r.correct && fxOn()) {
    const x = renderer.w / 2;
    effects.burst(x, renderer.kbTop, QUALITY.perfect.color, { count: 28, power: 1 });
  }
  const go = () => {
    clearTimeout(drill.nextTimer);
    if (!drill.trainer) return;
    if (drill.trainer.done) finishDrill();
    else {
      drill.trainer.next();
      renderDrillQuestion();
    }
  };
  // Après une erreur d'écoute, on laisse le temps de réécouter avant de passer à la suite
  if (!r.correct && drill.trainer.q.input === 'choice') {
    $('btnDrillNext').hidden = false;
    $('btnDrillNext').onclick = go;
  } else drill.nextTimer = setTimeout(go, r.correct ? 900 : 1500);
}

$('drillChoices').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || drill.busy || !drill.trainer) return;
  lastInputAt = performance.now();
  const r = drill.trainer.choose(b.dataset.id);
  if (!r) return;
  for (const x of $('drillChoices').querySelectorAll('button')) {
    x.disabled = true;
    if (x.dataset.id === String(drill.trainer.q.answer)) x.classList.add('ok');
  }
  if (!r.correct) {
    b.classList.add('bad');
    playDrill(drill.trainer.q.play);
  }
  setDrillFeedback(r.message, r.correct ? 'ok' : 'bad');
  drillAfterAnswer(r);
});

// Note jouée pendant un exercice : renvoie l'état de la touche
function drillNote(midi, velocity) {
  const t = drill.trainer;
  if (t.done || drill.busy || !t.noteOn || t.q.input !== 'piano') return 'free';
  const r = t.noteOn(midi, velocity);
  if (r.state === 'ignore') return 'free';
  if (t.q.meter) $('drillMeterMark').style.left = `${gaugePct(velocity)}%`;
  if (r.step !== undefined || t.q.steps) renderDrillSteps();
  if (r.message) setDrillFeedback(r.message, r.state === 'wrong' ? 'bad' : 'ok');
  if (r.state === 'good' || r.state === 'progress') drill.hintKeys = new Map();
  if (r.state === 'wrong') onWrongNote(midi);
  drillAfterAnswer(r);
  return r.state === 'wrong' ? 'wrong' : 'good';
}

$('btnDrillReplay').onclick = () => drill.trainer && playDrill(drill.trainer.q.play);
$('btnDrillHint').onclick = () => {
  const t = drill.trainer;
  if (!t || drill.busy) return;
  t.mistakes++; // l'aide compte comme une erreur
  drill.hintKeys = new Map(t.hintKeys().map((m) => [m, 'R']));
  if (t.q.kind === 'chord' && t.q.tones) setDrillFeedback(tr`Notes de l’accord : ${t.q.tones.map((x) => x.label).join(', ')}`, '');
  else if (t.q.kind === 'melody') {
    playDrill(t.q.play);
    setDrillFeedback(tr('Prochaine note allumée sur le clavier.'), '');
  } else setDrillFeedback(tr('Prochaine note allumée sur le clavier.'), '');
};

function finishDrill() {
  const t = drill.trainer;
  const r = t.results();
  progress.record({ kind: drill.kind, mode: drill.mode, level: drill.level, pct: r.accuracy });
  $('drillPlay').hidden = true;
  $('drillEnd').hidden = false;
  $('drillPct').textContent = r.accuracy;
  $('drillEndTitle').textContent = r.accuracy >= 95 ? tr('Parfait !') : r.accuracy >= 80 ? tr('Très bien !') : r.accuracy >= 60 ? tr('Bien, continuez !') : tr('Ça viendra avec la pratique');
  $('drillEndStats').textContent = tr`${r.firstTry} / ${r.total} du premier coup · meilleure série : ${r.bestStreak}`;
  $('drillReview').textContent = r.review.length ? tr`À revoir : ${r.review.slice(0, 8).join(', ')}.` : tr('Aucune erreur !');
  $('btnDrillLesson').hidden = true;
  if (activeLesson && activeLesson.type === drill.kind && (activeLesson.mode ?? null) === (drill.mode ?? null) && activeLesson.level === drill.level) {
    lessonResult(r.accuracy, 'btnDrillLesson');
  }
  if (r.accuracy >= 90 && fxOn()) effects.celebrate(renderer.w, renderer.kbTop, CELEBRATION_COLORS);
}

function closeDrill(backToLibrary = true) {
  stopDrillSound();
  clearTimeout(drill.nextTimer);
  drill.trainer = null;
  drill.hintKeys = new Map();
  $('drill').hidden = true;
  document.body.classList.remove('in-reading');
  renderer.kbFrac = 0.3;
  applyKeyboardRange();
  if (backToLibrary) {
    showLibrary(true);
    setLibTab(activeLesson ? 'course' : 'drills');
  }
}
$('btnCloseDrill').onclick = () => closeDrill(true);
$('btnDrillOptions').onclick = () => closeDrill(true);
$('btnDrillAgain').onclick = () => startDrillAgain();
function startDrillAgain() {
  launchingLesson = !!activeLesson;
  startDrill(drill.kind, drill.mode, drill.level, drill.length);
  launchingLesson = false;
}

// --- Parcours guidé ---
const courseState = new CourseState(localStorage);
let activeLesson = null;
let launchingLesson = false;
const LESSON_ICONS = { song: '♪', reading: '𝄞', sight: '👁', ear: '👂', theory: '♯', dynamics: 'f' };
const MODE_FR = { wait: tr('Apprendre'), rhythm: tr('En rythme') };
const HANDS_FR = { R: tr('main droite'), L: tr('main gauche'), RL: tr('deux mains') };

function lessonLabel(l) {
  return tr`Leçon ${ALL_LESSONS.findIndex((x) => x.id === l.id) + 1} · objectif ${l.pass} %`;
}

function lessonDetail(l) {
  if (l.type === 'song') return tr`Morceau · ${MODE_FR[l.mode]} · ${HANDS_FR[l.hands]}${l.tempo !== 100 ? tr` · tempo ${l.tempo} %` : ''}`;
  if (l.type === 'reading') return tr`Lecture de notes · ${l.length} notes`;
  if (l.type === 'sight') return tr`Lecture à vue · niveau ${l.level}`;
  if (l.type === 'ear') return tr`Oreille · ${EAR_MODES[l.mode]} · niveau ${l.level}`;
  if (l.type === 'theory') return tr`${THEORY_MODES[l.mode]} · niveau ${l.level}`;
  return tr`Nuances · niveau ${l.level} · avec le piano`;
}

function setLesson(l) {
  activeLesson = l;
  const banner = $('lessonBanner');
  banner.hidden = !l || !['song', 'sight'].includes(l.type);
  if (l) banner.textContent = `${lessonLabel(l)} · ${l.title}`;
}

function renderCourse() {
  const box = $('courseView');
  const { done, total } = courseState.count();
  const cur = courseState.current();
  let html = `<div class="course-top"><div class="bar"><i style="width:${(done / total) * 100}%"></i></div><b>${tr`${done} / ${total} leçons`}</b></div>`;
  if (cur) html += `<button class="btn primary big course-next" data-lesson="${cur.id}">${tr`${done ? tr('Continuer') : tr('Commencer')} : ${esc(cur.title)}`}</button>`;
  else html += `<p class="cat-intro">${tr`Bravo, vous avez terminé tout le parcours ! Vous pouvez refaire chaque leçon pour améliorer vos scores.`}</p>`;
  COURSE.forEach((ch, ci) => {
    html += `<section class="course-chapter"><h3>${tr`Chapitre ${ci + 1} · ${esc(ch.title)}`}</h3><p>${esc(ch.intro)}</p><div class="lib-list">`;
    for (const l of ALL_LESSONS.filter((x) => x.chapter === ci)) {
      const passed = courseState.passed(l);
      const open = courseState.unlocked(l);
      const isCur = cur && cur.id === l.id;
      const best = courseState.best[l.id];
      const st = passed ? tr`✓ ${best} %` : isCur ? (best != null ? tr`${best} % / ${l.pass} %` : tr('À faire')) : open ? tr`${best ?? 0} %` : '🔒';
      html += `<button class="lesson ${passed ? 'passed' : ''} ${isCur ? 'current' : ''}" data-lesson="${l.id}" ${open ? '' : 'disabled'}>
        <span class="ic">${passed ? '✓' : LESSON_ICONS[l.type]}</span>
        <span class="tx"><b>${esc(l.title)}</b><span>${tr`${lessonDetail(l)} · réussite à ${l.pass} %`}</span></span>
        <span class="st">${st}</span></button>`;
    }
    html += '</div></section>';
  });
  box.innerHTML = html;
}
$('courseView').addEventListener('click', (e) => {
  const b = e.target.closest('[data-lesson]');
  if (!b || b.disabled) return;
  const l = ALL_LESSONS.find((x) => x.id === b.dataset.lesson);
  if (l) startLesson(l);
});

async function startLesson(l) {
  $('endCard').hidden = true;
  if (reading.trainer) closeReading(false);
  if (drill.trainer) closeDrill(false);
  launchingLesson = true;
  setLesson(l);
  try {
    if (l.type === 'song') {
      const piece = CATALOG.find((p) => p.id === l.piece);
      await addFromCatalog(piece, true);
      if (player.song?.name !== piece.title) return;
      setMode(l.mode);
      setHands(l.hands);
      setTempo(l.tempo);
      player.restart();
      updateStats();
      saveSettings();
      showLibrary(false);
      toast(tr`${l.title} : jouez le morceau jusqu’au bout avec au moins ${l.pass} % de notes justes.`);
    } else if (l.type === 'reading') {
      reading.clef = l.clef;
      reading.level = l.level;
      startReading();
    } else if (l.type === 'sight') {
      sightPrefs.level = l.level;
      sightPrefs.mode = l.mode;
      startSight();
    } else startDrill(l.type, l.mode ?? null, l.level, l.length);
  } finally {
    launchingLesson = false;
  }
}

function songLessonResult(pct) {
  const l = activeLesson;
  if (!l) return;
  if (l.type === 'sight') {
    if (sight && sight.level === l.level) lessonResult(pct, 'btnNextLesson');
    return;
  }
  if (l.type !== 'song' || current?.catalog !== l.piece) return;
  if (simpleOf(current)) {
    toast(tr('Pour valider la leçon, jouez la version originale (bouton « Simplifier »).'));
    return;
  }
  const handsOk = l.hands === 'RL' ? player.hands.R && player.hands.L : player.hands[l.hands];
  if (player.mode !== l.mode || !handsOk || Math.round(player.speed * 100) < l.tempo) {
    toast(tr`Pour valider la leçon : mode ${MODE_FR[l.mode]}, ${HANDS_FR[l.hands]}, tempo ${l.tempo} % au moins.`);
    return;
  }
  lessonResult(pct, 'btnNextLesson');
}

function lessonResult(pct, buttonId) {
  const l = activeLesson;
  const r = courseState.record(l, pct);
  const next = courseState.next(l);
  if (r.passed) {
    toast(r.firstPass ? tr`Leçon réussie (${pct} %) !${next ? tr` Leçon suivante débloquée : ${next.title}.` : tr(' Parcours terminé, bravo !')}` : tr`Leçon réussie (${pct} %).`);
    if (r.firstPass && fxOn()) effects.celebrate(renderer.w, renderer.kbTop, CELEBRATION_COLORS);
    if (next && buttonId) $(buttonId).hidden = false;
  } else toast(tr`Il faut ${l.pass} % pour valider cette leçon (vous : ${pct} %). Réessayez !`);
}

function startNextLesson() {
  const next = activeLesson && courseState.next(activeLesson);
  if (next) startLesson(next);
}
for (const id of ['btnNextLesson', 'btnReadingLesson', 'btnDrillLesson']) $(id).onclick = startNextLesson;

// --- Révision : votre jeu comparé au modèle ---
let take = null; // passage en cours : { from, notes, open, lastT }
let lastTake = null; // dernier passage terminé, prêt à être revu
let review = null; // révision en cours (état du morceau à restaurer)

function newTake() {
  take = { from: player.time, notes: [], open: new Map(), lastT: player.time };
}
function takeNoteOn(midi, velocity, late = 0) {
  if (!take || review || !player.song || !player.playing || player.mode === 'listen') return;
  const n = { midi, velocity, t: Math.max(take.from, player.time - late * player.speed), end: null };
  take.notes.push(n);
  take.open.set(midi, n);
}
function takeNoteOff(midi) {
  const n = take?.open.get(midi);
  if (!n) return;
  n.end = Math.max(n.t + 0.05, player.time);
  take.open.delete(midi);
}
// À chaque image : un saut dans le morceau (recommencer, déplacer le curseur) démarre un nouveau passage
function trackTake() {
  if (review || !player.song) return;
  if (!take || player.time < take.lastT - 0.05 || player.time > take.lastT + 1) newTake();
  take.lastT = player.time;
}
function captureTake(to) {
  if (!take || take.notes.length < 3 || !player.song || player.mode === 'listen') return;
  const from = take.from;
  const loop = player.loopActive ? player.loop : null;
  const model = player.song.notes
    .filter((n) => player.isPracticed(n) && n.start >= from - 0.05 && n.start <= to + 0.01)
    .filter((n) => !loop || (n.start >= loop.a - 0.001 && n.start < loop.b))
    .map((n) => ({ midi: n.midi, start: n.start, end: n.end, hand: n.hand }));
  if (!model.length) return;
  lastTake = {
    model,
    played: take.notes.map((n) => ({ ...n, end: n.end ?? n.t + 0.3 })),
    mode: player.mode,
    from,
    to,
  };
  updateReviewButtons();
}
function updateReviewButtons() {
  $('btnReviewPill').hidden = !lastTake || !!review || player.playing || freePlay.on;
}

// Mesures de la partition (numéros comme sur la partition affichée)
function barsOf(song) {
  try {
    const meta = song.meta?.tempo?.length ? song.meta : defaultMeta();
    const sc = buildScore(song, meta);
    const bars = sc.bars;
    const offset = bars[0]?.pickup ? 0 : 1;
    const indexAt = (sec) => {
      const b = beatAt(meta, sec);
      let i = 0;
      while (i + 1 < bars.length && bars[i + 1].beat <= b + 1e-6) i++;
      return i;
    };
    return {
      last: bars.length - 1 + offset,
      barOf: (sec) => indexAt(sec) + offset,
      range: (number) => {
        const i = Math.max(0, Math.min(bars.length - 1, number - offset));
        const end = i + 1 < bars.length ? bars[i + 1].beat : bars[i].beat + bars[i].len;
        return { a: secAt(meta, bars[i].beat), b: secAt(meta, end) };
      },
    };
  } catch {
    return null;
  }
}

function startReview() {
  if (!lastTake || review || !player.song) return;
  const song = player.song;
  const bars = barsOf(song);
  const timing = lastTake.mode === 'rhythm';
  const result = compareTake(lastTake.model, lastTake.played, { timing, barOf: bars?.barOf });
  const { notes, ghosts } = reviewNotes(result);
  if (!notes.length && !ghosts.length) return;
  if (player.playing) togglePlay();
  review = { song, mode: player.mode, hands: { ...player.hands }, loop: { ...player.loop }, view, bars };
  $('endCard').hidden = true;
  const all = [...notes, ...ghosts];
  const rsong = {
    name: song.name,
    notes: notes.map((n) => ({ ...n, hit: false, missed: false })),
    ghosts,
    minMidi: Math.min(song.minMidi, ...all.map((n) => n.midi)),
    maxMidi: Math.max(song.maxMidi, ...all.map((n) => n.midi)),
    duration: Math.max(lastTake.to, ...all.map((n) => n.end)),
    firstStart: Math.min(...all.map((n) => n.start)),
    meta: song.meta,
  };
  player.load(rsong);
  player.mode = 'listen';
  player.rebuild();
  player.seek(Math.max(player.startTime, lastTake.from - 0.3));
  document.body.classList.add('in-review');
  setView('notes', false);
  applyKeyboardRange();

  // Bilan
  const s = result.summary;
  const s_ = (n) => (n > 1 ? 's' : '');
  const parts = timing
    ? [tr`${s.ok} à temps`, tr`${s.early} en avance`, tr`${s.late} en retard`]
    : [tr`${s.ok} juste${s_(s.ok)}`];
  parts.push(tr`${s.missed} oubliée${s_(s.missed)}`, tr`${s.wrong} fausse${s_(s.wrong)}`);
  $('rvSummary').textContent = parts.filter((x, i) => i === 0 || !x.startsWith('0 ')).join(' · ');
  $('rvAdvice').textContent = timing
    ? timingAdvice(s)
    : tr('En mode « Apprendre », l’appli vous attend : seul le choix des notes est comparé. Jouez « En rythme » pour comparer aussi le rythme.');
  const box = $('rvBars');
  box.innerHTML = '';
  for (const b of result.bars.slice(0, 4)) {
    const btn = document.createElement('button');
    btn.className = 'btn small';
    btn.textContent = tr`Travailler la mesure ${b.bar} (${b.errors} erreur${b.errors > 1 ? 's' : ''})`;
    btn.onclick = () => practiceBar(b.bar);
    box.append(btn);
  }
  if (!result.bars.length) box.innerHTML = `<span class="muted small">${tr`Aucune erreur : rien à retravailler !`}</span>`;
  $('reviewBar').hidden = false;
  updateReviewButtons();
  updateStats();
  togglePlay();
}

// Fin de la révision : le morceau revient tel qu'il était
function exitReview() {
  if (!review) return;
  const r = review;
  review = null;
  if (player.playing) togglePlay();
  player.load(r.song);
  player.mode = r.mode;
  player.hands = r.hands;
  player.rebuild();
  player.loop = r.loop;
  player.restart();
  document.body.classList.remove('in-review');
  $('reviewBar').hidden = true;
  setView(r.view, false);
  applyKeyboardRange();
  updateLoopUI();
  updateStats();
  updatePlayButton();
  updateReviewButtons();
}
// Un autre morceau est chargé : la révision est abandonnée
function dropReview() {
  review = null;
  lastTake = null;
  take = null;
  document.body.classList.remove('in-review');
  $('reviewBar').hidden = true;
}

// Boucle sur une mesure ratée, un peu plus lentement
function practiceBar(number) {
  const bars = review?.bars;
  exitReview();
  if (!bars) return;
  const { a, b } = bars.range(number);
  player.clearLoop();
  player.setLoopA(a);
  player.setLoopB(Math.max(b, a + 0.5));
  player.loop.on = true;
  player.jumpToLoopStart();
  if (player.speed > 0.8) setTempo(Math.round(player.speed * 80 / 5) * 5);
  updateLoopUI();
  saveSettings();
  toast(tr`Boucle sur la mesure ${number}, au tempo ${Math.round(player.speed * 100)} %. Lancez la lecture.`);
}

$('btnReview').onclick = startReview;
$('btnReviewPill').onclick = startReview;
$('btnReviewClose').onclick = exitReview;

// --- Grille d'accords (accompagnement) ---
let chordIdx = -2;
function updateChordStrip() {
  const chords = !review && !freePlay.on && player.song?.chords;
  if (!chords) {
    if (!$('chordStrip').hidden) $('chordStrip').hidden = true;
    chordIdx = -2;
    return;
  }
  const t = player.time + 0.05;
  let i = -1;
  while (i + 1 < chords.length && chords[i + 1].start <= t) i++;
  if (i === chordIdx && !$('chordStrip').hidden) return;
  chordIdx = i;
  if (player.song.sheet) highlightSheet(i);
  const now = chords[Math.max(0, i)];
  const next = chords.slice(Math.max(0, i) + 1).find((c) => c.symbol !== now.symbol);
  $('csNow').textContent = now.symbol;
  $('csNow').title = now.name;
  $('csNext').textContent = next ? tr`puis ${next.symbol}` : '';
  $('chordStrip').hidden = false;
}

const ACC_ROLE = { chords: tr('les accords'), melody: tr('la mélodie') };
function renderAccSetup() {
  const sel = $('accPiece');
  if (!sel.options.length) {
    for (const p of ACCOMP_PIECES) sel.add(new Option(p.title, p.id));
  }
  sel.value = drillPrefs.accPiece || ACCOMP_PIECES[0].id;
  setActive($('accRoleSeg'), $('accRoleSeg').querySelector(`[data-role="${drillPrefs.accRole || 'chords'}"]`));
  setActive($('accLevelSeg'), $('accLevelSeg').querySelector(`[data-level="${drillPrefs.accLevel || 1}"]`));
  $('accLevelHint').textContent = ACCOMP_LEVELS[drillPrefs.accLevel || 1];
}
$('accPiece').addEventListener('change', () => {
  drillPrefs.accPiece = $('accPiece').value;
  saveDrillPrefs();
});
$('accRoleSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  drillPrefs.accRole = b.dataset.role;
  saveDrillPrefs();
  renderAccSetup();
});
$('accLevelSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  drillPrefs.accLevel = +b.dataset.level;
  saveDrillPrefs();
  renderAccSetup();
});

function startAccompaniment() {
  synth.ensure();
  setLesson(null);
  const piece = ACCOMP_PIECES.find((p) => p.id === drillPrefs.accPiece) || ACCOMP_PIECES[0];
  const level = drillPrefs.accLevel || 1;
  const role = drillPrefs.accRole || 'chords';
  const a = buildAccompaniment(piece, level);
  const song = buildSong(tr`${a.title} · vous jouez ${ACC_ROLE[role]}`, a.parts, role === 'chords' ? ['A', 'L'] : ['R', 'A']);
  song.meta = a.meta;
  song.chords = a.chords;
  current = null;
  leaveSight();
  if (reading.trainer) closeReading(false);
  loadSong(song);
  setMode('wait');
  setHands('RL');
  setTempo(100);
  showLibrary(false);
  toast(role === 'chords'
    ? tr('Suivez la grille : jouez chaque accord à la main gauche, dans la position de votre choix.')
    : tr('Jouez la mélodie : l’appli vous accompagne avec les accords.'));
}
$('btnAccStart').onclick = startAccompaniment;

// --- Grilles d'accords de chansons ---
let sheetEditing = null; // entrée modifiée (null = nouvelle grille)
$('sheetStyle').innerHTML = Object.entries(SHEET_STYLES).map(([k, l]) => `<option value="${k}">${l}</option>`).join('');
$('sheetTranspose').innerHTML = Array.from({ length: 13 }, (_, k) => k - 6)
  .map((t) => `<option value="${t}">${t === 0 ? tr('Aucune') : tr`${t > 0 ? '+' : '−'}${Math.abs(t)} demi-ton${Math.abs(t) > 1 ? 's' : ''}`}</option>`)
  .join('');

function openSheetDialog(entry = null) {
  sheetEditing = entry;
  const sh = entry?.sheet || { text: '', bpm: 90, num: 4, chordBars: 1, style: 'block', transpose: 0 };
  $('sheetDialogTitle').textContent = entry ? tr('Modifier la grille') : tr('Nouvelle grille d’accords');
  $('sheetTitle').value = entry?.title || '';
  $('sheetText').value = sh.text;
  $('sheetBpm').value = sh.bpm;
  $('sheetNum').value = sh.num;
  $('sheetBars').value = sh.chordBars;
  $('sheetStyle').value = sh.style;
  $('sheetTranspose').value = sh.transpose;
  checkSheet();
  $('sheetDialog').returnValue = '';
  $('sheetDialog').showModal();
}

function checkSheet() {
  const sheet = parseSheet($('sheetText').value);
  const el = $('sheetCheck');
  const shift = +$('sheetTranspose').value || 0;
  if (!$('sheetText').value.trim()) {
    el.textContent = '';
    el.classList.remove('bad');
  } else if (!sheet.events.length) {
    el.textContent = tr('Aucun accord reconnu pour l’instant.');
    el.classList.add('bad');
  } else {
    const names = [...new Set(sheet.events.map((e) => chordLabel(e.chord, naming.letters, shift)))];
    el.textContent = tr`${sheet.events.length} accord${sheet.events.length > 1 ? 's' : ''} reconnu${sheet.events.length > 1 ? 's' : ''} : ${names.slice(0, 12).join(', ')}${names.length > 12 ? '…' : ''}`;
    el.classList.remove('bad');
  }
  if (!$('sheetTitle').value.trim() && sheet.title) $('sheetTitle').placeholder = sheet.title;
  return sheet;
}
$('sheetText').addEventListener('input', checkSheet);
$('sheetTranspose').addEventListener('change', checkSheet);
$('btnNewSheet').onclick = () => openSheetDialog(null);
$('sheetOk').addEventListener('click', (e) => {
  if (!checkSheet().events.length) {
    e.preventDefault();
    $('sheetText').focus();
  }
});
$('sheetDialog').addEventListener('close', async () => {
  if ($('sheetDialog').returnValue !== 'ok') return;
  const sheet = parseSheet($('sheetText').value);
  if (!sheet.events.length) return;
  const bpm = Math.max(30, Math.min(220, Math.round(+$('sheetBpm').value) || 90));
  const data = {
    text: $('sheetText').value,
    bpm,
    num: +$('sheetNum').value || 4,
    chordBars: +$('sheetBars').value || 1,
    style: $('sheetStyle').value,
    transpose: +$('sheetTranspose').value || 0,
  };
  const title = $('sheetTitle').value.trim() || sheet.title || tr('Chanson');
  const entry = sheetEditing || { id: `sheet-${Date.now()}`, kind: 'sheet', addedAt: Date.now(), lastPlayed: null, best: {}, settings: null, data: null, size: 0 };
  Object.assign(entry, { title, sheet: data, assign: ['R', 'L'] });
  entry.size = data.text.length;
  try {
    await library.put(entry);
    await openEntry(entry);
  } catch (err) {
    toast(err.message || tr('Impossible d’enregistrer cette grille.'));
  }
});

// Paroles et accords : construits une fois par chanson, puis surlignés au fil de la lecture
let sheetFor = null;
function renderSheet(song) {
  const box = $('sheetLines');
  box.innerHTML = '';
  sheetFor = song;
  for (const l of song.sheet.lines) {
    const div = document.createElement('div');
    div.className = `sl sl-${l.kind}`;
    if (l.kind === 'label') div.textContent = l.text;
    else if (l.kind !== 'blank') {
      for (const seg of l.segments) {
        if (seg.bar) {
          const b = document.createElement('span');
          b.className = 'sbar';
          b.textContent = '|';
          div.append(b);
          continue;
        }
        const sp = document.createElement('span');
        sp.className = `seg${seg.chord ? ' has-chord' : ''}`;
        const ch = document.createElement('b');
        ch.className = 'ch';
        if (seg.chord) {
          ch.dataset.ev = seg.ev;
          ch.textContent = song.chords[seg.ev]?.symbol ?? '';
        }
        const tx = document.createElement('span');
        tx.className = 'tx';
        tx.textContent = seg.text || (seg.chord && l.kind === 'lyric' ? ' ' : '');
        sp.append(ch, tx);
        div.append(sp);
      }
    }
    box.append(div);
  }
  box.scrollTop = 0;
}

function highlightSheet(i) {
  const song = player.song;
  if (sheetFor !== song) renderSheet(song);
  const box = $('sheetLines');
  const idx = song.chords[Math.max(0, i)]?.ev ?? 0;
  for (const el of box.querySelectorAll('.ch.now, .ch.next')) el.classList.remove('now', 'next');
  for (const el of box.querySelectorAll('.sl.cur')) el.classList.remove('cur');
  for (const el of box.querySelectorAll('.ch[data-ev]')) el.classList.toggle('done', +el.dataset.ev < idx && i >= 0);
  const nowEl = box.querySelector(`.ch[data-ev="${idx}"]`);
  const nextEl = box.querySelector(`.ch[data-ev="${idx + 1}"]`);
  if (i >= 0) nowEl?.classList.add('now');
  else nowEl?.classList.add('next');
  if (i >= 0) nextEl?.classList.add('next');
  const line = nowEl?.closest('.sl');
  if (line) {
    line.classList.add('cur');
    const target = line.offsetTop - box.clientHeight * 0.3;
    if (Math.abs(box.scrollTop - target) > 4) box.scrollTop = Math.max(0, target);
  }
}

// Accord joué au piano comparé à celui de la grille
function updatePlayedChord() {
  const chords = player.song?.chords;
  const el = $('csPlayed');
  if (!chords || $('chordStrip').hidden) return;
  const midis = [...pressed.keys()];
  const cur = chords[Math.max(0, chordIdx)];
  if (!midis.length || !cur) {
    el.textContent = '';
    el.classList.remove('ok');
    return;
  }
  const held = new Set(midis.map((m) => m % 12));
  const ok = cur.pcs ? cur.pcs.every((p) => held.has(p) || (cur.pcs.length > 3 && p === (cur.pcs[0] + 7) % 12)) : false;
  const rec = recognizeChord(midis);
  el.textContent = ok ? tr('✓ juste') : rec?.kind === 'chord' ? tr`vous jouez ${rec.symbol}` : '';
  el.classList.toggle('ok', ok);
}

// Nom des notes changé : les accords des grilles suivent
$('noteNaming').addEventListener('change', () => {
  const song = player.song;
  if (!song?.sheet) return;
  for (const c of song.chords) if (c.chord) c.symbol = c.name = chordLabel(c.chord, naming.letters, c.shift);
  sheetFor = null;
  chordIdx = -2;
});

// --- Compte partagé : synchronisation entre vos appareils ---
const cloud = new Cloud();
let recovery = null; // lien « mot de passe oublié » ouvert : { token, email }
let syncing = null;
let syncTimer = 0;
let syncQuiet = false; // pendant une fusion, les enregistrements ne relancent pas de synchronisation
const syncTime = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' });

function showCloud() {
  $('cloudBox').hidden = !cloud.configured;
  $('cloudReset').hidden = !recovery;
  $('cloudResetUser').textContent = recovery?.email || '';
  $('cloudSignedOut').hidden = !!recovery || cloud.signedIn;
  $('cloudSignedIn').hidden = !!recovery || !cloud.signedIn;
  $('cloudUser').textContent = cloud.email;
  const last = +localStorage.getItem('notes-filantes-last-sync') || 0;
  if (cloud.signedIn && !syncing) $('cloudStatus').textContent = last ? tr`Dernière synchronisation à ${syncTime.format(new Date(last))}.` : '';
}
if (!cloud.configured) $('cloudBox').previousElementSibling.hidden = true; // pas de projet configuré : rubrique masquée

async function syncNow({ silent = true } = {}) {
  if (!cloud.configured || !cloud.signedIn) return;
  if (syncing) return syncing;
  clearTimeout(syncTimer);
  syncing = (async () => {
    $('cloudStatus').textContent = tr('Synchronisation…');
    try {
      const remote = await cloud.download();
      let result = null;
      if (remote) {
        syncQuiet = true;
        try {
          result = await applyBackup(remote);
        } finally {
          syncQuiet = false;
        }
      }
      progress.save();
      await cloud.upload(JSON.stringify(makeBackup(await library.all(), localStorage)));
      localStorage.setItem('notes-filantes-last-sync', String(Date.now()));
      const news = [];
      if (result?.added) news.push(tr`${result.added} morceau${result.added > 1 ? 'x' : ''} reçu${result.added > 1 ? 's' : ''}`);
      if (result?.merged) news.push(tr`${result.merged} mis à jour`);
      if (result?.removed) news.push(tr`${result.removed} supprimé${result.removed > 1 ? 's' : ''}`);
      if (result?.changed?.some((k) => k !== DELETED_KEY)) news.push(tr('progression mise à jour'));
      if (news.length) toast(tr`Compte partagé : ${news.join(', ')}.`);
      else if (!silent) toast(tr('Tout est à jour sur vos appareils.'));
    } catch (err) {
      console.warn(err);
      if (!silent || /reconnectez|session/i.test(err.message)) toast(err.message || tr('Synchronisation impossible.'));
      $('cloudStatus').textContent = err.message || tr('Synchronisation impossible.');
      syncing = null;
      showCloud();
      return;
    }
    syncing = null;
    showCloud();
  })();
  return syncing;
}

// Après une modification : synchronisation groupée quelques secondes plus tard
function scheduleSync(delay = 8000) {
  if (!cloud.signedIn || syncQuiet) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncNow(), delay);
}
for (const m of ['put', 'delete']) {
  const orig = library[m].bind(library);
  library[m] = async (...a) => {
    const r = await orig(...a);
    scheduleSync();
    return r;
  };
}
document.addEventListener('visibilitychange', () => {
  if (!cloud.signedIn) return;
  if (document.hidden) {
    if (syncTimer || progress.dirty) syncNow(); // on part : on envoie ce qui reste
  } else if (Date.now() - (+localStorage.getItem('notes-filantes-last-sync') || 0) > 60000) syncNow();
});
setInterval(() => {
  if (!document.hidden && !player.playing) syncNow();
}, 5 * 60 * 1000);

async function cloudAuth(create) {
  const email = $('cloudEmail').value.trim();
  const password = $('cloudPassword').value;
  if (!email || !password) return toast(tr('Indiquez votre e-mail et votre mot de passe.'));
  $('cloudStatus').textContent = create ? tr('Création du compte…') : tr('Connexion…');
  try {
    if (create) {
      const now = await cloud.signUp(email, password);
      if (!now) {
        $('cloudStatus').textContent = tr('Compte créé : confirmez votre adresse avec le lien reçu par e-mail, puis connectez-vous ici.');
        return;
      }
    } else await cloud.signIn(email, password);
    $('cloudPassword').value = '';
    showCloud();
    toast(tr`Connecté : ${cloud.email}. Vos appareils connectés à ce compte partagent maintenant leurs morceaux.`);
    await syncNow({ silent: false });
  } catch (err) {
    $('cloudStatus').textContent = err.message;
  }
}
$('btnCloudSignIn').onclick = () => cloudAuth(false);
$('btnCloudSignUp').onclick = () => cloudAuth(true);
for (const id of ['cloudEmail', 'cloudPassword']) {
  $(id).addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault(); // la touche Entrée ne ferme pas les réglages
    cloudAuth(false);
  });
}

// Mot de passe oublié : un e-mail avec un lien, qui ramène ici pour choisir le nouveau
$('btnCloudForgot').onclick = async () => {
  const email = $('cloudEmail').value.trim();
  if (!email) return toast(tr('Indiquez d’abord votre e-mail.'));
  $('btnCloudForgot').disabled = true;
  $('cloudStatus').textContent = tr('Envoi de l’e-mail…');
  try {
    await cloud.requestReset(email, new URL('./', location.href).href);
    $('cloudStatus').textContent = tr`Si un compte existe pour ${email}, un e-mail vient de partir : ouvrez son lien pour choisir un nouveau mot de passe (regardez aussi dans les indésirables).`;
  } catch (err) {
    $('cloudStatus').textContent = err.message;
  }
  $('btnCloudForgot').disabled = false;
};

function endRecovery() {
  recovery = null;
  $('cloudNewPassword').value = $('cloudNewPassword2').value = '';
  $('cloudStatus').textContent = '';
  showCloud();
}

async function saveNewPassword() {
  const password = $('cloudNewPassword').value;
  if (password.length < 6) return toast(tr('Mot de passe trop court (6 caractères au moins).'));
  if (password !== $('cloudNewPassword2').value) return toast(tr('Les deux mots de passe sont différents.'));
  if (!recovery || $('btnCloudReset').disabled) return;
  $('btnCloudReset').disabled = true;
  $('cloudStatus').textContent = tr('Enregistrement…');
  try {
    await cloud.resetPassword(recovery.token, password);
    endRecovery();
    toast(tr`Mot de passe modifié. Connecté : ${cloud.email}.`);
    await syncNow({ silent: false });
  } catch (err) {
    $('cloudStatus').textContent = err.message;
  } finally {
    $('btnCloudReset').disabled = false;
  }
}
$('btnCloudReset').onclick = saveNewPassword;
$('btnCloudResetCancel').onclick = endRecovery;
for (const id of ['cloudNewPassword', 'cloudNewPassword2']) {
  $(id).addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    saveNewPassword();
  });
}

$('btnCloudSync').onclick = () => syncNow({ silent: false });
$('btnCloudSignOut').onclick = async () => {
  await syncNow();
  await cloud.signOut();
  $('cloudStatus').textContent = tr('Déconnecté. Les morceaux restent sur cet appareil.');
  showCloud();
};
const recovered = cloud.configured ? parseRecovery(location.hash) : null;
if (recovered) {
  history.replaceState(null, '', location.pathname + location.search); // le jeton ne reste pas dans l'adresse
  if (recovered.token) recovery = recovered;
}
showCloud();
if (recovered) {
  if (recovered.error) $('cloudStatus').textContent = recovered.error;
  $('settingsDialog').showModal();
}
if (cloud.signedIn && !recovery) setTimeout(() => syncNow(), 2500);

// --- Jeu libre : vos notes montent, l'appli nomme les accords ---
const freePlay = { on: false, rising: [], held: new Map() };
function startFreePlay(quiet = false) {
  synth.ensure();
  stopImprov();
  setLesson(null);
  leaveSight();
  if (review) exitReview();
  if (reading.trainer) closeReading(false);
  if (drill.trainer) closeDrill(false);
  if (player.playing) togglePlay();
  freePlay.on = true;
  freePlay.rising = [];
  freePlay.held.clear();
  document.body.classList.add('free-play');
  $('songTitle').textContent = tr('Jeu libre');
  $('endCard').hidden = true;
  showLibrary(false);
  applyKeyboardRange();
  updateFreeChord();
  updateReviewButtons();
  if (!quiet) toast(tr('Jeu libre : jouez ce que vous voulez. Le bouton rouge enregistre votre jeu.'));
}
function stopFreePlay() {
  stopImprov();
  if (!freePlay.on) return;
  freePlay.on = false;
  freePlay.rising = [];
  freePlay.held.clear();
  document.body.classList.remove('free-play');
  $('freeChord').hidden = true;
  $('songTitle').textContent = player.song?.name || tr('Aucun morceau');
  applyKeyboardRange();
}
function freeNoteOn(midi, velocity) {
  const n = { midi, velocity, t0: performance.now() / 1000, t1: null, hand: improv.on ? improvNoteHand(midi) : midi >= 60 ? 'R' : 'L' };
  freePlay.held.get(midi) && (freePlay.held.get(midi).t1 = n.t0);
  freePlay.held.set(midi, n);
  freePlay.rising.push(n);
  updateFreeChord();
}
function freeNoteOff(midi) {
  const n = freePlay.held.get(midi);
  if (!n) return;
  n.t1 = performance.now() / 1000;
  freePlay.held.delete(midi);
  updateFreeChord();
}
function updateFreeChord() {
  const box = $('freeChord');
  if (!freePlay.on || !renderer.showNames) {
    box.hidden = true;
    return;
  }
  const r = recognizeChord([...freePlay.held.keys()]);
  box.hidden = false;
  if (!r) {
    // Rien d'enfoncé : le dernier accord reste affiché, estompé
    box.classList.add('faded');
    if (!$('fcSymbol').textContent) {
      $('fcSymbol').textContent = '♪';
      $('fcName').textContent = tr('Jouez une note ou un accord');
      $('fcNotes').textContent = '';
    }
    return;
  }
  box.classList.remove('faded');
  $('fcSymbol').textContent = r.symbol;
  $('fcName').textContent = r.name;
  $('fcNotes').textContent = r.kind === 'note' ? '' : r.notes.join(' · ');
}
$('btnFreePlay').onclick = startFreePlay;

// --- Éditeur de notes ---
const editor = new NoteEditor($('edCanvas'), {
  onChange: () => updateEditorUI(),
  onSound: (m, on) => (on ? soundOn(m, 80) : soundOff(m)),
});
let editing = null; // { entry, savedEdits, key, saved }
const edPlay = { on: false, t: 0, idx: 0, active: [] };
const MAJOR_KEY_NAMES = [tr('Sol♭'), tr('Ré♭'), tr('La♭'), tr('Mi♭'), tr('Si♭'), tr('Fa'), tr('Do'), tr('Sol'), tr('Ré'), tr('La'), tr('Mi'), tr('Si'), tr('Fa♯')];
const MINOR_KEY_NAMES = [tr('Mi♭'), tr('Si♭'), tr('Fa'), tr('Do'), tr('Sol'), tr('Ré'), tr('La'), tr('Mi'), tr('Si'), tr('Fa♯'), tr('Do♯'), tr('Sol♯'), tr('Ré♯')];
const keyLabel = (k) => (k ? `${(k.minor ? MINOR_KEY_NAMES : MAJOR_KEY_NAMES)[k.sf + 6]} ${k.minor ? tr('mineur') : tr('majeur')}` : tr('inconnue'));
for (const minor of [false, true]) {
  for (let sf = -6; sf <= 6; sf++) $('edKey').add(new Option(keyLabel({ sf, minor }), `${sf}|${minor ? 1 : 0}`));
}

const canEdit = (e) => !!e.data && !isMusicXml(e);

async function openEditor(entry, review = false) {
  try {
    const { parts, meta } = sourceOf(entry);
    const assign = entry.assign?.length === parts.length ? entry.assign : guessHands(parts);
    // Pistes d'accompagnement : gardées à part et remises telles quelles à l'enregistrement
    const settings = trackSettings(parts, entry.tracks);
    const hasHands = assign.some((a) => 'RLDS'.includes(a));
    const others = hasHands ? parts.map((p, i) => ({ name: p.name, notes: p.notes, assign: assign[i], settings: settings[i] })).filter((p) => 'AHM'.includes(p.assign)) : [];
    const handSettings = settings.find((_, i) => 'RLDS'.includes(assign[i])) || settings[0];
    const song = buildSong(entry.title, parts, others.length ? assign.map((a) => ('AHM'.includes(a) ? 'M' : a)) : assign);
    applyFingers(song, entry.fingers);
    const notes = markDoubts(entry, song.notes).map((n) => ({ ...n, hand: n.hand === 'R' || n.hand === 'L' ? n.hand : n.midi >= 60 ? 'R' : 'L' }));
    let timing = { beats: null, num: meta?.time?.[0]?.num || 4, phase: 0 };
    let key = meta?.key?.[0] ? { sf: meta.key[0].sf, minor: !!meta.key[0].minor } : null;
    let autoDetected = false;
    if (entry.transcribed && !entry.timing) {
      // Ancienne transcription sans tempo : on le détecte tout de suite
      const t = analyseTiming(notes);
      if (t) {
        timing = { beats: t.beats, num: t.num, phase: t.phase };
        key = t.key;
        autoDetected = true;
      }
    } else {
      timing.beats = beatsFromMeta(meta, song.duration);
    }
    if (!key) key = detectKey(notes);
    if (player.playing) togglePlay();
    editing = { entry, savedEdits: 0, key, saved: false, others, handSettings, passage: null };
    $('edTitle').textContent = entry.title;
    $('editor').hidden = false;
    document.body.classList.add('in-editor');
    $('library').hidden = true;
    await new Promise((r) => requestAnimationFrame(r));
    editor.load({ notes, ...timing });
    editor.edits = autoDetected ? 1 : 0; // tempo trouvé : à enregistrer
    if (autoDetected) toast(tr('Tempo et mesures détectés : vérifiez-les dans « Nettoyage et partition », puis enregistrez.'));
    $('edKey').value = `${key.sf}|${key.minor ? 1 : 0}`;
    updateEditorUI();
    if (review) stepPassage(1);
  } catch (err) {
    console.error(err);
    toast(err.message || tr('Impossible de modifier ce morceau.'));
  }
}

// --- Vérification des mains : d'un passage douteux au suivant ---
const samePassage = (p) => editing.passage !== null && Math.abs(p.start - editing.passage) < 0.001;
function stepPassage(dir) {
  const list = editor.passages;
  if (!list.length) return;
  const at = editing.passage ?? -Infinity;
  const p = dir > 0 ? list.find((x) => x.start > at + 0.001) || list[0] : [...list].reverse().find((x) => x.start < at - 0.001) || list[list.length - 1];
  editing.passage = p.start;
  stopEditorPlay();
  editor.showPassage(p);
}
function settlePassage(swap) {
  const p = editor.passages.find(samePassage);
  if (!p) return stepPassage(1);
  editor.settlePassage(p, swap);
  if (editor.passages.length) stepPassage(1);
  else {
    editor.selected.clear();
    editor.draw();
    updateEditorUI();
    toast(tr('Toutes les mains sont vérifiées. Pensez à enregistrer.'));
  }
}
$('btnEdRevPrev').onclick = () => stepPassage(-1);
$('btnEdRevNext').onclick = () => stepPassage(1);
$('btnEdRevOk').onclick = () => settlePassage(false);
$('btnEdRevSwap').onclick = () => settlePassage(true);
$('btnSongDoubts').onclick = () => {
  $('settingsDialog').close();
  openEditor(current, true);
};
function updateReviewUI() {
  const list = editor.passages;
  const i = list.findIndex(samePassage);
  const was = $('edReview').hidden;
  $('edReview').hidden = !list.length;
  $('edReviewInfo').textContent = i >= 0 ? tr`Mains à vérifier : passage ${i + 1} sur ${list.length}` : tr`Mains à vérifier : ${list.length} passage${list.length > 1 ? 's' : ''}`;
  $('btnEdRevOk').disabled = $('btnEdRevSwap').disabled = i < 0;
  if (was !== $('edReview').hidden) {
    requestAnimationFrame(() => {
      editor.resize();
      editor.draw();
    });
  }
}

function updateEditorUI() {
  if (!editing) return;
  updateReviewUI();
  const sel = editor.selected.size;
  for (const id of ['btnEdDelete', 'btnEdHandR', 'btnEdHandL', 'btnEdUp', 'btnEdDown']) $(id).disabled = !sel;
  $('btnEdUndo').disabled = !editor.undoStack.length;
  const dirty = editor.edits !== editing.savedEdits;
  $('btnEdSave').disabled = !dirty;
  $('edInfo').textContent = sel ? tr`${sel} note${sel > 1 ? 's' : ''} sélectionnée${sel > 1 ? 's' : ''}` : `${editor.notes.length} notes`;
  const b = editor.beats;
  $('edTiming').textContent = b
    ? tr`Environ ${bpmOf(b)} noires par minute · mesure à ${editor.num} temps · ${keyLabel(editing.key)}. Les barres verticales marquent les temps, les plus claires les débuts de mesure.`
    : tr('Pas de tempo connu : la partition sera approximative. Touchez « Détecter ».');
  for (const id of ['btnEdFaster', 'btnEdSlower', 'btnEdPhaseL', 'btnEdPhaseR']) $(id).disabled = !b;
  for (const btn of $('edMeterSeg').querySelectorAll('button')) {
    btn.classList.toggle('active', +btn.dataset.num === editor.num);
    btn.disabled = !b;
  }
  $('edSplitLabel').textContent = noteName(+$('edSplit').value);
  const weak = editor.weakCount(+$('edWeak').value);
  $('edWeakLabel').textContent = tr`force < ${$('edWeak').value} : ${weak} note${weak > 1 ? 's' : ''}`;
  $('btnEdWeak').disabled = !weak;
}

$('edToolSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  editor.tool = b.dataset.tool;
  setActive($('edToolSeg'), b);
});
$('btnEdDelete').onclick = () => editor.deleteSelected();
$('btnEdHandR').onclick = () => editor.setHand('R');
$('btnEdHandL').onclick = () => editor.setHand('L');
$('btnEdUp').onclick = () => editor.transpose(1);
$('btnEdDown').onclick = () => editor.transpose(-1);
$('btnEdUndo').onclick = () => editor.undo();
$('btnEdZoomIn').onclick = () => editor.zoom(1.4);
$('btnEdZoomOut').onclick = () => editor.zoom(1 / 1.4);
$('btnEdPanel').onclick = () => {
  const open = $('edPanel').hidden;
  $('edPanel').hidden = !open;
  $('btnEdPanel').setAttribute('aria-expanded', String(open));
  requestAnimationFrame(() => {
    editor.resize();
    editor.draw();
  });
};
$('edSplit').addEventListener('input', updateEditorUI);
$('edWeak').addEventListener('input', updateEditorUI);
$('btnEdSplit').onclick = () => {
  editor.splitHands(+$('edSplit').value);
  toast(tr`Main droite à partir de ${noteName(+$('edSplit').value)}.`);
};
$('btnEdAutoHands').onclick = () => {
  editor.autoHands();
  toast(tr('Mains réparties automatiquement. « Annuler » revient en arrière.'));
};
$('btnEdWeak').onclick = () => {
  const n = editor.removeWeak(+$('edWeak').value);
  toast(tr`${n} note${n > 1 ? 's' : ''} supprimée${n > 1 ? 's' : ''}. « Annuler » les remet.`);
};
$('btnEdDetect').onclick = () => {
  const t = analyseTiming(editor.notes);
  if (!t) return toast(tr('Pas assez de notes pour trouver le tempo.'));
  editing.key = t.key;
  $('edKey').value = `${t.key.sf}|${t.key.minor ? 1 : 0}`;
  editor.setTiming({ beats: t.beats, num: t.num, phase: t.phase });
  toast(tr`Tempo détecté : environ ${bpmOf(t.beats)} à la noire, mesure à ${t.num} temps, ${keyLabel(t.key)}.`);
};
$('btnEdFaster').onclick = () => editor.setTiming({ beats: doubleBeats(editor.beats), phase: editor.phase * 2 });
$('btnEdSlower').onclick = () => {
  if (editor.beats.length < 4) return;
  editor.setTiming({ beats: halveBeats(editor.beats, editor.phase % 2), phase: Math.floor(editor.phase / 2) });
};
$('edMeterSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  editor.setTiming({ num: +b.dataset.num, phase: editor.phase % +b.dataset.num });
});
$('btnEdPhaseL').onclick = () => editor.setTiming({ phase: (editor.phase + editor.num - 1) % editor.num });
$('btnEdPhaseR').onclick = () => editor.setTiming({ phase: (editor.phase + 1) % editor.num });
$('edKey').addEventListener('change', () => {
  const [sf, minor] = $('edKey').value.split('|');
  editing.key = { sf: +sf, minor: minor === '1' };
  editor.edits++;
  updateEditorUI();
});

// Écoute depuis la note sélectionnée (ou le bord gauche de la vue)
function stopEditorPlay() {
  if (!edPlay.on) return;
  edPlay.on = false;
  for (const m of edPlay.active) soundOff(m.midi);
  edPlay.active = [];
  editor.playhead = null;
  editor.draw();
  $('btnEdPlay').textContent = tr('Écouter');
}
$('btnEdPlay').onclick = () => {
  if (edPlay.on) return stopEditorPlay();
  synth.ensure();
  const sel = [...editor.selected];
  edPlay.t = sel.length ? Math.min(...sel.map((n) => n.start)) - 0.05 : Math.max(0, editor.t0);
  edPlay.idx = editor.notes.findIndex((n) => n.start >= edPlay.t);
  if (edPlay.idx < 0) return;
  edPlay.on = true;
  edPlay.active = [];
  $('btnEdPlay').textContent = tr('Arrêter');
};
function tickEditorPlay(dt) {
  if (!edPlay.on) return;
  edPlay.t += dt;
  const notes = editor.notes;
  while (edPlay.idx < notes.length && notes[edPlay.idx].start <= edPlay.t) {
    const n = notes[edPlay.idx++];
    soundOn(n.midi, n.velocity);
    edPlay.active.push({ midi: n.midi, end: n.end });
  }
  edPlay.active = edPlay.active.filter((a) => {
    if (a.end > edPlay.t) return true;
    soundOff(a.midi);
    return false;
  });
  editor.playhead = edPlay.t;
  const right = editor.timeAt(editor.w - 40);
  if (edPlay.t > right) editor.t0 += right - editor.t0 - 1;
  editor.draw();
  if (edPlay.idx >= notes.length && !edPlay.active.length) stopEditorPlay();
}

async function saveEditor() {
  if (!editing) return;
  stopEditorPlay();
  const { entry } = editing;
  let notes = editor.notes.map((n) => ({ ...n }));
  if (!notes.length) return toast(tr('Il ne reste aucune note : ajoutez-en avant d’enregistrer.'));
  let meta = null;
  if (editor.beats) {
    const rest = editing.others.flatMap((p) => p.notes);
    const first = [...notes, ...rest].reduce((m, n) => Math.min(m, n.start), Infinity);
    const last = rest.reduce((m, n) => Math.max(m, n.end), editor.duration);
    const built = buildTimingMeta(editor.beats, { num: editor.num, phase: editor.phase, key: editing.key }, last, first);
    meta = built.meta;
    notes = notes.map((n) => ({ ...n, start: n.start + built.shift, end: n.end + built.shift }));
    for (const p of editing.others) p.notes = p.notes.map((n) => ({ ...n, start: n.start + built.shift, end: n.end + built.shift }));
    // L'éditeur continue avec les temps recalés (1re mesure au début)
    editor.notes = notes.map((n) => ({ ...n }));
    editor.beats = built.beats;
    editor.phase = 0;
    editor.t0 += built.shift;
    if (editing.passage !== null) editing.passage += built.shift;
    editor.selected.clear();
  }
  const tracks = ['R', 'L']
    .map((hand) => ({ hand, name: hand === 'R' ? tr('Main droite') : tr('Main gauche'), notes: notes.filter((n) => n.hand === hand) }))
    .filter((t) => t.notes.length);
  const hands = tracks.length;
  tracks.push(...editing.others.map((p) => ({ hand: p.assign, name: p.name, notes: p.notes })));
  const bytes = writeMidi(tracks, { title: entry.title, meta });
  const back = parseMidi(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const fingers = back.parts.length === tracks.length ? carryFingers(tracks, back.parts, fingerKey) : {};
  if (Object.keys(fingers).length) entry.fingers = fingers;
  else delete entry.fingers;
  if (editing.others.length) entry.tracks = tracks.map((_, i) => (i < hands ? editing.handSettings : editing.others[i - hands].settings));
  const doubts = notes.filter((n) => n.doubt).map((n) => [Math.round(n.start * 1000), n.midi]);
  if (doubts.length) entry.handDoubts = doubts;
  else delete entry.handDoubts;
  Object.assign(entry, {
    data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    size: bytes.byteLength,
    format: 'midi',
    assign: tracks.map((t) => t.hand),
    timing: !!meta,
    edited: Date.now(),
    noteCount: notes.length,
    duration: tracks.reduce((m, t) => t.notes.reduce((x, n) => Math.max(x, n.end), m), 0),
  });
  try {
    await library.put(entry);
    editing.savedEdits = editor.edits;
    editing.saved = true;
    editor.draw();
    updateEditorUI();
    toast(tr('Modifications enregistrées.'));
  } catch {
    toast(tr('Impossible d’enregistrer sur cet appareil.'));
  }
}
$('btnEdSave').onclick = saveEditor;

async function closeEditor() {
  if (!editing) return;
  if (editor.edits !== editing.savedEdits) {
    const ok = await ask({ title: tr('Quitter sans enregistrer ?'), message: tr('Les modifications non enregistrées seront perdues.'), okLabel: tr('Quitter'), danger: true });
    if (!ok) return;
  }
  stopEditorPlay();
  const { entry, saved } = editing;
  editing = null;
  $('editor').hidden = true;
  document.body.classList.remove('in-editor');
  if (saved) await openEntry(entry); // le morceau corrigé est prêt à jouer
  else showLibrary(true);
}
$('btnEdBack').onclick = closeEditor;
window.addEventListener('keydown', (e) => {
  if (!editing || document.querySelector('dialog[open]') || ['INPUT', 'SELECT'].includes(e.target?.tagName)) return;
  if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    editor.deleteSelected();
  } else if (e.key === 'z' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    editor.undo();
  } else if (e.key === 'a' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    editor.selectAll();
    updateEditorUI();
  }
});
new ResizeObserver(() => {
  if (!editing) return;
  editor.resize();
  editor.draw();
}).observe($('edCanvas'));

// --- Envoi vers un autre appareil (partage Android) ---
// Android n'accepte de partager que certains types de fichiers (pas le MIDI) : on envoie un petit fichier texte
// au format des sauvegardes, que Notes Filantes sait importer sur l'autre appareil.
const canShareFiles = native || (() => {
  try {
    return !!navigator.canShare?.({ files: [new File(['x'], 'test.txt', { type: 'text/plain' })] });
  } catch {
    return false;
  }
})();
const safeName = (t) => t.replace(/[\\/:*?"<>|]+/g, '-').trim() || tr('morceau');

// Renvoie false si l'utilisateur annule (appli mobile : il choisit où ranger le fichier)
async function downloadFile(file) {
  if (native) {
    try {
      return await saveNative(file);
    } catch (err) {
      console.error(err);
      toast(tr('Impossible d’enregistrer le fichier.'));
      return false;
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return true;
}

// 'shared' | 'cancelled' | 'downloaded'
async function sendFile(file, title) {
  if (native) return (await shareNative(file, title)) ? 'shared' : 'cancelled';
  if (canShareFiles && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return 'shared';
    } catch (err) {
      if (err?.name === 'AbortError') return 'cancelled';
    }
  }
  downloadFile(file);
  return 'downloaded';
}

async function shareEntry(e) {
  const pack = makeBackup([e], { getItem: () => null });
  if (!pack.library.length) return toast(tr('Ce morceau est intégré à l’appli : il est déjà sur vos autres appareils.'));
  const file = new File([JSON.stringify(pack)], `${safeName(e.title)} - Notes Filantes.txt`, { type: 'text/plain' });
  const r = await sendFile(file, e.title);
  if (r === 'shared') toast(tr('Envoyé ! Sur l’autre appareil, ouvrez le fichier avec Notes Filantes, ou utilisez « Importer ».'));
  else if (r === 'downloaded') toast(tr`« ${file.name} » est dans vos téléchargements : importez-le sur l’autre appareil avec « Importer ».`);
}

$('btnBackupShare').hidden = !canShareFiles;
$('btnBackupShare').onclick = async () => {
  try {
    progress.save();
    const backup = makeBackup(await library.all(), localStorage);
    const d = new Date();
    const name = `notes-filantes-sauvegarde-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.txt`;
    const r = await sendFile(new File([JSON.stringify(backup)], name, { type: 'text/plain' }), tr('Sauvegarde Notes Filantes'));
    if (r === 'cancelled') return;
    localStorage.setItem('notes-filantes-last-backup', String(Date.now()));
    showBackupInfo();
    toast(r === 'shared' ? tr('Sauvegarde envoyée. Sur l’autre appareil : Réglages › Importer une sauvegarde.') : tr`Sauvegarde enregistrée : ${name}.`);
  } catch (err) {
    console.error(err);
    toast(tr('Impossible d’envoyer la sauvegarde.'));
  }
};

// Fichiers reçus par le menu « Partager » d'Android (appli installée), déposés par le service worker
async function receiveShared() {
  if (native) {
    return onSharedFiles(async (files, failed) => {
      if (failed) toast(tr('Un fichier reçu est illisible ou trop gros.'));
      await importFiles(files);
    }).catch((err) => console.error(err));
  }
  if (!new URLSearchParams(location.search).has('partage')) return;
  history.replaceState(null, '', location.pathname);
  try {
    const cache = await caches.open(SHARE_CACHE);
    const files = [];
    for (const req of await cache.keys()) {
      const res = await cache.match(req);
      const blob = await res.blob();
      files.push(new File([blob], decodeURIComponent(res.headers.get('x-name') || tr('fichier')), { type: blob.type }));
      await cache.delete(req);
    }
    if (files.length) await importFiles(files);
    else toast(tr('Aucun fichier reçu.'));
  } catch (err) {
    console.error(err);
    toast(tr('Impossible de lire le fichier reçu.'));
  }
}
const SHARE_CACHE = 'notes-filantes-partage';
const isImageFile = (f) => /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic|gif)$/i.test(f.name);
const isScoreFile = (f) => isImageFile(f) || f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
const isPackFile = (f) => /\.(txt|json)$/i.test(f.name) || ['text/plain', 'application/json'].includes(f.type);

// --- Improvisation guidée ---
const backing = new Backing(() => synth.ensure(), () => synth.master);
const improv = { on: false, style: 'blues', key: 9, scale: 'pentaMinor', marks: null, stats: null, tipBar: -1, tip: 0, shownBar: null, beat: -1 };

const improvSettings = () => {
  const style = STYLES[drillPrefs.impStyle] ? drillPrefs.impStyle : 'blues';
  const st = STYLES[style];
  return {
    style,
    key: drillPrefs.impKey ?? st.key,
    scale: st.scales[drillPrefs.impScale ?? 0],
    bpm: drillPrefs.impBpm ?? st.bpm,
  };
};

function renderImprovSetup() {
  if (!$('impStyle').options.length) {
    for (const [id, st] of Object.entries(STYLES)) $('impStyle').add(new Option(st.name, id));
  }
  const s = improvSettings();
  const st = STYLES[s.style];
  const sel = $('impKey');
  sel.innerHTML = '';
  KEY_NAMES.forEach((n, i) => sel.add(new Option(`${n}${st.minor ? tr(' mineur') : s.style === 'blues' ? '' : tr(' majeur')}`, i)));
  $('impStyle').value = s.style;
  sel.value = s.key;
  const btns = $('impScaleSeg').querySelectorAll('button');
  st.scales.forEach((id, i) => (btns[i].textContent = tr`${i ? tr('Complète') : tr('Facile')} : ${SCALES[id].name.toLowerCase()}`));
  setActive($('impScaleSeg'), btns[drillPrefs.impScale ?? 0]);
  $('impBpm').value = s.bpm;
  $('impBpmLabel').textContent = s.bpm;
  $('impHint').textContent = tr`${st.desc} ${SCALES[s.scale].iv.length} notes par octave.`;
}
$('impStyle').addEventListener('change', () => {
  // Nouveau style : sa tonalité et son tempo conseillés
  drillPrefs.impStyle = $('impStyle').value;
  drillPrefs.impKey = null;
  drillPrefs.impBpm = null;
  saveDrillPrefs();
  renderImprovSetup();
});
$('impKey').addEventListener('change', () => {
  drillPrefs.impKey = +$('impKey').value;
  saveDrillPrefs();
});
$('impScaleSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  drillPrefs.impScale = +b.dataset.scale;
  saveDrillPrefs();
  renderImprovSetup();
});
$('impBpm').addEventListener('input', () => {
  drillPrefs.impBpm = +$('impBpm').value;
  $('impBpmLabel').textContent = $('impBpm').value;
  saveDrillPrefs();
});

function startImprov() {
  const s = improvSettings();
  startFreePlay(true);
  Object.assign(improv, s, {
    on: true,
    marks: scaleMarks(s.key, s.scale),
    stats: { notes: 0, inScale: 0, strong: 0, chordOnStrong: 0, t0: performance.now() },
    tipBar: -1,
    tip: Math.floor(Math.random() * IMPROV_TIPS.length),
    shownBar: null,
    beat: -1,
  });
  document.body.classList.add('improv');
  const st = STYLES[s.style];
  $('songTitle').textContent = `Improvisation · ${st.name}`;
  const mode = s.style === 'blues' || st.name.includes(tr('mineure')) ? '' : st.minor ? tr(' mineur') : tr(' majeur');
  $('ibInfo').textContent = tr`${st.name} en ${KEY_NAMES[s.key]}${mode} · ${SCALES[s.scale].name}`;
  $('ibChord').textContent = '';
  $('ibNext').textContent = tr('Décompte…');
  $('ibBar').textContent = '';
  $('ibTempo').textContent = s.bpm;
  $('ibTip').textContent = IMPROV_TIPS[improv.tip];
  document.querySelector('.ib-blue').hidden = !SCALES[s.scale].blue;
  for (const b of $('improvBar').querySelectorAll('[data-mute]')) b.classList.toggle('on', !backing.mute[b.dataset.mute]);
  $('improvBar').hidden = false;
  backing.start({ style: s.style, key: s.key, bpm: s.bpm });
  requestWakeLock();
}

function stopImprov() {
  if (!improv.on) return;
  improv.on = false;
  backing.stop();
  releaseWakeLock();
  document.body.classList.remove('improv');
  $('improvBar').hidden = true;
  $('songTitle').textContent = freePlay.on ? tr('Jeu libre') : player.song?.name || tr('Aucun morceau');
  const s = improv.stats;
  const minutes = (performance.now() - s.t0) / 60000;
  if (s.notes >= 10) {
    const pct = Math.round((s.inScale / s.notes) * 100);
    const chordPct = s.strong ? Math.round((s.chordOnStrong / s.strong) * 100) : 0;
    progress.record({ kind: 'improv', title: tr`${STYLES[improv.style].name} en ${KEY_NAMES[improv.key]}`, pct, level: drillPrefs.impScale ?? 0, mode: improv.style });
    toast(tr`${s.notes} notes en ${Math.max(1, Math.round(minutes))} min · ${pct} % dans la gamme · ${chordPct} % de notes de l’accord sur les temps forts.`);
  }
}

$('btnImpStart').onclick = startImprov;
$('btnIbStop').onclick = () => {
  stopImprov();
  showLibrary(true);
  setLibTab('drills');
};
const changeImprovTempo = (d) => {
  const bpm = Math.max(50, Math.min(180, backing.bpm + d));
  backing.setTempo(bpm);
  drillPrefs.impBpm = bpm;
  saveDrillPrefs();
  $('ibTempo').textContent = bpm;
};
$('btnIbSlower').onclick = () => changeImprovTempo(-4);
$('btnIbFaster').onclick = () => changeImprovTempo(4);
$('improvBar').addEventListener('click', (e) => {
  const b = e.target.closest('[data-mute]');
  if (!b) return;
  backing.mute[b.dataset.mute] = !backing.mute[b.dataset.mute];
  b.classList.toggle('on', !backing.mute[b.dataset.mute]);
});

// Note jouée pendant l'improvisation : couleur et statistiques
function improvNoteHand(midi) {
  const pos = backing.position();
  const inScale = improv.marks.has(midi);
  const chordTone = !!pos?.pcs?.has(midi % 12);
  const s = improv.stats;
  if (pos && !pos.countIn) {
    s.notes++;
    if (inScale) s.inScale++;
    // Temps forts (1 et 3), à une double croche près
    const b = pos.beat % 2;
    if (b < 0.25 || b > 1.85) {
      s.strong++;
      if (chordTone) s.chordOnStrong++;
    }
  }
  return chordTone ? 'C' : inScale ? 'P' : 'O';
}

// À chaque image : accord, temps, conseils
function updateImprov() {
  if (!improv.on) return;
  const pos = backing.position();
  if (!pos) return;
  const beat = Math.floor(pos.beat);
  if (pos.bar !== improv.shownBar) {
    improv.shownBar = pos.bar;
    if (pos.countIn) {
      $('ibChord').textContent = '';
      $('ibNext').textContent = tr`Prêt ? On commence sur ${backing.nextChord(-1)}`;
    } else {
      $('ibChord').textContent = pos.symbol;
      const next = backing.nextChord(pos.bar);
      $('ibNext').textContent = next !== pos.symbol ? tr`puis ${next}` : '';
      $('ibBar').textContent = tr`Mesure ${(pos.bar % pos.grid) + 1}/${pos.grid}`;
      if (pos.bar > 0 && pos.bar % 4 === 0) {
        improv.tip = (improv.tip + 1) % IMPROV_TIPS.length;
        $('ibTip').textContent = IMPROV_TIPS[improv.tip];
      }
    }
  }
  if (beat !== improv.beat) {
    improv.beat = beat;
    [...$('ibBeats').children].forEach((d, i) => d.classList.toggle('on', i === beat));
  }
}

// Étendue du clavier : les 88 touches, ou seulement celles utilisées par le morceau
function applyKeyboardRange() {
  const song = player.song;
  if ($('fullKeyboard').checked) renderer.setRange(21, 108);
  else if (freePlay.on) renderer.setRange(36, 96);
  else if (song) renderer.setRange(song.minMidi - 2, song.maxMidi + 2);
  else renderer.setRange(36, 96);
  syncLayout();
}
$('fullKeyboard').addEventListener('change', applyKeyboardRange);

// --- Sons : piano intégré, vos notes sans le piano, son du Clavinova ---
$('userInstrument').innerHTML = Object.entries(INSTRUMENTS).map(([k, x]) => `<option value="${k}">${x.label}</option>`).join('');
$('pianoSound').addEventListener('change', (e) => {
  synth.pianoSound = e.target.value;
  if (synth.pianoSound === 'grand' && synth.ctx) synth.loadSamples();
});
// Les enregistrements du grand piano se chargent au premier geste (le son ne peut pas démarrer avant)
window.addEventListener('pointerdown', () => synth.pianoSound === 'grand' && synth.loadSamples(), { once: true, capture: true });
window.addEventListener('keydown', () => synth.pianoSound === 'grand' && synth.loadSamples(), { once: true, capture: true });

const VOICES_KEY = 'notes-filantes-voices';
let pianoVoices = []; // sons du piano mémorisés : { id, name, msb, lsb, program }
try {
  pianoVoices = JSON.parse(localStorage.getItem(VOICES_KEY) || '[]');
} catch {
  /* liste illisible */
}
function saveVoices() {
  try {
    localStorage.setItem(VOICES_KEY, JSON.stringify(pianoVoices));
  } catch {
    /* stockage indisponible */
  }
}
let learningVoice = null; // minuterie pendant qu'on attend un son choisi sur le piano
let lastVoiceSent = null; // { id, output } : évite de renvoyer le même son

function renderVoiceSelects() {
  const opts = pianoVoices.map((v) => `<option value="${esc(v.id)}">${esc(v.name)}</option>`).join('');
  const g = $('pianoVoice');
  const gv = g.value;
  g.innerHTML = `<option value="none">${tr`Celui choisi sur le piano`}</option>${opts}`;
  g.value = pianoVoices.some((v) => v.id === gv) ? gv : 'none';
  $('btnDeleteVoice').disabled = g.value === 'none';
  const sv = $('songPianoVoice');
  sv.innerHTML = `<option value="default">${tr`Comme dans les réglages`}</option>${opts}`;
  sv.value = current?.pianoVoice && pianoVoices.some((v) => v.id === current.pianoVoice) ? current.pianoVoice : 'default';
}

// Envoie au piano le son du morceau en cours (ou le son général)
function applyPianoVoice(force = false) {
  const songVoice = current?.pianoVoice && current.pianoVoice !== 'default' ? current.pianoVoice : null;
  const v = pianoVoices.find((x) => x.id === (songVoice || $('pianoVoice').value));
  const out = midi_.pianoOutput;
  if (!v || !out) return;
  if (!force && lastVoiceSent?.id === v.id && lastVoiceSent.output === out) return;
  if (midi_.setPianoVoice(v)) lastVoiceSent = { id: v.id, output: out };
}

function stopLearningVoice() {
  clearTimeout(learningVoice);
  learningVoice = null;
  $('btnLearnVoice').textContent = tr('Mémoriser un son du piano…');
  $('learnVoiceHint').classList.remove('waiting');
}

async function pianoProgramChanged(v) {
  lastVoiceSent = null; // son changé sur le panneau du piano
  if (!learningVoice) return;
  stopLearningVoice();
  const known = pianoVoices.find((x) => x.msb === v.msb && x.lsb === v.lsb && x.program === v.program);
  if (known) {
    $('pianoVoice').value = known.id;
    $('pianoVoice').dispatchEvent(new Event('change'));
    toast(tr`Ce son est déjà mémorisé : « ${known.name} ».`);
    return;
  }
  const name = await ask({ title: tr('Nom de ce son'), message: tr('Par exemple « Grand piano CFX » ou « Orgue ».'), input: tr`Son ${pianoVoices.length + 1}`, okLabel: tr('Mémoriser') });
  if (!name) return;
  const voice = { id: `v${Date.now()}`, name, ...v };
  pianoVoices.push(voice);
  saveVoices();
  renderVoiceSelects();
  $('pianoVoice').value = voice.id;
  $('pianoVoice').dispatchEvent(new Event('change'));
  toast(tr`Son « ${name} » mémorisé.`);
}

$('btnLearnVoice').onclick = () => {
  if (learningVoice) return stopLearningVoice();
  if (!midi_.inputs.length) {
    toast(tr('Connectez d’abord le piano.'));
    return;
  }
  $('btnLearnVoice').textContent = tr('Annuler');
  $('learnVoiceHint').classList.add('waiting');
  toast(tr('Choisissez maintenant un son avec les boutons du piano…'));
  learningVoice = setTimeout(() => {
    stopLearningVoice();
    toast(tr('Le piano n’a envoyé aucun son. Vérifiez que l’envoi des changements de programme (MIDI) est activé sur le piano.'));
  }, 60000);
};
$('btnDeleteVoice').onclick = async () => {
  const v = pianoVoices.find((x) => x.id === $('pianoVoice').value);
  if (!v) return;
  const ok = await ask({ title: tr('Oublier ce son ?'), message: tr`« ${v.name} » sera retiré de la liste (le piano n’est pas modifié).`, okLabel: tr('Oublier'), danger: true });
  if (!ok) return;
  pianoVoices = pianoVoices.filter((x) => x !== v);
  saveVoices();
  renderVoiceSelects();
  savePrefs();
};
$('pianoVoice').addEventListener('change', () => {
  $('btnDeleteVoice').disabled = $('pianoVoice').value === 'none';
  applyPianoVoice();
});
$('songPianoVoice').addEventListener('change', (e) => {
  if (!current) return;
  current.pianoVoice = e.target.value === 'default' ? undefined : e.target.value;
  library.put(current).catch(() => {});
  applyPianoVoice();
});
renderVoiceSelects();

// Réglages généraux mémorisés sur l'appareil d'une session à l'autre
// --- Pédales de gauche et du milieu : commandes ---
const PEDAL_ACTIONS = {
  none: tr('Rien'),
  play: tr('Lecture / pause'),
  restart: tr('Recommencer'),
  loop: tr('Début de la boucle'),
  next: tr('Page suivante'),
  prev: tr('Page précédente'),
  view: tr('Changer d’affichage'),
};
const PEDAL_DEFAULTS = { pedalLeft: 'play', pedalLeftLong: 'restart', pedalMiddle: 'next', pedalMiddleLong: 'prev' };
const PEDAL_NAMES = { left: tr('Pédale gauche'), middle: tr('Pédale du milieu') };
const LONG_PRESS = 700;
for (const sel of document.querySelectorAll('.pedal-action')) {
  sel.innerHTML = Object.entries(PEDAL_ACTIONS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('');
  sel.value = PEDAL_DEFAULTS[sel.id];
}
const pedalState = { left: null, middle: null }; // { at, timer, busy, long }

function pedalCommand(which, down) {
  const st = pedalState[which];
  const id = which === 'left' ? 'pedalLeft' : 'pedalMiddle';
  if (down) {
    if (st) return;
    const now = performance.now();
    // Notes jouées à l'instant : la pédale sert à la musique, pas de commande
    const busy = pressed.size > 0 || now - lastInputAt < 400;
    const s2 = { at: now, busy, long: false, timer: 0 };
    s2.timer = setTimeout(() => {
      if (s2.busy || pressed.size) return;
      s2.long = true;
      runPedalAction($(`${id}Long`).value, which);
    }, LONG_PRESS);
    pedalState[which] = s2;
    return;
  }
  if (!st) return;
  clearTimeout(st.timer);
  pedalState[which] = null;
  if (st.busy || st.long || pressed.size || lastInputAt > st.at) return;
  runPedalAction($(id).value, which);
}

// Saute de `n` pages (affichage en pages) ou de 4 × n mesures (autres affichages)
function jumpPages(n) {
  if (!player.song) return;
  ensureScore();
  let t = null;
  if (view === 'pages') t = pageView.pageJump(player.time, n);
  else if (scoreFor && pageView.score) {
    const bars = pageView.score.bars;
    const b = beatAt(pageView.score.meta, player.time);
    let i = 0;
    while (i + 1 < bars.length && bars[i + 1].beat <= b + 1e-6) i++;
    const j = Math.max(0, Math.min(bars.length - 1, i + 4 * n));
    t = secAt(pageView.score.meta, bars[j].beat);
  }
  if (t === null) return;
  player.seek(Math.max(player.startTime, t - 0.05));
  updateStats();
}

function runPedalAction(action, which) {
  if (action === 'none' || document.querySelector('dialog[open]')) return;
  if (!player.song || !$('library').hidden || reading.trainer || drill.trainer || editing) return;
  const label = PEDAL_ACTIONS[action];
  if (action === 'play') togglePlay();
  else if (action === 'restart') {
    player.restart();
    updateStats();
  } else if (action === 'loop') {
    if (player.loopActive) player.jumpToLoopStart();
    else player.restart();
    updateStats();
  } else if (action === 'next') jumpPages(1);
  else if (action === 'prev') jumpPages(-1);
  else if (action === 'view') {
    const order = ['notes', 'both', 'score', 'pages'];
    setView(order[(order.indexOf(view) + 1) % order.length]);
  }
  pedalFeedback(tr`${PEDAL_NAMES[which]} : ${action === 'play' ? (player.playing ? tr('lecture') : 'pause') : label.toLowerCase()}`);
}

function pedalFeedback(text) {
  const el = $('pedalHint');
  el.textContent = text;
  el.hidden = false;
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
  clearTimeout(pedalFeedback.t);
  pedalFeedback.t = setTimeout(() => (el.hidden = true), 1400);
}

const PREFS = ['pedalLeft', 'pedalLeftLong', 'pedalMiddle', 'pedalMiddleLong', 'pageZoom', 'handSplit', 'pianoSound', 'userInstrument', 'pianoVoice', 'fullKeyboard', 'showNames', 'scoreNames', 'noteNaming', 'showFingers', 'showHands', 'handSkin', 'colorR', 'colorL', 'backdrop', 'lightLevel', 'lightDim', 'fxToggle', 'fxLevel', 'volume', 'lookahead', 'scoreSpace', 'metroVolume', 'metroCountIn', 'rampStart', 'rampStep', 'rampTarget'];
function loadPrefs() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem('notes-filantes-prefs') || '{}');
  } catch {
    /* réglages illisibles : valeurs par défaut */
  }
  if (['notes', 'both', 'score', 'pages'].includes(saved.view)) {
    setView(saved.view, false);
    userView = saved.view;
  }
  for (const id of PREFS) {
    if (!(id in saved)) continue;
    const el = $(id);
    if (el.type === 'checkbox') el.checked = !!saved[id];
    else el.value = saved[id];
    el.dispatchEvent(new Event(el.type === 'checkbox' || el.tagName === 'SELECT' ? 'change' : 'input'));
  }
  if (saved.metronome) setMetronome(true, false);
}
function savePrefs() {
  const prefs = {};
  for (const id of PREFS) {
    const el = $(id);
    prefs[id] = el.type === 'checkbox' ? el.checked : Number.isNaN(+el.value) ? el.value : +el.value;
  }
  prefs.view = userView;
  prefs.metronome = metro.on;
  try {
    localStorage.setItem('notes-filantes-prefs', JSON.stringify(prefs));
  } catch {
    /* stockage indisponible */
  }
}
for (const id of PREFS) $(id).addEventListener($(id).type === 'checkbox' || $(id).tagName === 'SELECT' ? 'change' : 'input', savePrefs);
loadPrefs();

// Barre du haut réduite : seuls la lecture et la progression restent visibles,
// pour voir arriver les notes plus tôt (téléphone en paysage). Réduite par défaut sur les écrans bas.
const COMPACT_KEY = 'notes-filantes-compact';
const narrow = matchMedia('(max-width: 860px)');
// Écran étroit ou barre réduite : les outils du morceau sont rangés dans un menu
function syncToolsMenu() {
  document.body.classList.toggle('tools-menu', narrow.matches || document.body.classList.contains('chrome-compact'));
  openTools(false);
}
narrow.addEventListener('change', syncToolsMenu);
function openTools(on) {
  document.body.classList.toggle('tools-open', on);
  $('btnTools').setAttribute('aria-expanded', String(on));
}
$('btnTools').onclick = () => openTools(!document.body.classList.contains('tools-open'));
$('loopControls').addEventListener('click', (e) => {
  if (['btnSections', 'btnSimple', 'btnFingerPill', 'btnReviewPill'].includes(e.target.closest('button')?.id)) openTools(false);
});
// Toucher à côté ferme le menu, sans rien faire d'autre
window.addEventListener('pointerdown', (e) => {
  if (!document.body.classList.contains('tools-open') || e.target.closest?.('#loopControls, #btnTools')) return;
  openTools(false);
  if ($('stage').contains(e.target)) e.stopPropagation();
}, true);
window.addEventListener('keydown', (e) => e.key === 'Escape' && openTools(false));

// Pendant la lecture, la barre se réduit d'elle-même si elle prend beaucoup de place.
// Elle revient à la fin du morceau, ou quand on la rouvre (elle reste alors ouverte pour ce morceau).
const fold = { auto: false, off: false };
function foldChrome() {
  if (fold.off || document.body.classList.contains('chrome-compact')) return;
  if ($('chrome').getBoundingClientRect().height < window.innerHeight * 0.25) return;
  fold.auto = true;
  setCompactChrome(true, false);
}
function unfoldChrome() {
  if (fold.auto) setCompactChrome(false, false);
  fold.auto = fold.off = false;
}
function setCompactChrome(on, save = true) {
  document.body.classList.toggle('chrome-compact', on);
  syncToolsMenu();
  const btn = $('btnChromeToggle');
  const label = on ? tr('Afficher toute la barre du haut') : tr('Réduire la barre du haut');
  btn.title = label;
  btn.setAttribute('aria-label', label);
  btn.setAttribute('aria-pressed', String(on));
  if (save) {
    try {
      localStorage.setItem(COMPACT_KEY, on ? '1' : '0');
    } catch {
      /* stockage indisponible */
    }
  }
}
{
  let saved = null;
  try {
    saved = localStorage.getItem(COMPACT_KEY);
  } catch {
    /* stockage indisponible */
  }
  setCompactChrome(saved === null ? matchMedia('(max-height: 520px)').matches : saved === '1', false);
}
$('btnChromeToggle').addEventListener('click', () => {
  const on = !document.body.classList.contains('chrome-compact');
  const auto = fold.auto;
  fold.auto = false;
  fold.off = !on;
  setCompactChrome(on, !auto);
});
applyKeyboardRange();

for (const el of document.querySelectorAll('input[type=range]')) paintRange(el);

keyboard.labels().then((l) => {
  $('kbHelp').textContent = l.notes;
  $('kbHelpFull').innerHTML = `${tr`Touches`} <b>${l.notes}</b> ${tr`pour jouer une octave (Do → Do),`}
    <b>${l.down}</b> / <b>${l.up}</b> ${tr`pour changer d'octave,`} <b>${tr`Espace`}</b> ${tr`pour lecture / pause.`}`;
});


// --- Divers ---
let toastTimer;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 4000);
}

function fmt(sec) {
  sec = Math.max(0, Math.floor(sec));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

// Garde l'écran allumé. Android ne compte que les touchers de l'écran comme activité, pas les notes
// du piano : l'écran reste allumé pendant la lecture, les traitements longs, et 5 minutes après
// la dernière note ou le dernier toucher.
const AWAKE_MS = 5 * 60000;
const awake = { lock: null, pending: false, busy: false, touchedAt: performance.now(), retryAt: 0, warned: false };
function requestWakeLock() {
  awake.busy = true;
  awake.retryAt = 0;
  updateWakeLock();
}
function releaseWakeLock() {
  awake.busy = false;
  updateWakeLock();
}
const wantsAwake = () =>
  !document.hidden &&
  (awake.busy || player.playing || improv.on || recorder.active || performance.now() - Math.max(awake.touchedAt, lastInputAt) < AWAKE_MS);
async function updateWakeLock() {
  if (native) {
    const on = wantsAwake();
    if (on !== awake.native) {
      awake.native = on;
      keepAwake(on).catch(() => {});
    }
    return;
  }
  if (!navigator.wakeLock || awake.pending) return;
  if (!wantsAwake()) {
    awake.lock?.release().catch(() => {});
    awake.lock = null;
    return;
  }
  // Le navigateur retire le verrou dès que la page est cachée : il faut alors le redemander
  if ((awake.lock && !awake.lock.released) || performance.now() < awake.retryAt) return;
  awake.pending = true;
  try {
    awake.lock = await navigator.wakeLock.request('screen');
  } catch {
    awake.lock = null;
    awake.retryAt = performance.now() + 10000;
    if (player.playing && !document.hidden && !awake.warned) {
      awake.warned = true;
      toast(tr('Le téléphone refuse de garder l’écran allumé : désactivez le mode Économie d’énergie.'));
    }
  } finally {
    awake.pending = false;
  }
}
window.addEventListener('pointerdown', () => (awake.touchedAt = performance.now()), true);
setInterval(updateWakeLock, 1000);
document.addEventListener('visibilitychange', () => {
  awake.retryAt = 0;
  updateWakeLock();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopImprov();
  if (document.hidden && player.playing) {
    player.pause();
    updatePlayButton();
  }
});

new ResizeObserver(() => {
  renderer.resize();
  syncLayout();
}).observe($('stage'));

// Hauteur des barres translucides : la zone de notes commence en dessous
new ResizeObserver(() => {
  const h = $('chrome').getBoundingClientRect().height;
  document.documentElement.style.setProperty('--chrome-h', `${h}px`);
  syncLayout();
}).observe($('chrome'));

// --- Boucle d'animation ---
let last = performance.now();
let lastStatsUpdate = 0;
let lastStats = null;
let lastMissed = 0;
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  player.update(dt);
  trackTake();
  updateChordStrip();
  updateImprov();
  tickEditorPlay(dt);
  tickMetronome(now);
  effects.update(dt);

  // Combo : remis à zéro au redémarrage et quand une note est ratée
  if (player.stats !== lastStats) {
    lastStats = player.stats;
    lastMissed = 0;
    resetCombo();
  } else if (player.stats && player.stats.missed > lastMissed) {
    lastMissed = player.stats.missed;
    combo = 0;
    updateCombo(false);
  }

  // En mode écoute, toutes les notes sont affichées pleinement
  const isPracticed = (n) => player.isPracticed(n) || (player.mode === 'listen' && n.hand !== 'A');
  const expected = reading.trainer ? reading.hintKeys : drill.trainer ? drill.hintKeys : player.expected();
  const showHands = handsVisible();
  if (renderer.palm !== showHands) {
    renderer.palm = showHands;
    renderer.layout();
    syncLayout();
  }
  renderer.draw({
    hands: showHands ? handPlan() : null,
    handStrong: (h) => player.mode === 'listen' || player.hands[h],
    time: player.time,
    notes: reading.trainer || drill.trainer || freePlay.on || view === 'score' || view === 'pages' ? null : player.song?.notes,
    ghosts: review ? player.song?.ghosts : null,
    rising: freePlay.on ? freePlay.rising : null,
    marks: improv.on ? improv.marks : null,
    chordPcs: improv.on ? backing.position()?.pcs : null,
    now: now / 1000,
    isPracticed,
    pressed,
    auto,
    expected,
    waiting: player.waiting,
    loop: player.loopActive ? player.loop : null,
    fingerEdit: fingerEdit.on,
    selectedNote: fingerEdit.note,
  }, fxOn() ? effects : null);

  if (!$('pageWrap').hidden && scoreFor) {
    pageView.draw({
      time: player.time,
      expectedNotes: player.expectedNotes(),
      isPracticed,
      waiting: player.waiting,
      loop: player.loopActive && !fix.on && !heat.on ? player.loop : null,
      still: fix.on || heat.on,
      selected: fix.on ? fix.sel : null,
      heat: heat.on ? heat.notes : null,
      barHeat: heat.on ? heat.bars : null,
    });
  }
  if (!$('scoreWrap').hidden && scoreFor) {
    scoreView.draw({
      time: player.time,
      expectedNotes: player.expectedNotes(),
      isPracticed,
      waiting: player.waiting,
      loop: player.loopActive ? player.loop : null,
    });
  }
  if (reading.trainer) drawReading(now);
  // Jeu libre : on oublie les notes sorties de l'écran
  if (freePlay.on && freePlay.rising.length > 200) freePlay.rising = freePlay.rising.filter((n) => n.t1 === null || now / 1000 - n.t1 < 12);

  $('waitBanner').hidden = !(player.playing && player.waiting && player.waitedFor > 1.2);
  if (player.song) {
    const span = player.endTime - player.startTime;
    if (!seeking) $('seek').value = Math.round(((player.time - player.startTime) / span) * 1000);
    paintRange($('seek'));
    $('timeLabel').textContent = fmt(player.time);
  }
  trackPractice(now, dt);
  if (now - lastStatsUpdate > 250) {
    lastStatsUpdate = now;
    if (recorder.active) $('recTime').textContent = fmt(recorder.elapsed);
    if (player.playing) updateStats();
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

midi_.connect();

// --- Appli mobile : textes propres au téléphone et bouton Retour ---
document.documentElement.classList.toggle('native', native);
if (native) {
  onBack(() => {
    const dialog = [...document.querySelectorAll('dialog[open]')].pop();
    if (dialog) {
      if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
      return true;
    }
    if (document.body.classList.contains('tools-open')) {
      openTools(false);
      return true;
    }
    // Du plus superficiel au plus profond : le premier bouton de fermeture visible
    for (const id of ['btnFixDone', 'btnCloseEnd', 'btnEdBack', 'btnReviewClose', 'btnCloseReading', 'btnCloseDrill']) {
      if ($(id).checkVisibility()) {
        $(id).click();
        return true;
      }
    }
    if (!$('library').hidden) return false;
    showLibrary(true);
    return true;
  });
}

// --- Crédits ---
for (const p of CATALOG.filter((c) => c.file)) {
  const li = document.createElement('li');
  li.append(tr`${p.composer}, ${p.title} : saisie de ${p.by}, `);
  const a = document.createElement('a');
  Object.assign(a, { href: p.url, target: '_blank', rel: 'noopener', textContent: 'Mutopia Project' });
  const version = /^CC BY-SA ([\d.]+)/.exec(p.license)?.[1];
  li.append(a, ', ');
  if (version) {
    const l = document.createElement('a');
    Object.assign(l, { href: `https://creativecommons.org/licenses/by-sa/${version}/`, target: '_blank', rel: 'noopener', textContent: p.license });
    li.append(l);
  } else li.append(p.license);
  $('songCredits').append(li);
}

library
  .open()
  .then(() => showLibrary(true))
  .then(receiveShared)
  .catch(() => {
    toast(tr('Bibliothèque indisponible sur ce navigateur : les morceaux ne seront pas enregistrés.'));
  });

// Accès de débogage, uniquement en local
if (native ? nativeDebug : ['localhost', '127.0.0.1'].includes(location.hostname)) window.__debug = { player, midi_, pianoProgramChanged, userNoteOn, userNoteOff, library, importFiles, scoreView, reading, setView, progress, startSight, metro, ramp, setTempo, importBackup, makeBackup, synth, drill, startDrill, courseState, startLesson, ALL_LESSONS, lessonResult, songDynState: () => ({ songDyn, dynStats }), editor, openEditor, saveEditor, closeEditor, startReview, exitReview, lastTake: () => lastTake, startFreePlay, freePlay, startAccompaniment, drillPrefs, backing, improv, startImprov, stopImprov, shareEntry, sendFile };

if (!native && 'serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
