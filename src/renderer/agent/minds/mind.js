// The Mind contract. A mind turns what she hears and what happens to her into
// intents (see agent/intents.js). Minds are swappable: ScriptedMind works
// offline; RemoteMind asks a language model through the host and sits behind
// the same two methods.

/**
 * @typedef {object} MindContext
 * @property {{mood: string, energy: string, boredom: string, affinity: string}} feelings Inner state in words.
 * @property {{key: string, value: string, at: number, source: string}[]} facts What she knows about the user,
 *         and who wrote each fact down (see FACT_SOURCES).
 * @property {{kind: string, text: string, at: number}[]} recent Recent episodes, oldest first.
 * @property {{name: string}} character Who she is ('' for the neutral character).
 * @property {string[]} moves State moves she can do.
 * @property {string[]} meanings Body-language meanings she can express.
 * @property {(situation: string, values?: Record<string, string>) => string} speak A line in her voice for
 *         a situation, with {placeholders} filled in.
 */

/**
 * Returns the part of a context that may leave the renderer: plain data only
 * (no voice function), in a fresh copy, so it survives structured cloning and
 * JSON alike.
 *
 * @param {MindContext} context The agent's context.
 * @return {{feelings: object, facts: object[], recent: object[], character: {name: string}, moves: string[],
 *         meanings: string[]}} The data.
 */
export function serializeContext(context) {
    return JSON.parse(JSON.stringify({
        feelings: context.feelings,
        facts: context.facts,
        recent: context.recent,
        character: context.character,
        moves: context.moves,
        meanings: context.meanings || [],
    }));
}

/**
 * Base class for minds. Subclasses override respond and, optionally, react.
 */
export class Mind {
    /** Short id shown in diagnostics ('scripted', 'claude', …). */
    get name() {
        return 'base';
    }

    /** Who the facts this mind asks her to remember come from (a key of FACT_SOURCES). */
    get factSource() {
        return 'unknown';
    }

    /**
     * Returns the intents for a message from the user.
     *
     * @param {string} text What the user typed (or said).
     * @param {MindContext} context Her state, memory and voice.
     * @param {{signal?: AbortSignal}} [options] Aborted when the reply is no longer wanted (a newer message,
     *         "forget everything"); a mind that waits on something should stop then.
     * @return {Promise<object[]>} Intents, unvalidated.
     */
    async respond(text, context, options = {}) {
        return [];
    }

    /**
     * Returns intents in reaction to an event (most events need none: the
     * brain already reacts to clicks, drags and falls).
     *
     * @param {{type: string}} event An agent event.
     * @param {MindContext} context Her state, memory and voice.
     * @return {object[]} Intents, unvalidated.
     */
    react(event, context) {
        return [];
    }
}
