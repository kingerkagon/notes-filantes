// Prépare le dossier www/ embarqué dans l'appli mobile : le site, moins ce qui n'a de sens
// que dans un navigateur, plus le moteur de transcription (chargé depuis un CDN sur le site).
//
// Usage : npm run mobile
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

const OUT = 'www';
await rm(OUT, { recursive: true, force: true });
await mkdir(OUT);
for (const path of ['css', 'icons', 'js', 'songs', 'sounds', 'models', 'confidentialite.html']) await cp(path, `${OUT}/${path}`, { recursive: true });

const html = await readFile('index.html', 'utf8');
const manifest = /\s*<link rel="manifest"[^>]*>/;
if (!manifest.test(html)) throw new Error('index.html : lien vers le manifeste introuvable');
await writeFile(`${OUT}/index.html`, html.replace(manifest, ''));

// Compte partagé masqué dans l'appli : sans adresse, la rubrique n'apparaît pas
await writeFile(`${OUT}/js/cloud-config.js`, "export const CLOUD_URL = '';\nexport const CLOUD_KEY = '';\nexport const CLOUD_BUCKET = '';\n");

await build({
  entryPoints: ['node_modules/@spotify/basic-pitch/esm/index.js'],
  outfile: `${OUT}/vendor/basic-pitch.js`,
  bundle: true,
  minify: true,
  format: 'esm',
  platform: 'browser',
  legalComments: 'eof',
  logLevel: 'warning',
});
await cp('node_modules/@spotify/basic-pitch/model', `${OUT}/vendor/basic-pitch-model`, { recursive: true });
console.log('Dossier www/ prêt.');
