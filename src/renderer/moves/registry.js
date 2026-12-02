// The move registry: one place that knows every move the pet can make.
//
// A move bundles everything about one thing she does — how she poses, how long
// she keeps it up, whether she sits or turns toward the cursor, what she may
// say and where it sits in the "Do" menu. Adding a move means adding one
// definition (see moves/README.md); the animator, the brain and the menu all
// read it from here.

/**
 * @typedef {object} PoseHints
 * @property {number} [look] How much the head follows the cursor, 0..1 (default 1).
 * @property {boolean} [noBlink] Suppress automatic blinking.
 * @property {number} [breathe] Breathing strength, 0..1 (default 1).
 * @property {number} [console] Handheld console prop, 0..1.
 * @property {number} [gum] Bubble-gum size, 0..1.
 * @property {number} [holo] Holo panel prop, 0..1.
 */

/**
 * @typedef {object} MoveDefinition
 * @property {string} name Lower-case id, a-z only (it travels through the menu and the command line).
 * @property {(pose: Pose, context: object) => PoseHints | void} [pose] Writes the pose for this frame.
 * @property {string} [animation] Plays another move's pose instead of its own (e.g. a dance stands idle
 *         under the .vmd motion that overrides it).
 * @property {[number, number]} [duration] Seconds [min, max]; moves without one are never entered as a state on
 *         their own (walking, falling and being dragged are driven by the brain).
 * @property {boolean} [isSeated] Sitting on the floor (eases in slower, shown in 3/4 view).
 * @property {boolean} [isFacingCursor] Turns a little toward the cursor while standing.
 * @property {string[]} [meanings] What the move expresses (see MEANINGS), so a mind can ask for body
 *         language ("agree", "happy") without knowing move names.
 * @property {{chance: number, ms?: number}} [enterLine] Chance of saying the line named after the move on entry.
 * @property {{group: string, label: string, order: number}} [menu] Entry in the "Do" menu for every character.
 * @property {string} [label] Menu label when the move belongs to a character (listed under the character).
 */

const MOVE_NAME_PATTERN = /^[a-z]{1,20}$/;

/** Every meaning a move may be tagged with. Minds ask for body language by these. */
export const MEANINGS = Object.freeze([
    'neutral', 'greet', 'goodbye', 'thanks', 'polite', 'agree', 'unsure', 'dismiss', 'think', 'curious',
    'happy', 'amused', 'excited', 'celebrate', 'impressed', 'proud', 'playful', 'calm', 'hope',
    'bored', 'wait', 'tired', 'relax', 'focus', 'play',
]);
const movesByName = new Map();

/**
 * Adds a move to the registry.
 *
 * @param {MoveDefinition} definition The move.
 * @return {MoveDefinition} The same definition, frozen.
 * @throws {Error} If the name is malformed or already taken, or the move has nothing to play.
 */
export function defineMove(definition) {
    const { name } = definition;
    if (!MOVE_NAME_PATTERN.test(name)) {
        throw new Error(`move name "${name}" must be 1-20 lower-case letters`);
    }
    if (movesByName.has(name)) {
        throw new Error(`move "${name}" is defined twice`);
    }
    const unknownMeaning = (definition.meanings || []).find((meaning) => !MEANINGS.includes(meaning));
    if (unknownMeaning) {
        throw new Error(`move "${name}" has an unknown meaning "${unknownMeaning}" (see MEANINGS)`);
    }
    if (!definition.pose && !definition.animation) {
        throw new Error(`move "${name}" needs a pose function or an animation to borrow`);
    }
    const frozen = Object.freeze({ ...definition });
    movesByName.set(name, frozen);
    return frozen;
}

/**
 * Returns the move called `name`, or undefined.
 *
 * @param {string} name Move id.
 * @return {MoveDefinition | undefined} The move.
 */
export function getMove(name) {
    return movesByName.get(name);
}

/**
 * Returns the pose function that plays for move `name`, following `animation`
 * links; undefined when there is none.
 *
 * @param {string} name Move id.
 * @return {MoveDefinition['pose'] | undefined} Pose function.
 */
export function resolvePose(name) {
    const seen = new Set();
    let move = movesByName.get(name);
    while (move && !move.pose && move.animation && !seen.has(move.name)) {
        seen.add(move.name);
        move = movesByName.get(move.animation);
    }
    return move ? move.pose : undefined;
}

/**
 * Returns true when the brain can enter move `name` as a state of its own.
 *
 * @param {string} name Move id.
 * @return {boolean} Whether the move has a duration.
 */
export function isStateMove(name) {
    const move = movesByName.get(name);
    return Boolean(move && move.duration);
}

/**
 * Returns every registered move name.
 *
 * @return {string[]} Move ids in registration order.
 */
export function listMoveNames() {
    return [...movesByName.keys()];
}

/**
 * Returns the shared "Do" menu: moves with a `menu` entry, grouped and ordered.
 *
 * @return {{title: string, moves: [string, string][]}[]} Groups of [move id, label] pairs.
 */
export function listMenuGroups() {
    const groups = new Map();
    const entries = [...movesByName.values()]
            .filter((move) => move.menu)
            .sort((a, b) => a.menu.order - b.menu.order);
    for (const move of entries) {
        if (!groups.has(move.menu.group)) {
            groups.set(move.menu.group, []);
        }
        groups.get(move.menu.group).push([move.name, move.menu.label]);
    }
    return [...groups].map(([title, moves]) => ({ title, moves }));
}

/**
 * Returns the state moves tagged with `meaning`, in registration order.
 *
 * @param {string} meaning One of MEANINGS.
 * @return {MoveDefinition[]} Matching moves (empty when none).
 */
export function findMovesByMeaning(meaning) {
    return [...movesByName.values()].filter((move) => move.duration && (move.meanings || []).includes(meaning));
}
