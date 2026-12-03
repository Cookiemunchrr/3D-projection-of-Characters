// Who the pet is.
//
// Moves and speech come in two layers. The neutral layer is everything any
// character does: standing idles, reactions, sitting, napping, walking, and
// every dance or idle clip from the motion library. On top of that a character
// can have moves, lines and colours of its own — Silver Wolf's handheld and
// bubble gum, Remielle's prayer and curtsy. A model that matches no character
// simply gets the neutral layer.
//
// A character is a folder here (see characters/README.md): index.js with the
// definition below, moves.js registering its own moves, lines.js with its
// voice. Add the definition to CHARACTERS to make it known.
import '../moves/index.js';
import { getMove, listMenuGroups } from '../moves/registry.js';
import { REMIELLE } from './remielle/index.js';
import { SILVER_WOLF } from './silver-wolf/index.js';

/**
 * @typedef {object} CharacterDefinition
 * @property {string} id Stable id.
 * @property {string} name Display name ('' for the neutral character).
 * @property {RegExp} [match] Tested against the model's file name.
 * @property {boolean} [isBuiltin] True for the character the built-in model portrays.
 * @property {Record<string, string[]> | null} lines Speech table; null speaks with the neutral voice.
 * @property {string} tag Short tag shown on greetings ('' for none).
 * @property {[string, number][]} habits [move, weight] pairs she picks from on her own.
 * @property {string[]} moves Her own moves, in menu order.
 * @property {string[]} [idleStances] How she holds her arms standing idle (keys of IDLE_STANCES in
 *         moves/standing.js), picked from in turn; repeat one to favor it.
 * @property {{accent: string, accent2: string, ink: string, paper: string}} theme Bubble colours.
 */

/** What every character does: habits picked when idle, and the click reactions in turn. */
export const NEUTRAL_BEHAVIOR = Object.freeze({
    habits: [
        ['idle', 3], ['look', 1.3], ['think', 1.1], ['rock', 1.1], ['stretch', 0.7],
        ['peek', 0.5], ['kick', 0.5], ['spin', 0.2], ['sit', 1],
    ],
    // a wave first, then some variety
    reactions: ['wave', 'nod', 'wave', 'laugh', 'shrug', 'wave', 'cheer'],
});

/** @type {CharacterDefinition} */
export const GENERIC_CHARACTER = Object.freeze({
    id: 'generic',
    name: '',
    lines: null,
    tag: '',
    habits: [],
    moves: [],
    theme: { accent: '#8f9bff', accent2: '#9fe8ff', ink: '#f2f4ff', paper: '26, 28, 46' },
});

/** Every known character, first match wins. */
export const CHARACTERS = Object.freeze([SILVER_WOLF, REMIELLE]);

/**
 * Returns the character a model portrays, from its file name (or the built-in
 * model); the generic character when none matches.
 *
 * @param {string} label The model's file name or title.
 * @param {string} kind Avatar kind ('builtin', 'mmd', 'vrm', 'gltf').
 * @return {CharacterDefinition} The character.
 */
export function findCharacter(label, kind) {
    const isBuiltin = kind === 'builtin';
    const found = CHARACTERS.find((character) => {
        return isBuiltin ? Boolean(character.isBuiltin) : Boolean(character.match && character.match.test(label || ''));
    });
    return found || GENERIC_CHARACTER;
}

/**
 * Returns the "Do" menu for a character: the shared groups, then the
 * character's own moves under its name.
 *
 * @param {CharacterDefinition} character The current character.
 * @return {{title: string, moves: [string, string][]}[]} Groups of [move id, label] pairs.
 */
export function buildMoveMenu(character) {
    const groups = listMenuGroups();
    const ownMoves = character.moves
            .map((name) => getMove(name))
            .filter(Boolean)
            .map((move) => [move.name, move.label || move.name]);
    if (ownMoves.length) {
        groups.push({ title: character.name ? `${character.name}'s own` : 'Her own', moves: ownMoves });
    }
    return groups;
}
