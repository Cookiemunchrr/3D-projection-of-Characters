// Intents: the only way a mind affects the world. A mind (scripted or a
// language model) returns a list of these; they are checked here and the body
// carries them out when it can — never while she is being dragged, falling or
// mid-dance — or drops them once they have gone stale.
//
//   { type: 'say', text }              speech bubble
//   { type: 'act', move }              a registered state move, by name
//   { type: 'express', meaning }       body language by meaning ('agree', 'happy' …)
//   { type: 'remember', key, value }   a fact about the user
//   { type: 'forget', key }            drop a fact ('*' forgets everything)

export const INTENT_TYPES = Object.freeze(['say', 'act', 'express', 'remember', 'forget']);

const MAX_SAY_LENGTH = 280;
const DEFAULT_TTL_MS = 8000;
const MIN_ACT_GAP_MS = 400;

/**
 * @typedef {object} Body
 * @property {() => boolean} canAct Whether she can start a move now.
 * @property {(text: string) => void} say Shows a line.
 * @property {(move: string) => number} act Starts a move; returns its length in seconds (0 if it did not start).
 * @property {(name: string) => boolean} isMove Whether `name` is a state move.
 * @property {(meaning: string) => string[]} findMoves State moves tagged with a meaning.
 * @property {string[]} meanings Every known meaning.
 * @property {() => string[]} listMoves State moves she can be asked to do.
 * @property {(isThinking: boolean) => void} showThinking Shows (or ends) a "thinking" look while a mind works.
 * @property {() => void} hush Takes down the line on screen (after "forget everything").
 */

/**
 * Returns a checked copy of an intent, or null when it is malformed or names
 * something the body does not have.
 *
 * @param {unknown} intent What a mind returned.
 * @param {Body} body The body it is for.
 * @return {object | null} The intent.
 */
export function validateIntent(intent, body) {
    if (!intent || typeof intent !== 'object' || !INTENT_TYPES.includes(intent.type)) {
        return null;
    }
    switch (intent.type) {
        case 'say': {
            const text = String(intent.text ?? '').trim().slice(0, MAX_SAY_LENGTH);
            return text ? { type: 'say', text } : null;
        }
        case 'act':
            return body.isMove(intent.move) ? { type: 'act', move: intent.move } : null;
        case 'express':
            return body.meanings.includes(intent.meaning) ? { type: 'express', meaning: intent.meaning } : null;
        case 'remember': {
            const key = String(intent.key ?? '').trim();
            const value = String(intent.value ?? '').trim();
            return key && value ? { type: 'remember', key, value } : null;
        }
        case 'forget': {
            const key = String(intent.key ?? '').trim();
            return key ? { type: 'forget', key } : null;
        }
        default:
            return null;
    }
}

/**
 * Holds body intents (say / act / express) until the body can carry them out.
 * Lines are said in order, and a line waits for the move queued before it,
 * so "nod, then say yes" looks right.
 */
export class IntentQueue {
    /**
     * Creates a queue for `body`.
     *
     * @param {Body} body What carries the intents out.
     * @param {{ttlMs?: number, now?: () => number, random?: () => number}} options How long an intent may wait,
     *         the clock and the random source (both injectable for tests).
     */
    constructor(body, { ttlMs = DEFAULT_TTL_MS, now = () => Date.now(), random = Math.random } = {}) {
        this.#body = body;
        this.#ttlMs = ttlMs;
        this.#now = now;
        this.#random = random;
    }

    #body;
    #ttlMs;
    #now;
    #random;
    #pending = [];
    #busyUntil = 0;

    /** How many intents are waiting. */
    get size() {
        return this.#pending.length;
    }

    /**
     * Queues body intents (others are ignored: the agent handles memory itself).
     *
     * @param {object[]} intents Validated intents.
     */
    push(intents) {
        const expiresAt = this.#now() + this.#ttlMs;
        for (const intent of intents) {
            if (intent.type === 'say' || intent.type === 'act' || intent.type === 'express') {
                this.#pending.push({ intent, expiresAt });
            }
        }
    }

    /** Drops everything waiting. */
    clear() {
        this.#pending = [];
    }

    /**
     * Carries out what can be carried out now; call every frame.
     *
     * @return {object[]} The intents carried out this call.
     */
    update() {
        const now = this.#now();
        const done = [];
        while (this.#pending.length) {
            const { intent, expiresAt } = this.#pending[0];
            if (now > expiresAt) {
                this.#pending.shift(); // stale: the moment has passed
                continue;
            }
            if (intent.type === 'say') {
                this.#body.say(intent.text);
            } else if (now < this.#busyUntil || !this.#body.canAct()) {
                break; // wait for the body
            } else if (!this.#startMove(intent, now)) {
                this.#pending.shift();
                continue;
            }
            this.#pending.shift();
            done.push(intent);
        }
        return done;
    }

    #startMove(intent, now) {
        let move = intent.move;
        if (intent.type === 'express') {
            const candidates = this.#body.findMoves(intent.meaning);
            if (!candidates.length) {
                return false;
            }
            move = candidates[Math.floor(this.#random() * candidates.length)];
        }
        const seconds = this.#body.act(move);
        if (seconds <= 0) {
            return false;
        }
        // let short reactions finish before the next one; long ones can be interrupted
        this.#busyUntil = now + Math.max(MIN_ACT_GAP_MS, Math.min(seconds, 3) * 1000);
        return true;
    }
}
