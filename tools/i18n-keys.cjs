// Textes français affichés par l'appli : trouvés dans index.html et js/, pour la traduction et les tests.
// Usage : node --expose-internals tools/i18n-keys.cjs  (analyseur JavaScript fourni avec Node)
const fs = require('fs');
const acorn = require('internal/deps/acorn/acorn/dist/acorn');
const walk = require('internal/deps/acorn/acorn-walk/dist/walk');

const norm = (s) => s.replace(/\s*\n\s*/g, ' ');
const ENT = { '&nbsp;': '\u00a0', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const decode = (s) => s.replace(/&(nbsp|amp|lt|gt|quot|#39);/g, (m) => ENT[m]);
const FRENCH = /[àâçéèêëîïôûùüœÀÉÈÊ’«»…]|[A-ZÀ-Ý][a-zà-ÿ]{2,}|[a-zà-ÿ]{2,} [a-zà-ÿ]{2,}|\S [:;!?](\s|$)/;
const ATTRS = /\b(title|aria-label|placeholder|alt|label)="([^"]*)"/g;

// Morceaux de texte d'un fragment HTML : [début, fin, texte]
function htmlSegments(text) {
  const out = [];
  const re = /<!--[\s\S]*?-->|<[^>]*>/g;
  let at = 0;
  const push = (a, b) => {
    const raw = text.slice(a, b);
    const s = raw.trim();
    if (s) out.push([a + raw.indexOf(s), a + raw.indexOf(s) + s.length, s]);
  };
  for (let m; (m = re.exec(text)); ) {
    push(at, m.index);
    for (const a of m[0].matchAll(ATTRS)) push(m.index + a.index + a[1].length + 2, m.index + a.index + a[0].length - 1);
    at = m.index + m[0].length;
  }
  push(at, text.length);
  return out;
}

function pageKeys(html) {
  const body = html.replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/g, '');
  return [...new Set(htmlSegments(body).map((s) => norm(decode(s[2]))))].filter((s) => /[A-Za-zÀ-ÿ]{2}/.test(s));
}

// Textes d'un module : { key, node, parents, wrapped }
function moduleStrings(src) {
  const ast = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'module', locations: true });
  const out = [];
  walk.fullAncestor(ast, (node, _, anc) => {
    const p = anc[anc.length - 2];
    let text;
    if (node.type === 'Literal' && typeof node.value === 'string') text = node.value;
    else if (node.type === 'TemplateLiteral') text = node.quasis.map((q) => q.value.cooked).reduce((a, b, i) => `${a}{${i - 1}}${b}`);
    else return;
    if (/^(Import|Export)/.test(p?.type)) return;
    const wrapped = (p?.type === 'CallExpression' && p.callee.name === 'tr') || (p?.type === 'TaggedTemplateExpression' && p.tag.name === 'tr');
    out.push({ key: norm(text), text, node, p, wrapped, line: node.loc.start.line });
  });
  return { ast, strings: out };
}

module.exports = { norm, decode, FRENCH, htmlSegments, pageKeys, moduleStrings };
