// The agent's event bus: everything the pet's mind learns about arrives here
// as a typed event — from the brain (clicked, petted, dropped …), from chat,
// and later from perception sources.

/** Event types. Payloads are listed next to each. */
export const AGENT_EVENTS = Object.freeze({
    CLICKED: 'clicked', // {}
    PETTED: 'petted', // {}
    PICKED_UP: 'picked-up', // {}
    LANDED: 'landed', // { impact: 'soft' | 'hard' }
    WOKEN: 'woken', // {}
    DANCED: 'danced', // {}
    FELL_ASLEEP: 'fell-asleep', // {}
    USER_MESSAGE: 'user-message', // { text }
    SPOKE: 'spoke', // { text }
    BORED: 'bored', // {} — raised by the agent itself when she has been ignored for long
});

const KNOWN_TYPES = new Set(Object.values(AGENT_EVENTS));

/**
 * Publish / subscribe for agent events. Handlers run synchronously, in the
 * order they subscribed; one that throws does not stop the others.
 */
export class EventBus {
    /**
     * Creates a bus.
     *
     * @param {() => number} now Clock in milliseconds (injectable for tests).
     */
    constructor(now = () => Date.now()) {
        this.#now = now;
    }

    #now;
    #handlersByType = new Map();
    #allHandlers = [];

    /**
     * Subscribes to one event type, or to every event with '*'.
     *
     * @param {string} type An AGENT_EVENTS value, or '*'.
     * @param {(event: {type: string, at: number}) => void} handler Called with each event.
     * @return {() => void} Unsubscribes.
     */
    on(type, handler) {
        const list = type === '*' ? this.#allHandlers : this.#listFor(type);
        list.push(handler);
        return () => {
            const index = list.indexOf(handler);
            if (index >= 0) {
                list.splice(index, 1);
            }
        };
    }

    /**
     * Publishes an event.
     *
     * @param {string} type An AGENT_EVENTS value.
     * @param {object} payload Event data.
     * @return {{type: string, at: number}} The event as delivered.
     * @throws {Error} If the type is unknown (a typo would otherwise fail silently).
     */
    emit(type, payload = {}) {
        if (!KNOWN_TYPES.has(type)) {
            throw new Error(`unknown agent event "${type}"`);
        }
        const event = { ...payload, type, at: this.#now() };
        for (const handler of [...this.#listFor(type), ...this.#allHandlers]) {
            try {
                handler(event);
            } catch (error) {
                console.error(`[pet] agent event handler failed for ${type}:`, error);
            }
        }
        return event;
    }

    #listFor(type) {
        if (!this.#handlersByType.has(type)) {
            this.#handlersByType.set(type, []);
        }
        return this.#handlersByType.get(type);
    }
}
