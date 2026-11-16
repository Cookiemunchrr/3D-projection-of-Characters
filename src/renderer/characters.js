// Who the pet is.
//
// Moves and speech come in two layers. The NEUTRAL layer is everything any
// character does: standing idles, reactions, sitting, napping, walking, and
// every dance or idle clip from the motion library. On top of that a character
// can have moves, lines and colours of its own — Silver Wolf's handheld and
// bubble gum, Remielle's prayer and curtsy. A model that matches no character
// simply gets the neutral layer.
//
// Each move is a clip in animator.js plus an entry in GROUND_STATES (brain.js).
// A habit is [state, weight]: how readily she picks it when left alone.

export const NEUTRAL = {
  habits: [
    ['idle', 3], ['look', 1.3], ['think', 1.1], ['rock', 1.1], ['stretch', 0.7],
    ['peek', 0.5], ['kick', 0.5], ['spin', 0.2], ['sit', 1],
  ],
  // what a click gets, in turn (a wave first, then some variety)
  reactions: ['wave', 'nod', 'wave', 'laugh', 'shrug', 'wave', 'cheer'],
};

const GENERIC = {
  id: 'generic',
  name: '',
  voice: 'neutral',
  tag: '',
  habits: [],
  moves: [],
  theme: { accent: '#8f9bff', accent2: '#9fe8ff', ink: '#f2f4ff', paper: '26, 28, 46' },
};

export const CHARACTERS = [
  {
    id: 'silverwolf',
    name: 'Silver Wolf',
    match: /silver\s*wolf|sw[\s_-]*999|银狼|銀狼/i,
    builtin: true, // the built-in stand-in model is hers
    voice: 'silverwolf',
    tag: 'LV.999',
    habits: [['smug', 1.6], ['game', 1.8], ['gum', 1.2], ['hack', 1.2]],
    // [state, menu label] — listed under her own heading in the menu
    moves: [['game', 'Play a game'], ['gum', 'Bubble gum'], ['hack', 'Hack something'], ['smug', 'Unimpressed']],
    theme: { accent: '#8b6bff', accent2: '#5ce1ff', ink: '#eef0ff', paper: '22, 18, 38' },
  },
  {
    id: 'remielle',
    name: 'Remielle',
    match: /蕾米埃尔|蕾米埃爾|remiel|ramiel/i,
    voice: 'remielle',
    tag: '',
    habits: [['pray', 1.3], ['curtsy', 0.6], ['spin', 0.3]],
    moves: [['pray', 'Pray'], ['curtsy', 'Curtsy']],
    theme: { accent: '#f3a6c0', accent2: '#ffe3a8', ink: '#fff6f8', paper: '44, 30, 44' },
  },
];

/** The character a model belongs to, from its file name (or the built-in pet). */
export function characterFor(label, kind) {
  const found = CHARACTERS.find((c) => (kind === 'builtin' && c.builtin) || (kind !== 'builtin' && c.match.test(label || '')));
  return found || GENERIC;
}
