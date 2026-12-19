import { parseMidi } from './midi-file.js';
import { buildSong, guessAssignment, demoParts, ASSIGN_LABELS } from './song.js';
import { Player } from './player.js';
import { Renderer, noteName } from './renderer.js';
import { Synth } from './synth.js';
import { MidiConnection, ComputerKeyboard } from './inputs.js';

const $ = (id) => document.getElementById(id);

const synth = new Synth();
const renderer = new Renderer($('canvas'));
const pressed = new Map(); // touches enfoncées par l'utilisateur : midi -> 'good' | 'wrong' | 'free'
const auto = new Map(); // touches jouées par l'appli : midi -> main
const autoCount = new Map();

// --- Sortie du son (synthé intégré ou piano via MIDI) ---
function soundOn(midi, velocity) {
  if (midi_.output) midi_.send([0x90, midi, velocity]);
  else synth.noteOn(midi, velocity);
}
function soundOff(midi) {
  if (midi_.output) midi_.send([0x80, midi, 0]);
  else synth.noteOff(midi);
}

const player = new Player({
  onNoteOn(n) {
    soundOn(n.midi, n.velocity);
    auto.set(n.midi, n.hand);
    autoCount.set(n.midi, (autoCount.get(n.midi) || 0) + 1);
  },
  onNoteOff(n) {
    const c = (autoCount.get(n.midi) || 1) - 1;
    if (c <= 0) {
      autoCount.delete(n.midi);
      auto.delete(n.midi);
      soundOff(n.midi);
    } else autoCount.set(n.midi, c);
  },
  onEnd(stats) {
    releaseWakeLock();
    updatePlayButton();
    showEnd(stats);
  },
  onLoop(pass) {
    updateStats();
    if (pass.clean && $('loopSpeedUp').checked && player.speed < 1) {
      const pct = Math.min(100, Math.round(player.speed * 100) + 5);
      setTempo(pct);
      toast(`Tour sans faute ! Tempo augmenté à ${pct} %`);
    } else if (pass.clean) {
      toast('Tour sans faute ! 👏');
    }
  },
});

// --- Notes jouées par l'utilisateur ---
function userNoteOn(midi, velocity, fromPiano) {
  if (!fromPiano) synth.noteOn(midi, velocity);
  pressed.set(midi, player.userNoteOn(midi));
  updateStats();
}
function userNoteOff(midi, fromPiano) {
  if (!fromPiano) synth.noteOff(midi);
  pressed.delete(midi);
}

const midi_ = new MidiConnection({
  onNoteOn: (m, v) => userNoteOn(m, v, true),
  onNoteOff: (m) => userNoteOff(m, true),
  onChange: updateMidiStatus,
});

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
  const m = pointerKey(e);
  if (m === null) return;
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, m);
  userNoteOn(m, 90, false);
});
canvas.addEventListener('pointermove', (e) => {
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
  const m = pointers.get(e.pointerId);
  if (m === undefined) return;
  pointers.delete(e.pointerId);
  userNoteOff(m, false);
};
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);

// --- Chargement des morceaux ---
let pending = null; // { name, parts }

function openTracksDialog(name, parts) {
  pending = { name, parts };
  const assign = guessAssignment(parts);
  const list = $('tracksList');
  list.innerHTML = '';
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
        <div class="meta">${p.instrument} · ${p.notes.length} notes · ${noteName(lo)} → ${noteName(hi)}</div>
      </div>
      <select data-index="${i}">
        ${Object.entries(ASSIGN_LABELS).map(([k, label]) => `<option value="${k}">${label}</option>`).join('')}
      </select>`;
    row.querySelector('.name').textContent = p.name;
    row.querySelector('select').value = assign[i];
    list.append(row);
  });
  $('tracksDialog').showModal();
}

$('tracksDialog').addEventListener('close', () => {
  if ($('tracksDialog').returnValue !== 'ok' || !pending) return;
  const assign = [...$('tracksList').querySelectorAll('select')].map((s) => s.value);
  try {
    loadSong(buildSong(pending.name, pending.parts, assign));
  } catch (e) {
    toast(e.message);
  }
});

function loadSong(song) {
  player.load(song);
  renderer.setRange(song.minMidi - 2, song.maxMidi + 2);
  $('songTitle').textContent = song.name;
  $('welcome').hidden = true;
  $('endCard').hidden = true;
  $('btnPlay').disabled = false;
  $('btnRestart').disabled = false;
  $('seek').disabled = false;
  $('btnLoopA').disabled = false;
  $('btnLoopB').disabled = false;
  updateLoopUI();
  $('durationLabel').textContent = fmt(song.duration);
  updatePlayButton();
  updateStats();
}

async function openFile(file) {
  try {
    const { parts } = parseMidi(await file.arrayBuffer());
    openTracksDialog(file.name.replace(/\.(mid|midi|kar)$/i, ''), parts);
  } catch (e) {
    toast(e.message || 'Impossible de lire ce fichier.');
  }
}

$('fileInput').addEventListener('change', (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (file) openFile(file);
});
const pickFile = () => $('fileInput').click();
const loadDemo = () => openTracksDialog('Ode à la joie — Beethoven', demoParts());
$('btnOpen').onclick = pickFile;
$('welcomeOpen').onclick = pickFile;
$('btnDemo').onclick = loadDemo;
$('welcomeDemo').onclick = loadDemo;

// Glisser-déposer un fichier sur la page (ordinateur)
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  const file = e.dataTransfer?.files?.[0];
  if (file) openFile(file);
});

// --- Commandes de lecture ---
function togglePlay() {
  if (!player.song) return;
  synth.ensure(); // le son doit être activé par un geste de l'utilisateur
  if (player.playing) {
    player.pause();
    releaseWakeLock();
  } else {
    $('endCard').hidden = true;
    player.play();
    requestWakeLock();
  }
  updatePlayButton();
}

function updatePlayButton() {
  $('btnPlay').classList.toggle('playing', player.playing);
  $('btnPlay').setAttribute('aria-label', player.playing ? 'Pause' : 'Lecture');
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
  if (e.code !== 'Space' || e.repeat || document.querySelector('dialog[open]')) return;
  e.preventDefault();
  document.activeElement?.blur();
  togglePlay();
});

function setActive(seg, btn) {
  for (const b of seg.querySelectorAll('button')) b.classList.toggle('active', b === btn);
}

$('modeSeg').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  setActive($('modeSeg'), btn);
  player.setMode(btn.dataset.mode);
  for (const b of $('handSeg').querySelectorAll('button')) b.disabled = btn.dataset.mode === 'listen';
  updateStats();
});

$('handSeg').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn || btn.disabled) return;
  setActive($('handSeg'), btn);
  const h = btn.dataset.hands;
  player.setHands({ R: h.includes('R'), L: h.includes('L') });
});

function setTempo(pct) {
  $('tempo').value = pct;
  player.speed = pct / 100;
  $('tempoLabel').textContent = `${pct} %`;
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
  $('btnLoopClear').hidden = !hasA && !hasB;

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
}

$('btnLoopA').onclick = () => {
  player.setLoopA();
  updateLoopUI();
  if (player.loop.b === null) toast('Début placé. Avancez jusqu’à la fin du passage puis touchez B.');
};
$('btnLoopB').onclick = () => {
  if (!player.setLoopB()) {
    toast('La fin de la boucle doit être après le début (A).');
    return;
  }
  player.jumpToLoopStart();
  updateLoopUI();
  updateStats();
  toast('Boucle activée : le passage va se répéter.');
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
  const missed = player.mode === 'rhythm' ? `<span>Ratées <b>${s.missed}</b></span>` : '';
  const pass = player.loopActive ? `<span class="loop">Tour <b>${player.loop.pass}</b></span>` : '';
  $('stats').innerHTML = `${pass}<span class="good">Justes <b>${s.correct}</b></span>
    <span class="bad">Fausses <b>${s.wrong}</b></span>${missed}`;
}

function showEnd(s) {
  updateStats();
  if (player.mode === 'listen') return;
  const total = s.correct + s.wrong + s.missed;
  const pct = total ? Math.round((s.correct / total) * 100) : 0;
  $('endStats').innerHTML = `Précision : <b>${pct} %</b><br>
    <span class="muted">${s.correct} justes · ${s.wrong} fausses${player.mode === 'rhythm' ? ` · ${s.missed} ratées` : ''}</span>`;
  $('endCard').hidden = false;
}

// --- État de la connexion MIDI et réglages ---
function updateMidiStatus() {
  const chip = $('midiStatus');
  const inputs = midi_.inputs;
  chip.classList.toggle('ok', inputs.length > 0);
  chip.classList.toggle('err', !!midi_.error);
  chip.querySelector('.label').textContent = inputs.length
    ? inputs.map((i) => i.name).join(', ')
    : midi_.error
      ? 'MIDI indisponible'
      : 'Aucun piano';

  const info = $('midiInfo');
  if (midi_.error) info.textContent = midi_.error;
  else if (inputs.length) {
    info.innerHTML = 'Connecté :<ul></ul>';
    for (const i of inputs) {
      const li = document.createElement('li');
      li.textContent = i.name;
      info.querySelector('ul').append(li);
    }
  } else info.textContent = 'Aucun piano détecté pour le moment.';

  const sel = $('outputSelect');
  const current = midi_.output?.id || '';
  sel.innerHTML = '<option value="">Son intégré de l’appareil</option>';
  for (const o of midi_.outputs) {
    const opt = document.createElement('option');
    opt.value = o.id;
    opt.textContent = `Le piano : ${o.name}`;
    sel.append(opt);
  }
  sel.value = midi_.outputs.some((o) => o.id === current) ? current : '';
  if (sel.value !== current) midi_.setOutput(sel.value);
}

$('midiStatus').onclick = () => $('settingsDialog').showModal();
$('btnSettings').onclick = () => $('settingsDialog').showModal();
$('btnReconnect').onclick = () => midi_.connect();
$('outputSelect').addEventListener('change', (e) => {
  player.stopAuto();
  synth.allOff();
  midi_.setOutput(e.target.value);
});
$('volume').addEventListener('input', (e) => synth.setVolume(+e.target.value));
$('showNames').addEventListener('change', (e) => (renderer.showNames = e.target.checked));
$('lookahead').addEventListener('input', (e) => (renderer.lookahead = +e.target.value));

keyboard.labels().then((l) => {
  $('kbHelp').textContent = l.notes;
  $('kbHelpFull').innerHTML = `Touches <b>${l.notes}</b> pour jouer une octave (Do → Do),
    <b>${l.down}</b> / <b>${l.up}</b> pour changer d'octave, <b>Espace</b> pour lecture / pause.`;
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

// Empêche la mise en veille de l'écran pendant la lecture
let wakeLock = null;
async function requestWakeLock() {
  try {
    wakeLock = await navigator.wakeLock?.request('screen');
  } catch {
    /* non disponible */
  }
}
function releaseWakeLock() {
  wakeLock?.release().catch(() => {});
  wakeLock = null;
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden && player.playing) {
    player.pause();
    updatePlayButton();
  }
});

new ResizeObserver(() => renderer.resize()).observe($('stage'));

// --- Boucle d'animation ---
let last = performance.now();
let lastStatsUpdate = 0;
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  player.update(dt);

  renderer.draw({
    time: player.time,
    notes: player.song?.notes,
    // En mode écoute, toutes les notes sont affichées pleinement
    isPracticed: (n) => player.isPracticed(n) || (player.mode === 'listen' && n.hand !== 'A'),
    pressed,
    auto,
    expected: player.expected(),
    waiting: player.waiting,
    loop: player.loopActive ? player.loop : null,
  });

  $('waitBanner').hidden = !(player.playing && player.waiting);
  if (player.song) {
    const span = player.endTime - player.startTime;
    if (!seeking) $('seek').value = Math.round(((player.time - player.startTime) / span) * 1000);
    $('timeLabel').textContent = fmt(player.time);
  }
  if (now - lastStatsUpdate > 250) {
    lastStatsUpdate = now;
    if (player.playing) updateStats();
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

midi_.connect();

// Accès de débogage, uniquement en local
if (['localhost', '127.0.0.1'].includes(location.hostname)) window.__debug = { player, userNoteOn, userNoteOff };

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
