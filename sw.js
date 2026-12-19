// Service worker : permet l'installation et l'utilisation hors ligne.
// StratÃ©gie Â« rÃ©seau d'abord Â» : toujours la derniÃ¨re version si Internet est disponible,
// sinon la copie en cache.

const CACHE = 'notes-filantes-v5';
const ASSETS = [
  './',
  'index.html',
  'css/style.css',
  'js/app.js',
  'js/midi-file.js',
  'js/song.js',
  'js/player.js',
  'js/renderer.js',
  'js/synth.js',
  'js/inputs.js',
  'js/library.js',
  'js/effects.js',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  event.respondWith(
    // Â« no-cache Â» : revÃ©rifie auprÃ¨s du serveur pour ne jamais servir une version pÃ©rimÃ©e
    fetch(req, { cache: 'no-cache' })
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }))
  );
});
