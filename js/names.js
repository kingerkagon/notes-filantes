// Nom des notes affiché sur les notes qui tombent, le clavier et la partition :
// solfège (Do, Ré, Mi…, Do3 = do central) ou lettres anglo-saxonnes (C, D, E…, C4 = do central).
// Les exercices (lecture de notes, oreille, accords) restent en solfège.

const SOLFEGE = ['Do', 'Do♯', 'Ré', 'Ré♯', 'Mi', 'Fa', 'Fa♯', 'Sol', 'Sol♯', 'La', 'La♯', 'Si'];
const LETTER_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const SOLFEGE_STEPS = ['Do', 'Ré', 'Mi', 'Fa', 'Sol', 'La', 'Si'];
const LETTER_STEPS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];

export const naming = { letters: false };
export function setNaming(letters) {
  naming.letters = !!letters;
}

// Nom de la note sans octave (Do♯ / C♯)
export const pcName = (m) => (naming.letters ? LETTER_NAMES : SOLFEGE)[((m % 12) + 12) % 12];

// Nom avec octave : Do3 = C4 = do central (midi 60)
export const noteName = (m) => `${pcName(m)}${Math.floor(m / 12) - (naming.letters ? 1 : 2)}`;

// Note orthographiée de la partition ({ letter: 0 à 6, alter })
export const spelledLabel = (sp) =>
  `${(naming.letters ? LETTER_STEPS : SOLFEGE_STEPS)[sp.letter]}${sp.alter > 0 ? '♯'.repeat(sp.alter) : sp.alter < 0 ? '♭'.repeat(-sp.alter) : ''}`;
