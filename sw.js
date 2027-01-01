// Service worker : permet l'installation et l'utilisation hors ligne.
// Stratégie « réseau d'abord » : toujours la dernière version si Internet est disponible,
// sinon la copie en cache.

const CACHE = 'notes-filantes-v61';
const LIBS = 'notes-filantes-libs-v1'; // bibliothèques externes (moteur de transcription)
const SHARE = 'notes-filantes-partage'; // fichiers reçus par le menu « Partager » d'Android
const ASSETS = [
  './',
  'index.html',
  'css/style.css',
  'js/app.js',
  'js/catalog-airs.js',
  'js/names.js',
  'js/sheet.js',
  'js/pdf-read.js',
  'js/omr.js',
  'js/score-model.js',
  'js/cloud.js',
  'js/score-fix.js',
  'js/cloud-config.js',
  'js/theme.js',
  'js/midi-file.js',
  'js/song.js',
  'js/player.js',
  'js/renderer.js',
  'js/synth.js',
  'js/inputs.js',
  'js/ble-midi.js',
  'js/native.js',
  'confidentialite.html',
  'privacy.html',
  'js/i18n.js',
  'js/lang-en.js',
  'js/library.js',
  'js/effects.js',
  'js/fingering.js',
  'js/listen.js',
  'js/mic.js',
  'js/simplify.js',
  'js/hand-split.js',
  'js/skip-taps.js',
  'js/hands.js',
  'js/hand-gl.js',
  'js/hand-pose.js',
  'js/hand-motion.js',
  'models/main.glb',
  'js/catalog.js',
  'js/midi-writer.js',
  'js/recorder.js',
  'js/score.js',
  'js/sections.js',
  'js/score-view.js',
  'js/notation.js',
  'js/reading.js',
  'js/reading-view.js',
  'js/sight.js',
  'js/progress.js',
  'js/metronome.js',
  'js/backup.js',
  'js/musicxml.js',
  'js/dynamics.js',
  'js/theory.js',
  'js/ear.js',
  'js/course.js',
  'js/transcribe.js',
  'js/tempo.js',
  'js/compare.js',
  'js/chords.js',
  'js/editor.js',
  'js/improv.js',
  'sounds/piano/A0.mp3',
  'sounds/piano/C1.mp3',
  'sounds/piano/Ds1.mp3',
  'sounds/piano/Fs1.mp3',
  'sounds/piano/A1.mp3',
  'sounds/piano/C2.mp3',
  'sounds/piano/Ds2.mp3',
  'sounds/piano/Fs2.mp3',
  'sounds/piano/A2.mp3',
  'sounds/piano/C3.mp3',
  'sounds/piano/Ds3.mp3',
  'sounds/piano/Fs3.mp3',
  'sounds/piano/A3.mp3',
  'sounds/piano/C4.mp3',
  'sounds/piano/Ds4.mp3',
  'sounds/piano/Fs4.mp3',
  'sounds/piano/A4.mp3',
  'sounds/piano/C5.mp3',
  'sounds/piano/Ds5.mp3',
  'sounds/piano/Fs5.mp3',
  'sounds/piano/A5.mp3',
  'sounds/piano/C6.mp3',
  'sounds/piano/Ds6.mp3',
  'sounds/piano/Fs6.mp3',
  'sounds/piano/A6.mp3',
  'sounds/piano/C7.mp3',
  'sounds/piano/Ds7.mp3',
  'sounds/piano/Fs7.mp3',
  'sounds/piano/A7.mp3',
  'sounds/piano/C8.mp3',
  'songs/bach-invention-01.mid',
  'songs/gymnopedie_1.mid',
  'songs/Chop-28-4.mid',
  'songs/K545-1.mid',
  'songs/moonlight1.mid',
  'songs/chopin_nocturne_op9_n2.mid',
  'songs/KV331_3_RondoAllaTurca.mid',
  'songs/BWV-120.mid',
  'songs/bwv924_prelude_c_major_mutopia.mid',
  'songs/schumann-op68-01-melodie.mid',
  'songs/schumann-op68-08-cavalier-sauvage.mid',
  'songs/schumann-op68-10-gai-laboureur.mid',
  'songs/25EF-01.mid',
  'songs/25EF-02.mid',
  'songs/25EF-15.mid',
  'songs/01MorningPrayer.mid',
  'songs/05MarchOfTheWoodenSoldiers.mid',
  'songs/16OldFrenchSong.mid',
  'songs/op840-1.mid',
  'songs/SchumannOp15No07.mid',
  'songs/chopin_valse_op64_no1.mid',
  'songs/w10-h-moll-cfi.mid',
  'songs/Chop-28-20.mid',
  'songs/debussy_Ste_Bergamesq_Clair.mid',
  'songs/debussy_Arabesque_1.mid',
  'songs/no_1.mid',
  'songs/LiederOhneWorte_-_Op30_No6.mid',
  'songs/Dans_l_antre_du_roi_de_la_montagne.mid',
  'songs/entertainer.mid',
  'songs/maple.mid',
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
    caches.keys().then((keys) => Promise.all(keys.filter((k) => ![CACHE, LIBS, SHARE].includes(k)).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  // Fichiers partagés vers l'appli (Android : Partager › Notes Filantes) : gardés puis importés par la page
  if (req.method === 'POST' && new URL(req.url).pathname.endsWith('/partage')) {
    event.respondWith(
      (async () => {
        try {
          const form = await req.formData();
          const cache = await caches.open(SHARE);
          let i = 0;
          for (const f of form.getAll('fichiers')) {
            if (!f || typeof f === 'string') continue;
            const headers = { 'content-type': f.type || 'application/octet-stream', 'x-name': encodeURIComponent(f.name || 'fichier') };
            await cache.put(new Request(`partage/${Date.now()}-${i++}`), new Response(f, { headers }));
          }
        } catch {
          /* rien de lisible : la page le signalera */
        }
        return Response.redirect(new URL('./?partage=1', self.registration.scope).href, 303);
      })(),
    );
    return;
  }
  if (req.method !== 'GET') return;
  // Moteur de transcription audio (CDN, versions figées) : gardé en cache pour fonctionner hors ligne
  if (new URL(req.url).hostname === 'cdn.jsdelivr.net') {
    event.respondWith(
      caches.open(LIBS).then((cache) =>
        cache.match(req).then((hit) => hit || fetch(req).then((res) => {
          if (res.ok) cache.put(req, res.clone());
          return res;
        })),
      ),
    );
    return;
  }
  if (new URL(req.url).origin !== location.origin) return;
  event.respondWith(
    // « no-cache » : revérifie auprès du serveur pour ne jamais servir une version périmée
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
