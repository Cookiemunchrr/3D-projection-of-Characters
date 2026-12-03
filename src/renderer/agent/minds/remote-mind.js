// A mind whose replies come from a language model. The model runs behind the
// host (in Electron, the main process: electron/companion-service.cjs), so the
// renderer never holds an API key or opens a connection. Only plain data is
// sent (serializeContext). When the model cannot answer she says why, in her
// own voice; events and bored remarks stay with the offline mind.
import { Mind, serializeContext } from './mind.js';
import { ScriptedMind } from './scripted-mind.js';

/** Line situations for each failure code the host may return. */
const TROUBLE_LINES = Object.freeze({
    'timeout': 'chatMindSlow',
    'unreachable': 'chatMindUnreachable',
    'unavailable': 'chatMindUnreachable',
    'rate-limit': 'chatMindBusy',
    'budget': 'chatMindBusy', // the app's own request cap (companion-service.cjs)
    'auth': 'chatMindKey',
    'no-key': 'chatMindKey',
    'no-store': 'chatMindKey',
    'consent': 'chatMindConsent',
});

/**
 * Returns an error that marks a reply as no longer wanted.
 *
 * @return {Error} The error, with `isCancelled` set.
 */
function createCancelledError() {
    const error = new Error('the reply is no longer wanted');
    error.isCancelled = true;
    return error;
}

/**
 * Asks a language model, through the host, what to say.
 */
export class RemoteMind extends Mind {
    /**
     * Creates the mind.
     *
     * @param {{ask: (request: object) => Promise<object>, cancel: (requestId: string) => void,
     *         fallback?: Mind}} parts The host's companion calls and the mind used for events.
     */
    constructor({ ask, cancel, fallback = new ScriptedMind() }) {
        super();
        this.#ask = ask;
        this.#cancel = cancel;
        this.#fallback = fallback;
    }

    #ask;
    #cancel;
    #fallback;
    #nextRequest = 0;

    /** {@inheritDoc} */
    get name() {
        return 'remote';
    }

    /** {@inheritDoc} */
    get factSource() {
        return 'model';
    }

    /** {@inheritDoc} */
    async respond(text, context, { signal } = {}) {
        if (signal && signal.aborted) {
            throw createCancelledError();
        }
        this.#nextRequest += 1;
        const requestId = `chat-${Date.now().toString(36)}-${this.#nextRequest}`;
        const onAbort = () => this.#cancel(requestId);
        if (signal) {
            signal.addEventListener('abort', onAbort, { once: true });
        }
        let result;
        try {
            result = await this.#ask({ requestId, message: text, context: serializeContext(context) });
        } finally {
            if (signal) {
                signal.removeEventListener('abort', onAbort);
            }
        }
        if ((signal && signal.aborted) || (result && result.error === 'cancelled')) {
            throw createCancelledError();
        }
        if (!result || !result.ok || !Array.isArray(result.intents)) {
            const situation = TROUBLE_LINES[result && result.error] || 'chatMindConfused';
            return [{ type: 'express', meaning: 'unsure' }, { type: 'say', text: context.speak(situation) }];
        }
        return result.intents;
    }

    /** {@inheritDoc} */
    react(event, context) {
        return this.#fallback.react(event, context);
    }
}
