// Sauvegarde de toutes les données de l'appli dans un fichier, et restauration par fusion
// (rien n'est effacé : on ajoute ce qui manque et on garde le meilleur de chaque côté).

import { cleanTitle } from './library.js';
import { tr } from './i18n.js';

export const BACKUP_APP = 'notes-filantes';
export const BACKUP_VERSION = 1;
export const LOCAL_KEYS = ['notes-filantes-prefs', 'notes-filantes-reading', 'notes-filantes-progress', 'notes-filantes-sight', 'notes-filantes-course', 'notes-filantes-drills', 'notes-filantes-voices', 'notes-filantes-deleted'];
// Morceaux supprimés (identifiant → date) : pour que la suppression gagne aussi les autres appareils
export const DELETED_KEY = 'notes-filantes-deleted';
const MAX_HISTORY = 600;

export function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return typeof btoa === 'function' ? btoa(s) : Buffer.from(s, 'binary').toString('base64');
}

export function fromBase64(text) {
  const s = typeof atob === 'function' ? atob(text) : Buffer.from(text, 'base64').toString('binary');
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return bytes.buffer;
}

const parse = (text) => {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
};

export function makeBackup(entries, storage, now = new Date()) {
  const local = {};
  for (const k of LOCAL_KEYS) {
    const v = storage.getItem(k);
    if (v != null) local[k] = v;
  }
  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    createdAt: now.toISOString(),
    library: entries
      .filter((e) => !e.builtin)
      .map((e) => ({ ...e, data: e.data ? toBase64(e.data) : null })),
    local,
  };
}

export function readBackup(text) {
  const b = parse(text);
  if (!b || b.app !== BACKUP_APP || typeof b.version !== 'number') throw new Error(tr('Ce fichier n’est pas une sauvegarde Notes Filantes.'));
  if (b.version > BACKUP_VERSION) throw new Error(tr('Cette sauvegarde vient d’une version plus récente de l’appli : mettez-la à jour.'));
  const library = (Array.isArray(b.library) ? b.library : [])
    .filter((e) => e && typeof e.id === 'string')
    .map((e) => ({ ...e, data: typeof e.data === 'string' ? fromBase64(e.data) : null }));
  return { createdAt: b.createdAt, library, local: b.local && typeof b.local === 'object' ? b.local : {} };
}

const maxMap = (a = {}, b = {}) => {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) if (typeof v === 'number' && !(out[k] >= v)) out[k] = v;
  return out;
};

// Nom du morceau : le renommage le plus récent. Les anciens renommages n'ont pas de date :
// un nom changé l'emporte alors sur le nom d'origine, tiré du fichier.
function mergeTitle(mine, theirs) {
  const a = mine.titledAt || 0;
  const b = theirs.titledAt || 0;
  const original = (e) => !!e.fileName && e.title === cleanTitle(e.fileName);
  const take = !!theirs.title && (a || b ? b > a : original(mine) && !original(theirs));
  if (!take) return {};
  return { title: theirs.title, ...(b ? { titledAt: b } : {}) };
}

// Rôle des pistes (mains, accompagnement) : le choix le plus récent, avec les instruments réglés en même temps.
// Seulement si les deux appareils ont la même version des notes : les pistes doivent correspondre.
function mergeAssign(mine, theirs) {
  const a = mine.assignAt || 0;
  const b = theirs.assignAt || 0;
  if (a === b || (mine.edited || 0) !== (theirs.edited || 0)) return {};
  const last = b > a ? theirs : mine;
  if (!last.assign || (mine.assign && theirs.assign && mine.assign.length !== theirs.assign.length)) return {};
  return { assign: last.assign, assignAt: last.assignAt, ...(last.tracks ? { tracks: last.tracks } : {}) };
}

// Morceau déjà présent des deux côtés : meilleurs scores combinés, réglages de la séance la plus récente
export function mergeEntry(mine, theirs) {
  const newer = (theirs.lastPlayed || 0) > (mine.lastPlayed || 0) ? theirs : mine;
  const best = { ...(mine.best || {}) };
  for (const [k, v] of Object.entries(theirs.best || {})) {
    if (typeof v === 'number') best[k] = Math.max(best[k] ?? 0, v);
    else if (!(k in best)) best[k] = v;
  }
  const out = {
    ...mine,
    ...mergeTitle(mine, theirs),
    settings: newer.settings ?? mine.settings,
    tracks: newer.tracks ?? mine.tracks ?? theirs.tracks,
    ...mergeAssign(mine, theirs),
    sheet: newer.sheet ?? mine.sheet,
    ...((theirs.sectionsAt || 0) > (mine.sectionsAt || 0) ? { sections: theirs.sections, sectionsAt: theirs.sectionsAt } : {}), // découpage le plus récent
    pianoVoice: newer.pianoVoice ?? mine.pianoVoice,
    // Doigtés : ceux des deux appareils, les plus récents l'emportent en cas de conflit
    fingers: mine.fingers || theirs.fingers ? { ...(newer === mine ? theirs.fingers : mine.fingers), ...(newer.fingers || {}) } : undefined,
    // Carte des erreurs : celle de l'appareil qui a joué en dernier ; partition corrigée : la plus récente
    errors: newer.errors ?? (newer === mine ? undefined : mine.errors),
    lastPlayed: newer.lastPlayed ?? mine.lastPlayed,
    best,
    data: mine.data || theirs.data,
  };
  // Notes corrigées sur l'autre appareil plus récemment : son fichier l'emporte, avec ses doigtés
  if ((theirs.edited || 0) > (mine.edited || 0) && theirs.data) {
    for (const k of ['data', 'size', 'format', 'edited', 'fingers', 'noteCount', 'duration', 'assign', 'assignAt', 'timing', 'pickup', 'errors', 'handDoubts']) {
      if (theirs[k] === undefined) delete out[k];
      else out[k] = theirs[k];
    }
  }
  return out;
}

export function mergeProgress(mineText, theirsText) {
  const a = parse(mineText) || {};
  const b = parse(theirsText) || {};
  const days = { ...(a.days || {}) };
  for (const [k, d] of Object.entries(b.days || {})) {
    const m = days[k];
    if (!m) days[k] = d;
    else {
      days[k] = { ...m, seconds: Math.max(m.seconds || 0, d.seconds || 0), notes: Math.max(m.notes || 0, d.notes || 0) };
      if (m.goalReached || d.goalReached) days[k].goalReached = true;
    }
  }
  const seen = new Set();
  const history = [...(a.history || []), ...(b.history || [])]
    .filter((h) => {
      const key = `${h.t}|${h.kind}|${h.id || h.title || h.level}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((x, y) => x.t - y.t)
    .slice(-MAX_HISTORY);
  return JSON.stringify({ ...b, ...a, days, history, goal: a.goal ?? b.goal ?? 15 });
}

export function mergeReading(mineText, theirsText) {
  const a = parse(mineText) || {};
  const b = parse(theirsText) || {};
  const stats = { ...(b.stats || {}), ...(a.stats || {}) };
  return JSON.stringify({ ...b, ...a, stats, best: maxMap(a.best, b.best) });
}

// Parcours : meilleur score de chaque leçon des deux côtés
export function mergeCourse(mineText, theirsText) {
  const a = parse(mineText) || {};
  const b = parse(theirsText) || {};
  return JSON.stringify({ ...b, ...a, best: maxMap(a.best, b.best) });
}

// Suppressions des deux côtés : la plus récente pour chaque morceau
export function mergeDeleted(mineText, theirsText) {
  const a = parse(mineText) || {};
  const b = parse(theirsText) || {};
  const out = { ...a };
  for (const [id, t] of Object.entries(b)) if (typeof t === 'number' && !(out[id] >= t)) out[id] = t;
  return JSON.stringify(out);
}

// Un morceau est supprimé s'il a été retiré après avoir été ajouté (un nouvel import le fait revenir)
export const isDeleted = (deleted, entry) => !!entry && !entry.builtin && deleted[entry.id] >= (entry.addedAt || 0);

// Fusionne le stockage local ; renvoie les clés modifiées
export function mergeLocal(storage, local) {
  const changed = [];
  for (const k of LOCAL_KEYS) {
    const theirs = local[k];
    if (typeof theirs !== 'string') continue;
    const mine = storage.getItem(k);
    let next;
    let base = mine; // forme normalisée des données actuelles, pour ne signaler que les vrais changements
    if (k === 'notes-filantes-progress') {
      next = mergeProgress(mine, theirs);
      base = mergeProgress(mine, null);
    } else if (k === 'notes-filantes-reading') {
      next = mergeReading(mine, theirs);
      base = mergeReading(mine, null);
    } else if (k === 'notes-filantes-course') {
      next = mergeCourse(mine, theirs);
      base = mergeCourse(mine, null);
    } else if (k === DELETED_KEY) {
      next = mergeDeleted(mine, theirs);
      base = mergeDeleted(mine, null);
    } else next = mine ?? theirs; // réglages : on garde ceux de cet appareil s'il en a
    if (next !== base) {
      storage.setItem(k, next);
      changed.push(k);
    }
  }
  return changed;
}
