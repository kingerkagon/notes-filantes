// Prépare le dossier www/ embarqué dans l'appli mobile : le site, moins ce qui n'a de sens
// que dans un navigateur, plus le moteur de transcription (chargé depuis un CDN sur le site).
//
// Usage : npm run mobile
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

const OUT = 'www';
await rm(OUT, { recursive: true, force: true });
await mkdir(OUT);
for (const path of ['css', 'icons', 'js', 'songs', 'sounds', 'models', 'confidentialite.html', 'privacy.html']) await cp(path, `${OUT}/${path}`, { recursive: true });

const html = await readFile('index.html', 'utf8');
const manifest = /\s*<link rel="manifest"[^>]*>/;
if (!manifest.test(html)) throw new Error('index.html : lien vers le manifeste introuvable');
await writeFile(`${OUT}/index.html`, html.replace(manifest, ''));

// Nom de l'appli mobile (capacitor.config.json) à la place de celui du site, dans tous les textes affichés.
// Les identifiants internes (« notes-filantes ») ne changent pas : les sauvegardes passent du site à l'appli.
const { appName } = JSON.parse(await readFile('capacitor.config.json', 'utf8'));
for (const file of ['index.html', ...(await readdir(`${OUT}/js`)).filter((f) => f.endsWith('.js')).map((f) => `js/${f}`)]) {
  const text = await readFile(`${OUT}/${file}`, 'utf8');
  if (text.includes('Notes Filantes')) await writeFile(`${OUT}/${file}`, text.replaceAll('Notes Filantes', appName));
}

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
