// The Body the agent drives (see agent/intents.js): a thin adapter from intents
// to the brain and the speech bubble, so the agent never touches either
// directly.
import { CHARACTERS } from '../characters/index.js';
import { MEANINGS, findMovesByMeaning, isStateMove, listMoveNames } from '../moves/index.js';

/** States in which she does not take requests until they end. */
const BUSY_STATES = new Set(['drag', 'fall', 'land', 'jump', 'dance', 'clip']);
/** State moves a mind may not ask for by name. */
const PRIVATE_MOVES = new Set(['clip', 'land']);
const THINKING_BUBBLE_MS = 15000; // longest the thinking line stays up; it goes as soon as the wait is over
const THINKING_KIND = 'thinking';

/**
 * Returns the body adapter for the agent.
 *
 * @param {{brain: Brain, speak: (situation: string) => string, getCharacter: () => CharacterDefinition}} parts
 *         The brain, her voice, and who she is now.
 * @return {Body} The body.
 */
export function createAgentBody({ brain, speak, getCharacter }) {
    const ownMoves = new Set(CHARACTERS.flatMap((character) => character.moves));
    // a character's own moves are only hers to do
    const isAvailable = (name) => !ownMoves.has(name) || getCharacter().moves.includes(name);
    const isRequestable = (name) => isStateMove(name) && !PRIVATE_MOVES.has(name) && isAvailable(name);
    return {
        meanings: MEANINGS,
        canAct: () => brain.onGround && !BUSY_STATES.has(brain.state),
        // reply lines are held: read in turn, never covered by idle chatter
        say: (text) => brain.say(text, { force: true, hold: true }),
        canSay: () => !brain.bubble.isHolding(),
        interrupt: () => brain.bubble.release(),
        act(move) {
            brain.act(move);
            return brain.state === move ? brain.stateDuration : 0;
        },
        isMove: isRequestable,
        listMoves: () => listMoveNames().filter(isRequestable),
        findMoves: (meaning) => findMovesByMeaning(meaning).map((move) => move.name).filter(isRequestable),
        hush: () => brain.bubble.hide(),
        showThinking(isThinking) {
            if (!isThinking) {
                // the wait is over (a reply, an error, a cancellation): take the line down unless
                // something else has replaced it already
                brain.bubble.hideIfShowing(THINKING_KIND);
                return;
            }
            brain.say(speak('chatThinking'), { force: true, ms: THINKING_BUBBLE_MS, kind: THINKING_KIND });
            if (brain.onGround && !BUSY_STATES.has(brain.state) && brain.state !== 'sleep') {
                brain.act('think');
            }
        },
    };
}
