// Airs faciles du domaine public, arrangés pour piano à deux mains.
// Même notation que les morceaux écrits à la main de catalog.js (voir l'en-tête de ce fichier) :
//   NOTE_doigté:durée, accords avec « + », silences « R », barres de mesure « | ».
// Les doigtés (1 = pouce … 5 = auriculaire) suivent des positions simples de cinq doigts,
// avec les déplacements de main placés sur les notes longues ou entre les phrases.
import { tr } from './i18n.js';

export const AIRS = [
  {
    id: 'mary-petit-agneau', time: [4, 4], sf: 1,
    title: tr('Mary avait un petit agneau'),
    composer: tr('Traditionnel'),
    note: tr('Main droite en position de sol'),
    level: 1,
    beat: 0.5,
    meter: 4,
    right: [
      'B4_3:1 A4_2 G4_1 A4_2 | B4_3 B4_3 B4_3:2 | A4_2:1 A4_2 A4_2:2 | B4_3:1 D5_5 D5_5:2',
      'B4_3:1 A4_2 G4_1 A4_2 | B4_3 B4_3 B4_3 B4_3 | A4_2 A4_2 B4_3 A4_2 | G4_1:4',
    ].join(' | '),
    left: 'G3_1:4 | G3_1:4 | D3_5:4 | G3_1:4 | G3_1:4 | G3_1:4 | D3_5:4 | G3_1:4',
  },
  {
    id: 'pont-de-londres', time: [4, 4], sf: 0,
    title: tr('Le pont de Londres'),
    composer: tr('Traditionnel anglais'),
    level: 1,
    beat: 0.5,
    meter: 4,
    right: [
      'G4_4:1.5 A4_5:0.5 G4_4:1 F4_3:1 | E4_2:1 F4_3 G4_4:2 | D4_1:1 E4_2 F4_3:2 | E4_2:1 F4_3 G4_4:2',
      'G4_4:1.5 A4_5:0.5 G4_4:1 F4_3:1 | E4_2:1 F4_3 G4_4:2 | D4_1:2 G4_4:2 | E4_2:1 C4_1:3',
    ].join(' | '),
    left: [
      'C3_5+G3_1:4 | C3_5+G3_1:4 | B2_5+F3_2+G3_1:4 | C3_5+G3_1:4',
      'C3_5+G3_1:4 | C3_5+G3_1:4 | B2_5+F3_2+G3_1:4 | C3_5+G3_1:4',
    ].join(' | '),
  },
  {
    id: 'rame-doucement', time: [6, 8], sf: 0,
    title: tr('Rame, rame doucement (Row, Row, Row Your Boat)'),
    composer: tr('Traditionnel'),
    level: 1,
    beat: 0.45,
    meter: 3,
    right: [
      'C4_1:1.5 C4_1:1.5 | C4_1:1 D4_2:0.5 E4_3:1.5 | E4_3:1 D4_2:0.5 E4_3:1 F4_4:0.5 | G4_5:3',
      'C5_5:0.5 C5_5 C5_5 G4_2 G4_2 G4_2 | E4_1 E4_1 E4_1 C4_1 C4_1 C4_1',
      'G4_5:1 F4_4:0.5 E4_3:1 D4_2:0.5 | C4_1:3',
    ].join(' | '),
    left: [
      'C3_5:1.5 G3_1:1.5 | C3_5:1.5 G3_1:1.5 | C3_5:1.5 G3_1:1.5 | C3_5:1.5 G3_1:1.5',
      'C3_5:1.5 G3_1:1.5 | C3_5:1.5 G3_1:1.5 | B2_5:1.5 G3_1:1.5 | C3_5+G3_1:3',
    ].join(' | '),
  },
  {
    id: 'ferme-mathurin', time: [4, 4], sf: -1,
    title: tr('Dans la ferme de Mathurin'),
    composer: tr('Traditionnel'),
    note: tr('Air de « Old MacDonald »'),
    level: 1,
    beat: 0.45,
    meter: 4,
    right: [
      'F5_3:1 F5_3 F5_3 C5_1 | D5_2 D5_2 C5_1:2 | A5_5:1 A5_5 G5_4 G5_4 | F5_3:3 C5_1:1',
      'F5_3:1 F5_3 F5_3 C5_1 | D5_2 D5_2 C5_1:2 | A5_5:1 A5_5 G5_4 G5_4 | F5_3:4',
    ].join(' | '),
    left: [
      'F3_5+A3_3+C4_1:4 | F3_5+Bb3_2+D4_1:2 F3_5+A3_3+C4_1:2 | F3_5+A3_3+C4_1:2 E3_5+Bb3_2+C4_1:2 | F3_5+A3_3+C4_1:4',
      'F3_5+A3_3+C4_1:4 | F3_5+Bb3_2+D4_1:2 F3_5+A3_3+C4_1:2 | F3_5+A3_3+C4_1:2 E3_5+Bb3_2+C4_1:2 | F3_5+A3_3+C4_1:4',
    ].join(' | '),
  },
  {
    id: 'vive-le-vent', time: [4, 4], sf: 1,
    title: tr('Vive le vent (Jingle Bells)'),
    composer: 'J. Pierpont',
    note: tr('Refrain'),
    level: 1,
    beat: 0.45,
    meter: 4,
    right: [
      'B4_3:1 B4_3 B4_3:2 | B4_3:1 B4_3 B4_3:2 | B4_3:1 D5_5 G4_1:1.5 A4_2:0.5 | B4_3:4',
      'C5_4:1 C5_4 C5_4:1.5 C5_4:0.5 | C5_4:1 B4_3 B4_3 B4_3:0.5 B4_3 | B4_3:1 A4_2 A4_2 B4_3 | A4_2:2 D5_5:2',
      'B4_3:1 B4_3 B4_3:2 | B4_3:1 B4_3 B4_3:2 | B4_3:1 D5_5 G4_1:1.5 A4_2:0.5 | B4_3:4',
      'C5_4:1 C5_4 C5_4:1.5 C5_4:0.5 | C5_4:1 B4_3 B4_3 B4_3:0.5 B4_3 | D5_5:1 D5_5 C5_4 A4_2 | G4_1:4',
    ].join(' | '),
    left: [
      'G2_5+D3_1:4 | G2_5+D3_1:4 | G2_5+D3_1:4 | G2_5+D3_1:4',
      'C3_5+G3_1:4 | G2_5+D3_1:4 | A2_5+E3_1:4 | D3_5+A3_1:4',
      'G2_5+D3_1:4 | G2_5+D3_1:4 | G2_5+D3_1:4 | G2_5+D3_1:4',
      'C3_5+G3_1:4 | G2_5+D3_1:4 | D3_5+A3_1:4 | G2_5+D3_1:4',
    ].join(' | '),
  },
  {
    id: 'largo-nouveau-monde', time: [4, 4], sf: 2,
    title: tr('Largo de la Symphonie du Nouveau Monde'),
    composer: 'A. Dvořák',
    note: tr('Thème du 2e mouvement, arrangement simplifié'),
    level: 1,
    beat: 0.8,
    meter: 4,
    right: [
      'F#4_3:1.5 A4_5:0.5 A4_5:2 | F#4_3:1.5 E4_2:0.5 D4_1:2 | E4_2:1 F#4_3 A4_5 F#4_3 | E4_2:4',
      'F#4_3:1.5 A4_5:0.5 A4_5:2 | F#4_3:1.5 E4_2:0.5 D4_1:2 | E4_2:1 F#4_3 E4_2:1.5 D4_1:0.5 | D4_1:4',
    ].join(' | '),
    left: [
      'D3_5+A3_1:4 | D3_5+A3_1:4 | A2_5+E3_1:2 D3_5+A3_1:2 | A2_5+E3_1:4',
      'D3_5+A3_1:4 | D3_5+A3_1:4 | A2_5+E3_1:4 | D3_5+A3_1:4',
    ].join(' | '),
  },
  {
    id: 'amazing-grace', time: [3, 4], sf: 1,
    title: 'Amazing Grace',
    composer: tr('Traditionnel américain'),
    note: tr('Mélodie « New Britain »'),
    level: 1,
    beat: 0.55,
    meter: 3,
    pickup: 1,
    right: [
      'D4_1:1',
      'G4_2:2 B4_4:0.5 G4_2:0.5 | B4_4:2 A4_3:1 | G4_2:2 E4_1:1 | D4_1:2 D4_1:1',
      'G4_2:2 B4_4:0.5 G4_2:0.5 | B4_4:2 A4_3:1 | D5_5:3 | D5_5:2 B4_4:1',
      'D5_5:2 B4_4:0.5 G4_2:0.5 | B4_4:2 A4_3:1 | G4_2:2 E4_1:1 | D4_1:2 D4_1:1',
      'G4_2:2 B4_4:0.5 G4_2:0.5 | B4_4:2 A4_3:1 | G4_2:3',
    ].join(' | '),
    left: [
      'R:1',
      'G2_5+D3_1:3 | G2_5+D3_1:3 | C3_5+G3_1:3 | G2_5+D3_1:3',
      'G2_5+D3_1:3 | G2_5+D3_1:2 D3_5+A3_1:1 | D3_5+A3_1:3 | G2_5+D3_1:3',
      'G2_5+D3_1:3 | G2_5+D3_1:2 D3_5+A3_1:1 | C3_5+G3_1:3 | G2_5+D3_1:3',
      'G2_5+D3_1:3 | G2_5+D3_1:2 D3_5+A3_1:1 | G2_5+D3_1:3',
    ].join(' | '),
  },
  {
    id: 'berceuse-brahms', time: [3, 4], sf: -1,
    title: tr('Berceuse'),
    composer: 'J. Brahms',
    note: tr('Wiegenlied, op. 49 n° 4 ; arrangement simplifié'),
    level: 1,
    beat: 0.55,
    meter: 3,
    pickup: 1,
    right: [
      'A4_1:0.5 A4_1:0.5',
      'C5_2:1.5 A4_1:0.5 A4_1:1 | C5_2:2 A4_1:0.5 C5_2:0.5 | F5_5:1 E5_4:1.5 D5_3:0.5 | D5_3:1 C5_2:1 G4_1:0.5 A4_2:0.5',
      'Bb4_3:1 G4_1:1 G4_1:0.5 A4_2:0.5 | Bb4_3:2 G4_1:0.5 Bb4_3:0.5 | E5_4:0.5 D5_3:0.5 C5_2:1 E5_4:1 | F5_5:2 F4_1:0.5 F4_1:0.5',
      'F5_5:2 D5_4:0.5 Bb4_2:0.5 | C5_3:2 A4_2:0.5 F4_1:0.5 | Bb4_2:1 C5_3:1 D5_4:1 | C5_3:2 F4_1:0.5 F4_1:0.5',
      'F5_5:2 D5_4:0.5 Bb4_2:0.5 | C5_3:2 A4_2:0.5 F4_1:0.5 | Bb4_4:1 A4_3:1 G4_2:1 | F4_1:3',
    ].join(' | '),
    left: [
      'R:1',
      'F3_5+C4_1:3 | F3_5+C4_1:3 | Bb2_5+F3_1:3 | F3_5+C4_1:3',
      'C3_5+G3_1:3 | C3_5+G3_1:3 | C3_5+G3_1:3 | F3_5+C4_1:3',
      'Bb2_5+F3_1:3 | F3_5+C4_1:3 | Bb2_5+F3_1:3 | F3_5+C4_1:3',
      'Bb2_5+F3_1:3 | F3_5+C4_1:3 | C3_5+G3_1:3 | F3_5+C4_1:3',
    ].join(' | '),
  },
  {
    id: 'au-revoir', time: [4, 4], sf: -1,
    title: tr('Ce n’est qu’un au revoir'),
    composer: tr('Traditionnel écossais'),
    note: tr('Air de « Auld Lang Syne »'),
    level: 1,
    beat: 0.55,
    meter: 4,
    pickup: 1,
    right: [
      'C4_1:1',
      'F4_2:1.5 F4_2:0.5 F4_2:1 A4_4:1 | G4_3:1.5 F4_2:0.5 G4_3:1 A4_4:1',
      'F4_1:1.5 F4_1:0.5 A4_2:1 C5_3:1 | D5_4:3 D5_4:1',
      'C5_3:1.5 A4_2:0.5 A4_2:1 F4_1:1 | G4_2:1.5 F4_1:0.5 G4_2:1 A4_3:1',
      'F4_4:1.5 D4_2:0.5 D4_2:1 C4_1:1 | F4_4:4',
    ].join(' | '),
    left: [
      'R:1',
      'F2_5+C3_1:4 | C3_5+G3_1:4 | F2_5+C3_1:4 | Bb2_5+F3_1:4',
      'F2_5+C3_1:4 | C3_5+G3_1:4 | Bb2_5+F3_1:2 C3_5+G3_1:2 | F2_5+C3_1:4',
    ].join(' | '),
  },
  {
    id: 'douce-nuit', time: [6, 8], sf: 0,
    title: tr('Douce nuit'),
    composer: 'F. X. Gruber',
    level: 2,
    beat: 0.5,
    meter: 3,
    right: [
      'G4_2:0.75 A4_3:0.25 G4_2:0.5 E4_1:1.5 | G4_2:0.75 A4_3:0.25 G4_2:0.5 E4_1:1.5',
      'D5_5:1 D5_5:0.5 B4_3:1.5 | C5_4:1 C5_4:0.5 G4_1:1.5',
      'A4_3:1 A4_3:0.5 C5_5:0.75 B4_4:0.25 A4_3:0.5 | G4_2:0.75 A4_3:0.25 G4_2:0.5 E4_1:1.5',
      'A4_3:1 A4_3:0.5 C5_5:0.75 B4_4:0.25 A4_3:0.5 | G4_2:0.75 A4_3:0.25 G4_2:0.5 E4_1:1.5',
      'D5_3:1 D5_3:0.5 F5_5:0.75 D5_3:0.25 B4_1:0.5 | C5_2:1.5 E5_4:1.5',
      'C5_5:0.75 G4_2:0.25 E4_1:0.5 G4_3:0.75 F4_2:0.25 D4_1:0.5 | C4_1:3',
    ].join(' | '),
    left: [
      'C3_5+G3_1:3 | C3_5+G3_1:3 | B2_5+F3_2+G3_1:3 | C3_5+G3_1:3',
      'C3_5+F3_2+A3_1:3 | C3_5+G3_1:3 | C3_5+F3_2+A3_1:3 | C3_5+G3_1:3',
      'B2_5+F3_2+G3_1:3 | C3_5+G3_1:3 | C3_5+G3_1:1.5 B2_5+F3_2+G3_1:1.5 | C3_5+G3_1:3',
    ].join(' | '),
  },
  {
    id: 'greensleeves', time: [3, 4], sf: 0,
    title: 'Greensleeves',
    composer: tr('Traditionnel anglais'),
    level: 2,
    beat: 0.45,
    meter: 3,
    pickup: 1,
    right: [
      'A4_1:1',
      'C5_2:2 D5_3:1 | E5_4:1.5 F5_5:0.5 E5_4:1 | D5_3:2 B4_2:1 | G4_1:1.5 A4_2:0.5 B4_3:1',
      'C5_4:2 A4_2:1 | A4_2:1.5 G#4_1:0.5 A4_2:1 | B4_3:2 G#4_1:1 | E4_1:2 A4_1:1',
      'C5_2:2 D5_3:1 | E5_4:1.5 F5_5:0.5 E5_4:1 | D5_3:2 B4_2:1 | G4_1:1.5 A4_2:0.5 B4_3:1',
      'C5_5:1.5 B4_4:0.5 A4_3:1 | G#4_2:1.5 F#4_1:0.5 G#4_2:1 | A4_3:3',
      'G5_5:3 | G5_5:1.5 F#5_4:0.5 E5_3:1 | D5_2:2 B4_1:1 | G4_1:1.5 A4_2:0.5 B4_3:1',
      'C5_4:2 A4_2:1 | A4_2:1.5 G#4_1:0.5 A4_2:1 | B4_3:2 G#4_1:1 | E4_1:3',
      'G5_5:3 | G5_5:1.5 F#5_4:0.5 E5_3:1 | D5_2:2 B4_1:1 | G4_1:1.5 A4_2:0.5 B4_3:1',
      'C5_5:1.5 B4_4:0.5 A4_3:1 | G#4_2:1.5 F#4_1:0.5 G#4_2:1 | A4_3:3',
    ].join(' | '),
    left: (() => {
      const Am = 'A2_5:1 E3_2+A3_1:2';
      const C = 'C3_5:1 E3_3+G3_1:2';
      const G = 'G2_5:1 D3_2+G3_1:2';
      const Em = 'E2_5:1 B2_2+E3_1:2';
      const E = 'E2_5:1 G#2_4+B2_2:2';
      return [
        'R:1',
        Am, C, G, Em, Am, Am, E, E,
        Am, C, G, Em, Am, E, Am,
        C, C, G, Em, Am, Am, E, E,
        C, C, G, Em, Am, E, 'A2_5+E3_2+A3_1:3',
      ].join(' | ');
    })(),
  },
  {
    id: 'roi-de-la-montagne', time: [4, 4], sf: 0,
    title: tr('Dans l’antre du roi de la montagne (thème)'),
    composer: 'E. Grieg',
    note: tr('Peer Gynt, thème'),
    level: 2,
    beat: 0.45,
    meter: 4,
    right: [
      'A4_1:0.5 B4_2 C5_3 D5_4 E5_5 C5_3 E5_5:1 | D#5_4:0.5 B4_2 D#5_4:1 D5_4:0.5 Bb4_2 D5_4:1',
      'A4_1:0.5 B4_2 C5_3 D5_4 E5_5 C5_1 E5_3 A5_5 | G5_4 E5_3 C5_1 E5_3 G5_4:2',
      'A4_1:0.5 B4_2 C5_3 D5_4 E5_5 C5_3 E5_5:1 | D#5_4:0.5 B4_2 D#5_4:1 D5_4:0.5 Bb4_2 D5_4:1',
      'A4_1:0.5 B4_2 C5_3 D5_4 E5_5 C5_1 E5_3 A5_5 | G5_4 E5_3 C5_1 E5_3 A5_5:2',
    ].join(' | '),
    left: [
      'A2_5:1 E3_1 A2_5 E3_1 | B2_5 F#3_1 Bb2_5 F3_1 | A2_5 E3_1 A2_5 E3_1 | C3_5 G3_1 C3_5 G3_1',
      'A2_5:1 E3_1 A2_5 E3_1 | B2_5 F#3_1 Bb2_5 F3_1 | A2_5 E3_1 A2_5 E3_1 | C3_5 G3_1 A2_5+E3_1:2',
    ].join(' | '),
  },
  {
    id: 'canon-pachelbel', time: [4, 4], sf: 2,
    title: tr('Canon en ré'),
    composer: 'J. Pachelbel',
    note: tr('Thème simplifié'),
    level: 2,
    beat: 0.6,
    meter: 4,
    right: [
      'F#5_4:2 E5_3:2 | D5_2:2 C#5_1:2 | B4_2:2 A4_1:2 | B4_2:2 C#5_3:2',
      'D5_4:2 C#5_3:2 | B4_2:2 A4_1:2 | G4_3:2 F#4_2:2 | G4_3:2 E4_1:2',
      'D5_1:1 F#5_3 A5_5 G5_4 | F#5_3 D5_1 F#5_3 E5_2 | D5_2 B4_1 D5_2 A5_5 | G5_3 B5_5 A5_4 G5_3',
      'D5_1+F#5_3+A5_5:4',
    ].join(' | '),
    left: (() => {
      const cycle = 'D3_5+A3_1:2 A2_5+E3_1:2 | B2_5+F#3_1:2 F#2_5+C#3_1:2 | G2_5+D3_1:2 D2_5+A2_1:2 | G2_5+D3_1:2 A2_5+E3_1:2';
      return [cycle, cycle, cycle, 'D2_5+D3_1:4'].join(' | ');
    })(),
  },
  {
    id: 'korobeiniki', time: [4, 4], sf: 0,
    title: tr('Korobeïniki (Les colporteurs)'),
    composer: tr('Traditionnel russe'),
    level: 2,
    beat: 0.45,
    meter: 4,
    right: [
      'E5_5:1 B4_2:0.5 C5_3 D5_4:1 C5_3:0.5 B4_2 | A4_1:1 A4_1:0.5 C5_3 E5_5:1 D5_4:0.5 C5_3',
      'B4_2:1.5 C5_3:0.5 D5_4:1 E5_5 | C5_3 A4_1 A4_1:2',
      'D5_1:1.5 F5_3:0.5 A5_5:1 G5_4:0.5 F5_3 | E5_2:1.5 C5_1:0.5 E5_3:1 D5_2:0.5 C5_1',
      'B4_1:1 B4_1:0.5 C5_2 D5_3:1 E5_4 | C5_2 A4_1 A4_1:2',
    ].join(' | '),
    left: [
      'A2_5:1 E3_1 A2_5 E3_1 | A2_5 E3_1 A2_5 E3_1 | E2_5 B2_1 E2_5 B2_1 | A2_5 E3_1 A2_5 E3_1',
      'D3_5 A3_1 D3_5 A3_1 | C3_5 G3_1 C3_5 G3_1 | E2_5 B2_1 E2_5 B2_1 | A2_5 E3_1 A2_5+E3_1:2',
    ].join(' | '),
  },
];
