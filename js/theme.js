// Personnalisation de l'affichage : couleur de chaque main et décor derrière les notes.

import { HAND_COLORS } from './renderer.js';
import { SCORE_COLORS } from './score-view.js';
import { tr } from './i18n.js';

// Couleurs proposées pour les mains (le vert et le rouge sont réservés aux notes justes et fausses)
export const HAND_PALETTE = {
  blue: { label: tr('Bleu'), top: '#64D2FF', bottom: '#0A84FF', glow: 'rgba(10,132,255,1)', key: '#3aa0ff', ink: '#0a6fe0' },
  orange: { label: 'Orange', top: '#FFB340', bottom: '#FF6B2C', glow: 'rgba(255,128,40,1)', key: '#ff8a3d', ink: '#e2571c' },
  cyan: { label: 'Turquoise', top: '#8EF3F0', bottom: '#14B8C9', glow: 'rgba(20,184,201,1)', key: '#2cc6d4', ink: '#0b8f9c' },
  indigo: { label: 'Indigo', top: '#A5A3FF', bottom: '#5E5CE6', glow: 'rgba(94,92,230,1)', key: '#7472ef', ink: '#4a48c9' },
  purple: { label: tr('Violet'), top: '#E3A6FF', bottom: '#BF5AF2', glow: 'rgba(191,90,242,1)', key: '#c873f5', ink: '#9b36cf' },
  pink: { label: tr('Rose'), top: '#FF9FC2', bottom: '#FF375F', glow: 'rgba(255,55,95,1)', key: '#ff5c80', ink: '#d61f4b' },
  yellow: { label: tr('Jaune'), top: '#FFF09A', bottom: '#FFCC00', glow: 'rgba(255,204,0,1)', key: '#ffd426', ink: '#b58f00' },
  white: { label: tr('Blanc'), top: '#FFFFFF', bottom: '#B8BCC8', glow: 'rgba(220,225,240,1)', key: '#c9cdd8', ink: '#48484a' },
};
export const DEFAULT_HANDS = { R: 'blue', L: 'orange' };

// Décors : dégradé du haut vers le clavier et halo au-dessus du clavier
export const BACKDROPS = {
  night: { label: tr('Nuit'), stops: ['#05060a', '#0b0d18', '#141830'], glow: 'rgba(94,92,230,0.16)' },
  ocean: { label: tr('Océan'), stops: ['#02070c', '#06192a', '#0b3550'], glow: 'rgba(30,170,230,0.18)' },
  dusk: { label: tr('Crépuscule'), stops: ['#0a0510', '#24102e', '#4a1a3a'], glow: 'rgba(255,110,90,0.16)' },
  forest: { label: tr('Forêt'), stops: ['#030806', '#0a1a12', '#123223'], glow: 'rgba(80,200,140,0.14)' },
  black: { label: tr('Noir'), stops: ['#000000', '#000000', '#050507'], glow: 'rgba(255,255,255,0.05)' },
};

export function applyHandColor(hand, name) {
  const p = HAND_PALETTE[name] || HAND_PALETTE[DEFAULT_HANDS[hand]];
  const { top, bottom, glow, key, ink } = p;
  Object.assign(HAND_COLORS[hand], { top, bottom, glow, key });
  SCORE_COLORS[hand] = ink;
  const root = document.documentElement.style;
  root.setProperty(`--hand-${hand}-top`, top);
  root.setProperty(`--hand-${hand}`, bottom);
}

export function applyBackdrop(renderer, name) {
  renderer.backdrop = BACKDROPS[name] || BACKDROPS.night;
  renderer.layout();
}
