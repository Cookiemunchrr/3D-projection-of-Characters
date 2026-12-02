// The Mind contract. A mind turns what she hears and what happens to her into
// intents (see agent/intents.js). Minds are swappable: ScriptedMind works
// offline; a language-model mind (Phase 2, see docs/AGENT_DESIGN.md) will sit
// behind the same two methods.

/**
 * @typedef {object} MindContext
 * @property {{mood: string, energy: string, boredom: string, affinity: string}} feelings Inner state in words.
 * @property {{key: string, value: string, at: number}[]} facts What she knows about the user.
 * @property {{kind: string, text: string, at: number}[]} recent Recent episodes, oldest first.
 * @property {{name: string}} character Who she is ('' for the neutral character).
 * @property {string[]} moves State moves she can do.
 * @property {(situation: string, values?: Record<string, string>) => string} speak A line in her voice for
 *         a situation, with {placeholders} filled in.
 */

/**
 * Base class for minds. Subclasses override respond and, optionally, react.
 */
export class Mind {
    /** Short id shown in diagnostics ('scripted', 'claude', …). */
    get name() {
        return 'base';
    }

    /**
     * Returns the intents for a message from the user.
     *
     * @param {string} text What the user typed (or said).
     * @param {MindContext} context Her state, memory and voice.
     * @return {Promise<object[]>} Intents, unvalidated.
     */
    async respond(text, context) {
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
