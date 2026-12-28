// Vérifie la traduction : tout texte français affiché doit passer par tr() et figurer dans js/lang-en.js.
// Usage : node --expose-internals tools/check-i18n.cjs   (lancé par tests/run-tests.js)
const fs = require('fs');
const path = require('path');
const K = require('./i18n-keys.cjs');
process.chdir(path.join(__dirname, '..'));

// Textes identiques en anglais, noms propres, valeurs techniques ou données jamais affichées
const SAME = new Set(fs.readFileSync('tools/i18n-same.txt', 'utf8').split(/\r?\n/));
const NO_TEXT = /^(i18n|lang-en|names|cloud-config|effects|notation)\.js$/;
const CODE = /void main|registerProcessor|system-ui|Georgia|\.mid$|^[a-z]+[A-Z]\w*$|^Key[A-Z]$|^Bearer /;
const TECH = /(^|\.)(\$|querySelector(All)?|closest|getElementById|addEventListener|plugin|warn|postMessage|chunk|registerProcessor|toggle)$/;

(async () => {
  const dict = (await import('../js/lang-en.js')).default;
  const errors = [];
  const used = new Set();
  const see = (key, where, wrapped) => {
    if (key in dict) used.add(key);
    if (wrapped ? !(key in dict) : K.FRENCH.test(key.replace(/\{\d+\}/g, '0')) && !SAME.has(key) && !CODE.test(key)) errors.push(`${where} : ${wrapped ? 'pas de traduction' : 'texte sans tr()'} « ${key} »`);
  };
  const html = fs.readFileSync('index.html', 'utf8');
  for (const key of K.pageKeys(html)) {
    if (key in dict) used.add(key);
    else if (!SAME.has(key)) errors.push(`index.html : pas de traduction « ${key} »`);
  }
  for (const f of fs.readdirSync('js').filter((x) => x.endsWith('.js') && !NO_TEXT.test(x))) {
    const src = fs.readFileSync(`js/${f}`, 'utf8');
    for (const s of K.moduleStrings(src).strings) {
      if (!s.wrapped && s.p?.type === 'CallExpression' && TECH.test(src.slice(s.p.callee.start, s.p.callee.end))) continue;
      if (!s.wrapped && s.p?.type === 'Property' && s.p.key === s.node && !s.p.computed) continue;
      const where = `js/${f}:${s.line}`;
      if (!s.wrapped && /<[a-z/]/.test(s.key)) for (const seg of K.htmlSegments(s.key)) see(seg[2].replace(/^\{\d+\}$/, ''), where, false);
      else see(s.key.trim(), where, s.wrapped);
    }
  }
  for (const [fr, en] of Object.entries(dict)) {
    const has = new Set([...fr.matchAll(/\{(\d+)\}/g)].map((m) => m[1]));
    for (const m of en.matchAll(/\{(\d+)/g)) if (!has.has(m[1])) errors.push(`js/lang-en.js : valeur {${m[1]}} inconnue dans « ${en} »`);
    if (!/^\d+ %$/.test(fr) && !used.has(fr) && !html.includes(`content="${fr}"`)) errors.push(`js/lang-en.js : traduction inutilisée « ${fr} »`);
  }
  console.log(errors.length ? errors.join('\n') : `${used.size} textes traduits`);
  process.exit(errors.length ? 1 : 0);
})();
