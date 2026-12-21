// Piano en Bluetooth MIDI, connecté directement par le navigateur (Web Bluetooth).
// Web MIDI ne voit que les pianos déclarés au système : une liaison ouverte par une autre appli
// (Smart Pianist, par exemple) n'y apparaît pas. Ici, l'appli ouvre elle-même la liaison.

export const BLE_MIDI_SERVICE = '03b80e5a-ede8-4b33-a751-6ce34ec4c700';
export const BLE_MIDI_CHARACTERISTIC = '7772e5db-3868-4112-a1a9-f2669d106bf3';
const MAX_PACKET = 20; // taille garantie avec tous les appareils

const dataLength = (status) => {
  if (status >= 0xf0) return status === 0xf2 ? 2 : status === 0xf1 || status === 0xf3 ? 1 : 0;
  return (status & 0xf0) === 0xc0 || (status & 0xf0) === 0xd0 ? 1 : 2;
};

// Paquets Bluetooth MIDI -> messages MIDI. Gère le « running status » ; les SysEx sont ignorés.
export class BleMidiParser {
  constructor() {
    this.status = 0;
    this.sysex = false;
  }

  parse(bytes) {
    const out = [];
    let i = 1; // octet 0 : en-tête
    while (i < bytes.length) {
      if (bytes[i] & 0x80) i++; // horodatage
      else if (this.sysex) {
        i++;
        continue;
      }
      if (i >= bytes.length) break;
      let status = this.status;
      if (bytes[i] & 0x80) {
        status = bytes[i++];
        if (status >= 0xf8) continue; // temps réel (horloge, active sensing) : sans effet sur la suite
        this.sysex = status === 0xf0;
        this.status = status < 0xf0 ? status : 0;
        if (status === 0xf0 || status === 0xf7) continue;
      }
      if (this.sysex) continue;
      if (!status) {
        i++; // donnée orpheline
        continue;
      }
      const len = dataLength(status);
      if (i + len > bytes.length) break;
      if (status < 0xf0) out.push([status, ...bytes.slice(i, i + len)]);
      i += len;
    }
    return out;
  }
}

// Regroupe des messages MIDI en un paquet ; renvoie le paquet et le nombre de messages pris
export function packBleMidi(messages, ms) {
  const t = Math.floor(ms) & 0x1fff;
  const bytes = [0x80 | (t >> 7)];
  let count = 0;
  for (const m of messages) {
    if (count && bytes.length + 1 + m.length > MAX_PACKET) break;
    bytes.push(0x80 | (t & 0x7f), ...m);
    count++;
  }
  return { packet: new Uint8Array(bytes), count };
}

// Se présente comme un port Web MIDI, à la fois entrée et sortie : id, name, state, onmidimessage, send()
export class BleMidiPort {
  constructor(device, onChange, retryDelay = 1500) {
    this.device = device;
    this.onChange = onChange;
    this.retryDelay = retryDelay;
    this.id = `ble:${device.id}`;
    this.name = `${device.name || 'Piano'} (Bluetooth)`;
    this.state = 'disconnected';
    this.onmidimessage = null;
    this.closed = false;
    this.opened = false; // la liaison a déjà fonctionné
    this.reconnecting = false;
    this.run = 0;
    this.held = new Set(); // notes tenues, à relâcher si la liaison tombe
    this.queue = [];
    this.writing = false;
    this.onValue = (e) => {
      const v = e.target.value;
      this.receive(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    };
    this.onDisconnected = () => this.lost();
    device.addEventListener('gattserverdisconnected', this.onDisconnected);
  }

  async open() {
    const server = await this.device.gatt.connect();
    const service = await server.getPrimaryService(BLE_MIDI_SERVICE);
    const ch = await service.getCharacteristic(BLE_MIDI_CHARACTERISTIC);
    // Cette lecture, prévue par la norme, déclenche l'association si le piano la demande
    await ch.readValue().catch(() => {});
    this.characteristic?.removeEventListener('characteristicvaluechanged', this.onValue);
    this.parser = new BleMidiParser();
    ch.addEventListener('characteristicvaluechanged', this.onValue);
    this.characteristic = ch;
    await ch.startNotifications();
    if (this.closed) return this.device.gatt.disconnect();
    this.state = 'connected';
    this.opened = true;
    this.reconnecting = false;
    this.onChange();
  }

  receive(bytes) {
    for (const data of this.parser.parse(bytes)) {
      const key = `${data[0] & 0x0f}:${data[1]}`;
      const type = data[0] & 0xf0;
      if (type === 0x90 && data[2] > 0) this.held.add(key);
      else if (type === 0x80 || type === 0x90) this.held.delete(key);
      this.onmidimessage?.({ data });
    }
  }

  send(bytes) {
    if (this.state !== 'connected') return;
    this.queue.push([...bytes]);
    this.flush();
  }

  // Une seule écriture à la fois : le navigateur refuse les opérations simultanées
  async flush() {
    if (this.writing) return;
    this.writing = true;
    await Promise.resolve(); // laisse les notes d'un accord se regrouper
    while (this.queue.length && this.state === 'connected') {
      const { packet, count } = packBleMidi(this.queue, Date.now());
      this.queue.splice(0, count);
      try {
        await this.characteristic.writeValueWithoutResponse(packet);
      } catch {
        /* paquet perdu : la suite passe quand même */
      }
    }
    this.writing = false;
  }

  lost(retry = true) {
    if (this.state !== 'connected') return;
    this.state = 'disconnected';
    this.queue = [];
    for (const key of this.held) {
      const [ch, note] = key.split(':').map(Number);
      this.onmidimessage?.({ data: [0x80 | ch, note, 0] });
    }
    this.held.clear();
    this.onChange();
    if (retry && !this.closed) this.retry();
  }

  // Une nouvelle série d'essais remplace celle en cours
  async retry(delay = this.retryDelay) {
    const run = ++this.run;
    const active = () => run === this.run && !this.closed && this.state !== 'connected';
    this.reconnecting = true;
    this.onChange();
    for (let i = 0; i < 5 && active(); i++) {
      if (i || delay) await new Promise((r) => setTimeout(r, this.retryDelay));
      if (active()) await this.open().catch(() => {});
    }
    if (run !== this.run) return;
    this.reconnecting = false;
    this.onChange();
  }

  // Retour au premier plan : Android a pu couper la liaison pendant que la page était cachée
  resume() {
    if (this.closed || !this.opened || this.device.gatt.connected) return;
    this.lost(false); // coupure passée inaperçue
    this.device.gatt.disconnect(); // abandonne un essai resté bloqué en arrière-plan
    return this.retry(0);
  }

  close() {
    this.closed = true;
    this.reconnecting = false;
    this.device.gatt.disconnect();
    this.lost();
    this.device.removeEventListener('gattserverdisconnected', this.onDisconnected);
  }
}
