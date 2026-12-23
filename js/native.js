// Pont vers l'application mobile (Capacitor). Dans un navigateur, rien n'est actif : `native` vaut false.
// Partie Android : android/app/src/main/java/io/github/kingerkagon/notesfilantes/PianoPlugin.java

const cap = globalThis.Capacitor;
export const native = !!cap?.isNativePlatform?.();
export const nativeDebug = native && !!cap.DEBUG;
const plugin = (name) => cap?.Plugins?.[name];

// Écran gardé allumé
export const keepAwake = (on) => plugin('Piano').keepAwake({ on });

async function base64(blob) {
  const url = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
  return url.slice(url.indexOf(',') + 1);
}

// Enregistre un fichier là où l'utilisateur le choisit ; false s'il annule
export async function saveNative(file) {
  const r = await plugin('Piano').saveFile({ name: file.name, type: file.type || 'application/octet-stream', data: await base64(file) });
  return r.saved;
}

// Ouvre le menu « Partager » du téléphone ; false s'il est refermé
export async function shareNative(file, title) {
  const { uri } = await plugin('Filesystem').writeFile({ path: `partage/${file.name}`, data: await base64(file), directory: 'CACHE', recursive: true });
  try {
    await plugin('Share').share({ title, files: [uri] });
    return true;
  } catch (err) {
    if (/cancel/i.test(err?.message || '')) return false;
    throw err;
  }
}

// Fichiers ouverts avec l'appli, ou envoyés par le menu « Partager » d'une autre appli
export async function onSharedFiles(callback) {
  const take = async () => {
    const { files, failed } = await plugin('Piano').takeSharedFiles();
    const out = [];
    for (const f of files) {
      const res = await fetch(cap.convertFileSrc(f.path));
      out.push(new File([await res.arrayBuffer()], f.name, { type: f.type }));
    }
    if (out.length || failed) await callback(out, failed);
  };
  await plugin('Piano').addListener('sharedFiles', take);
  await take();
}

// Bouton ou geste Retour : callback renvoie false quand il n'y a plus rien à fermer
export function onBack(callback) {
  plugin('App').addListener('backButton', () => {
    if (callback() === false) plugin('App').minimizeApp();
  });
}

// --- Piano ---

// Un port de l'appareil (câble ou Bluetooth), présenté comme un port Web MIDI
class NativePort {
  constructor({ id, name }) {
    this.id = id;
    this.name = name;
    this.state = 'connected';
    this.onmidimessage = null;
    this.held = new Set(); // notes tenues, à relâcher si la liaison tombe
    this.queue = [];
  }

  receive(bytes) {
    for (const data of splitMessages(bytes)) {
      const type = data[0] & 0xf0;
      const key = `${data[0] & 0x0f}:${data[1]}`;
      if (type === 0x90 && data[2] > 0) this.held.add(key);
      else if (type === 0x80 || type === 0x90) this.held.delete(key);
      this.onmidimessage?.({ data });
    }
  }

  // Les notes d'un même accord partent ensemble
  send(bytes) {
    if (this.state !== 'connected') return;
    this.queue.push(...bytes);
    if (this.queue.length > bytes.length) return;
    queueMicrotask(() => {
      const data = this.queue;
      this.queue = [];
      if (this.state === 'connected') plugin('Piano').send({ id: this.id, data }).catch(() => {});
    });
  }

  lost() {
    this.state = 'disconnected';
    for (const key of this.held) {
      const [ch, note] = key.split(':').map(Number);
      this.onmidimessage?.({ data: [0x80 | ch, note, 0] });
    }
    this.held.clear();
  }
}

// Suite de messages complets (statut toujours présent) → un tableau par message
export function splitMessages(bytes) {
  const out = [];
  for (let i = 0; i < bytes.length; ) {
    const type = bytes[i] & 0xf0;
    const len = type === 0xc0 || type === 0xd0 ? 2 : 3;
    out.push(bytes.slice(i, i + len));
    i += len;
  }
  return out;
}

export class NativeMidi {
  constructor(onChange) {
    this.onChange = onChange;
    this.map = new Map(); // id -> NativePort
    this.reconnecting = false;
    this.ready = null;
  }

  get ports() {
    return [...this.map.values()];
  }

  async connect() {
    this.ready ||= Promise.all([
      plugin('Piano').addListener('ports', (state) => this.update(state)),
      plugin('Piano').addListener('midi', ({ id, data }) => this.map.get(id)?.receive(data)),
    ]);
    await this.ready;
    this.update(await plugin('Piano').connect());
  }

  update({ ports, reconnecting }) {
    this.reconnecting = !!reconnecting;
    const ids = new Set(ports.map((p) => p.id));
    for (const [id, port] of this.map) {
      if (ids.has(id)) continue;
      port.lost();
      this.map.delete(id);
    }
    for (const p of ports) if (!this.map.has(p.id)) this.map.set(p.id, new NativePort(p));
    this.onChange();
  }

  // Liste des pianos Bluetooth ; false si l'utilisateur la referme
  async connectBluetooth() {
    await this.connect();
    const r = await plugin('Piano').connectBluetooth();
    return r.connected;
  }

  resume() {
    plugin('Piano').resume().catch(() => {});
  }
}
