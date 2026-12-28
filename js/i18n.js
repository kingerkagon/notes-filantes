// Langue de l'appli. Les textes sont écrits en français dans le code ; lang-en.js en donne la version anglaise.
//   tr('Texte')            → texte dans la langue choisie
//   tr`Record : ${n} jour` → de même, avec des valeurs : la clé du dictionnaire est « Record : {0} jour »
// Dans le dictionnaire, {0#s} ajoute « s » si la valeur 0 n'est pas 1, et {0#un|plusieurs} choisit entre deux mots.
// Un texte absent du dictionnaire reste en français (les tests le signalent).
import EN from './lang-en.js';

export const LANG_KEY = 'notes-filantes-langue';

// Choix enregistré, sinon langue de l'appareil : français pour les francophones, anglais pour tous les autres
export const pickLang = (saved, device) => (saved === 'fr' || saved === 'en' ? saved : /^fr\b/i.test(device || 'fr') ? 'fr' : 'en');

export function savedLang() {
  try {
    return localStorage.getItem(LANG_KEY) || '';
  } catch {
    return '';
  }
}

export const lang = typeof document === 'undefined' ? globalThis.TEST_LANG || 'fr' : pickLang(savedLang(), navigator.language);
export const locale = lang; // dates et nombres
export const decimal = lang === 'fr' ? ',' : '.';

const keyOf = (s) => s.trim().replace(/\s*\n\s*/g, ' ');

export function translate(dict, text, values = []) {
  const hit = dict[keyOf(text)];
  // Les espaces autour du texte (« · suite ») sont gardées
  const out = hit === undefined ? text : text.match(/^\s*/)[0] + hit + text.match(/\s*$/)[0];
  return out.replace(/\{(\d+)(?:#([^}|]*)(?:\|([^}]*))?)?\}/g, (all, i, one, many) => {
    if (!(i in values)) return all;
    if (one === undefined) return String(values[i]);
    const single = Number(values[i]) === 1;
    return many === undefined ? (single ? '' : one) : single ? one : many;
  });
}

export function tr(text, ...values) {
  if (typeof text === 'string') return lang === 'fr' ? text : translate(EN, text);
  if (lang === 'fr') return text.reduce((a, s, i) => a + values[i - 1] + s);
  return translate(EN, text.reduce((a, s, i) => `${a}{${i - 1}}${s}`), values);
}

const ATTRS = ['title', 'aria-label', 'placeholder', 'alt', 'label', 'content'];

// Traduit la page d'accueil (index.html), avant que l'appli n'y ajoute ses propres textes.
// data-en : traduction propre à cet élément, quand le même mot français a deux sens.
export function translatePage() {
  if (lang === 'fr') return;
  document.documentElement.lang = lang;
  const walk = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (n.nodeType === 3) {
      const p = n.parentElement;
      if (!n.data.trim() || /^(SCRIPT|STYLE)$/.test(p.tagName)) continue;
      n.data = p.dataset.en ?? translate(EN, n.data);
    } else {
      for (const a of ATTRS) if (n.hasAttribute(a)) n.setAttribute(a, translate(EN, n.getAttribute(a)));
      if (n.dataset.hrefEn) n.setAttribute('href', n.dataset.hrefEn);
    }
  }
}
