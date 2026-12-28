// Sections d'un morceau : passages nommés, repérés par leurs mesures (de `from` à `to` incluses),
// que l'on lance en boucle pour les apprendre un par un.
import { tr } from './i18n.js';

// Découpe les mesures `first` à `last` par groupes de `size`. L'anacrouse (mesure 0) rejoint la
// première section ; une fin plus courte que la moitié d'une section rejoint la précédente.
export function splitSections(first, last, size) {
  const out = [];
  let from = first;
  let next = (first === 0 ? 1 : first) + size;
  while (from <= last) {
    let to = Math.min(last, next - 1);
    if (last - to < size / 2) to = last;
    out.push({ name: `Section ${out.length + 1}`, from, to });
    from = to + 1;
    next = from + size;
  }
  return out;
}

// Section valide dans les limites du morceau, ou null
export function makeSection(name, from, to, first, last) {
  if (!Number.isInteger(from) || !Number.isInteger(to)) return null;
  if (from > to || from < first || to > last) return null;
  return { name: String(name || '').trim().slice(0, 40), from, to };
}

export const sortSections = (list) => [...list].sort((a, b) => a.from - b.from || a.to - b.to);
export const sectionLabel = (s) => (s.from === s.to ? tr`mesure ${s.from}` : tr`mesures ${s.from} à ${s.to}`);

// Passage à mettre en boucle, en secondes. Le début est un peu avancé pour garder les notes jouées
// juste avant le temps ; la fin s'arrête avant la première note de la mesure suivante.
export function sectionTimes(s, range) {
  return { a: range(s.from).a - 0.05, b: range(s.to).b - 0.02 };
}
