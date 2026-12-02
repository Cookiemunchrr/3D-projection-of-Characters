// Silver Wolf LV.999 — the built-in stand-in model is hers.
import './moves.js';
import { SILVER_WOLF_LINES } from './lines.js';

/** @type {import('../index.js').CharacterDefinition} */
export const SILVER_WOLF = {
    id: 'silverwolf',
    name: 'Silver Wolf',
    match: /silver\s*wolf|sw[\s_-]*999|银狼|銀狼/i,
    isBuiltin: true,
    lines: SILVER_WOLF_LINES,
    tag: 'LV.999',
    habits: [['smug', 1.6], ['game', 1.8], ['gum', 1.2], ['hack', 1.2]],
    moves: ['game', 'gum', 'hack', 'smug'],
    // casual and a bit cocky: a hand on the hip more often than not
    idleStances: ['handOnHip', 'relaxed', 'handOnHip', 'behindBack'],
    theme: { accent: '#8b6bff', accent2: '#5ce1ff', ink: '#eef0ff', paper: '22, 18, 38' },
};
