// Remielle (蕾米埃尔).
import './moves.js';
import { REMIELLE_LINES } from './lines.js';

/** @type {import('../index.js').CharacterDefinition} */
export const REMIELLE = {
    id: 'remielle',
    name: 'Remielle',
    match: /蕾米埃尔|蕾米埃爾|remiel|ramiel/i,
    lines: REMIELLE_LINES,
    tag: '',
    habits: [['pray', 1.3], ['curtsy', 0.6], ['spin', 0.3]],
    moves: ['pray', 'curtsy'],
    // composed: hands folded in front, or held behind her
    idleStances: ['clasped', 'behindBack', 'clasped', 'relaxed'],
    theme: { accent: '#f3a6c0', accent2: '#ffe3a8', ink: '#fff6f8', paper: '44, 30, 44' },
};
