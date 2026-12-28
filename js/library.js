// Bibliothèque de morceaux enregistrée sur l'appareil (IndexedDB).
// Chaque morceau garde le fichier MIDI d'origine, l'attribution des pistes,
// les derniers réglages (mode, mains, tempo, boucle) et les meilleurs scores.
import { tr } from './i18n.js';

const DB_NAME = 'notes-filantes';
const STORE = 'songs';
const DEMO_TITLES = ['Ode à la joie — Beethoven (démo)', 'Ode to Joy — Beethoven (demo)'];
export const DEMO_ID = 'demo';

function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function sha256(buffer) {
  if (!crypto.subtle) return `f${buffer.byteLength}-${Date.now()}`;
  const hash = await crypto.subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(hash)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function cleanTitle(fileName) {
  return fileName
    .replace(/\.(mid|midi|kar|musicxml|mxl|xml|mp3|wav|wave|m4a|aac|ogg|oga|opus|flac|webm|weba|3gp|amr)$/i, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || tr('Sans titre');
}

export class Library {
  async open() {
    if (this.db) return this.db;
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    this.db = await request(req);
    // Le morceau de démonstration fait partie de la bibliothèque
    const demo = await this.get(DEMO_ID);
    const demoTitle = tr('Ode à la joie — Beethoven (démo)');
    if (demo && demo.title !== demoTitle && DEMO_TITLES.includes(demo.title)) await this.put({ ...demo, title: demoTitle }); // langue changée
    if (!demo) {
      await this.put({
        id: DEMO_ID,
        builtin: true,
        title: demoTitle,
        data: null,
        addedAt: 0,
        lastPlayed: null,
        assign: null,
        settings: null,
        best: {},
        duration: 19.2,
        noteCount: 38,
      });
    }
    return this.db;
  }

  async tx(mode, fn) {
    const db = await this.open();
    const store = db.transaction(STORE, mode).objectStore(STORE);
    return request(fn(store));
  }

  all() {
    return this.tx('readonly', (s) => s.getAll());
  }

  get(id) {
    return this.tx('readonly', (s) => s.get(id));
  }

  put(entry) {
    return this.tx('readwrite', (s) => s.put(entry));
  }

  delete(id) {
    return this.tx('readwrite', (s) => s.delete(id));
  }

  // Prépare une entrée à partir d'un fichier (sans l'enregistrer).
  async entryFromFile(file) {
    const data = await file.arrayBuffer();
    return {
      id: await sha256(data),
      builtin: false,
      title: cleanTitle(file.name),
      fileName: file.name,
      data,
      size: data.byteLength,
      addedAt: Date.now(),
      lastPlayed: null,
      assign: null,
      settings: null,
      best: {},
      duration: 0,
      noteCount: 0,
    };
  }

  // Demande au navigateur de ne pas effacer la bibliothèque si l'appareil manque de place.
  async persist() {
    try {
      if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
    } catch {
      /* non disponible */
    }
  }
}
