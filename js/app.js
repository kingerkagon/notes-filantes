import { parseMidi } from './midi-file.js';
import { Library, DEMO_ID } from './library.js';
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

// --- Choix des pistes ---
let pendingTracks = null; // { parts, resolve }

// Affiche les pistes et renvoie l'attribution choisie (ou null si annulé).
function chooseTracks(parts, assign, okLabel = 'Commencer') {
  $('tracksOk').textContent = okLabel;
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
  $('tracksDialog').returnValue = '';
  $('tracksDialog').showModal();
  return new Promise((resolve) => (pendingTracks = { resolve }));
}

$('tracksDialog').addEventListener('close', () => {
  const ok = $('tracksDialog').returnValue === 'ok';
  const assign = [...$('tracksList').querySelectorAll('select')].map((s) => s.value);
  pendingTracks?.resolve(ok ? assign : null);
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

function partsOf(entry) {
  return entry.id === DEMO_ID ? demoParts() : parseMidi(entry.data).parts;
}

async function openEntry(entry) {
  try {
    const parts = partsOf(entry);
    if (!entry.assign || entry.assign.length !== parts.length) entry.assign = guessAssignment(parts);
    const song = buildSong(entry.title, parts, entry.assign);
    current = entry;
    loadSong(song);
    applySettings(entry.settings);
    entry.lastPlayed = Date.now();
    entry.duration = song.duration;
    entry.noteCount = song.notes.length;
    await library.put(entry);
    showLibrary(false);
  } catch (e) {
    toast(e.message || 'Impossible d’ouvrir ce morceau.');
  }
}

async function importFiles(files) {
  files = [...files];
  if (!files.length) return;
  library.persist();
  const existing = new Set((await library.all()).map((e) => e.id));

  // Un seul fichier : on montre les pistes puis on l'ouvre directement
  if (files.length === 1) {
    try {
      const entry = await library.entryFromFile(files[0]);
      if (existing.has(entry.id)) {
        toast('Ce morceau est déjà dans la bibliothèque.');
        return openEntry(await library.get(entry.id));
      }
      const parts = parseMidi(entry.data).parts;
      const assign = await chooseTracks(parts, guessAssignment(parts));
      if (!assign) return;
      entry.assign = assign;
      await library.put(entry);
      await openEntry(entry);
    } catch (e) {
      toast(e.message || 'Impossible de lire ce fichier.');
    }
    return;
  }

  // Plusieurs fichiers : ajout direct avec attribution automatique des pistes
  let added = 0;
  let dup = 0;
  const failed = [];
  for (const file of files) {
    try {
      const entry = await library.entryFromFile(file);
      if (existing.has(entry.id)) {
        dup++;
        continue;
      }
      const parts = parseMidi(entry.data).parts;
      entry.assign = guessAssignment(parts);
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
  const msg = [`${added} morceau${added > 1 ? 'x' : ''} ajouté${added > 1 ? 's' : ''}`];
  if (dup) msg.push(`${dup} déjà présent${dup > 1 ? 's' : ''}`);
  if (failed.length) msg.push(`${failed.length} illisible${failed.length > 1 ? 's' : ''}`);
  toast(msg.join(' · '));
  renderLibrary();
}

const relTime = new Intl.RelativeTimeFormat('fr', { numeric: 'auto' });
function ago(ts) {
  const diff = (ts - Date.now()) / 1000;
  const units = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];
  for (const [unit, s] of units) if (Math.abs(diff) >= s) return relTime.format(Math.round(diff / s), unit);
  return 'à l’instant';
}

function bestText(best = {}) {
  const parts = [];
  if (best.wait != null) parts.push(`Apprendre ${best.wait} %`);
  if (best.rhythm != null) parts.push(`En rythme ${best.rhythm} %`);
  return parts.length ? `Record : ${parts.join(' · ')}` : '';
}

async function renderLibrary() {
  const entries = await library.all();
  const q = $('libSearch').value.trim().toLowerCase();
  const sort = $('libSort').value;
  const list = entries.filter((e) => !q || e.title.toLowerCase().includes(q));
  list.sort((a, b) => {
    if (sort === 'title') return a.title.localeCompare(b.title, 'fr');
    if (sort === 'added') return b.addedAt - a.addedAt;
    return (b.lastPlayed || b.addedAt) - (a.lastPlayed || a.addedAt);
  });

  const box = $('libList');
  box.innerHTML = '';
  if (!list.length) {
    box.innerHTML = `<div class="lib-empty">${q ? 'Aucun morceau ne correspond à la recherche.' : ''}</div>`;
  }
  for (const e of list) {
    const item = document.createElement('div');
    item.className = 'lib-item' + (current?.id === e.id ? ' current' : '');
    const meta = [fmt(e.duration || 0), `${e.noteCount || '?'} notes`, e.lastPlayed ? `joué ${ago(e.lastPlayed)}` : 'jamais joué'];
    item.innerHTML = `
      <button class="lib-open" title="Jouer ce morceau">
        <span class="lib-play"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg></span>
        <span class="lib-text">
          <div class="lib-title"></div>
          <div class="lib-meta">${meta.join(' · ')}</div>
          <div class="lib-meta record">${bestText(e.best)}</div>
        </span>
      </button>
      <div class="lib-actions">
        <button data-act="rename" title="Renommer" aria-label="Renommer">✎</button>
        <button data-act="tracks" title="Choisir les pistes des mains" aria-label="Pistes">♫</button>
        ${e.builtin ? '' : '<button data-act="delete" class="danger" title="Supprimer" aria-label="Supprimer">🗑</button>'}
      </div>`;
    item.querySelector('.lib-title').textContent = e.title;
    item.querySelector('.lib-open').onclick = () => openEntry(e);
    item.querySelector('[data-act=rename]').onclick = () => renameEntry(e);
    item.querySelector('[data-act=tracks]').onclick = () => editTracks(e);
    item.querySelector('[data-act=delete]')?.addEventListener('click', () => deleteEntry(e));
    box.append(item);
  }

  const own = entries.filter((e) => !e.builtin);
  const size = own.reduce((s, e) => s + (e.size || 0), 0);
  $('libFoot').textContent = own.length
    ? `${own.length} morceau${own.length > 1 ? 'x' : ''} importé${own.length > 1 ? 's' : ''} · ${Math.max(1, Math.round(size / 1024))} Ko sur cet appareil`
    : 'Importez vos fichiers .mid : ils resteront enregistrés sur cet appareil.';
}

async function renameEntry(e) {
  const title = await ask({ title: 'Renommer le morceau', input: e.title, okLabel: 'Renommer' });
  if (!title) return;
  e.title = title;
  await library.put(e);
  if (current?.id === e.id) {
    current.title = title;
    $('songTitle').textContent = title;
  }
  renderLibrary();
}

async function editTracks(e) {
  try {
    const parts = partsOf(e);
    const assign = await chooseTracks(parts, e.assign || guessAssignment(parts), 'Enregistrer');
    if (!assign) return;
    buildSong(e.title, parts, assign); // vérifie qu'il reste des notes
    e.assign = assign;
    await library.put(e);
    if (current?.id === e.id) await openEntry(e);
    else renderLibrary();
  } catch (err) {
    toast(err.message);
  }
}

async function deleteEntry(e) {
  const ok = await ask({
    title: 'Supprimer ce morceau ?',
    message: `« ${e.title} » sera retiré de la bibliothèque de cet appareil, avec ses records et réglages.`,
    okLabel: 'Supprimer',
    danger: true,
  });
  if (!ok) return;
  await library.delete(e.id);
  if (current?.id === e.id) current = null;
  toast('Morceau supprimé.');
  renderLibrary();
}

function showLibrary(show = true) {
  $('library').hidden = !show;
  if (show) {
    if (player.playing) togglePlay();
    $('btnCloseLibrary').hidden = !player.song;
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
    };
    library.put(current).catch(() => {});
  }, 400);
}

function loadSong(song) {
  player.load(song);
  renderer.setRange(song.minMidi - 2, song.maxMidi + 2);
  $('songTitle').textContent = song.name;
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

$('fileInput').addEventListener('change', (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  importFiles(files);
});
$('btnImport').onclick = () => $('fileInput').click();
$('btnLibrary').onclick = () => showLibrary($('library').hidden);
$('btnCloseLibrary').onclick = () => showLibrary(false);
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
  if (e.code !== 'Space' || e.repeat || document.querySelector('dialog[open]') || !$('library').hidden) return;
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
  updateStats();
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
  $('tempoLabel').textContent = `${pct} %`;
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
  saveSettings();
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

  // Record : seulement quand le morceau est travaillé aux 2 mains
  let record = '';
  const bothHands = player.hands.R && player.hands.L;
  if (current && s.correct > 0 && bothHands) {
    current.best = current.best || {};
    const prev = current.best[player.mode];
    if (prev == null || pct > prev) {
      current.best[player.mode] = pct;
      library.put(current).catch(() => {});
      record = prev == null
        ? '<br><span class="record">Premier record enregistré !</span>'
        : `<br><span class="record">Nouveau record ! (avant : ${prev} %)</span>`;
    } else {
      record = `<br><span class="muted">Record : ${prev} %</span>`;
    }
  }
  $('endStats').innerHTML = `Précision : <b>${pct} %</b><br>
    <span class="muted">${s.correct} justes · ${s.wrong} fausses${player.mode === 'rhythm' ? ` · ${s.missed} ratées` : ''}</span>${record}`;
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

library
  .open()
  .then(() => showLibrary(true))
  .catch(() => {
    toast('Bibliothèque indisponible sur ce navigateur : les morceaux ne seront pas enregistrés.');
  });

// Accès de débogage, uniquement en local
if (['localhost', '127.0.0.1'].includes(location.hostname)) window.__debug = { player, userNoteOn, userNoteOff, library, importFiles };

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
