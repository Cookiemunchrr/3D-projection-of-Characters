// The main-process side of her language-model mind: one request at a time
// (a new one cancels the old), a timeout, cancellation from the renderer, and
// the rules on where a chat may go — nothing leaves the app unless the user
// chose a provider and agreed to send chats to that destination by name (see
// companion-consent.cjs: no provider counts as local inference).
const { hasConsent, needsConsent } = require('./companion-consent.cjs');
const {
    CompanionError, buildPrompt, createAnthropicProvider, createOllamaProvider, parseReply, sanitizeContext,
} = require('./companion-providers.cjs');

const DEFAULT_TIMEOUT_MS = 30000;
// Spending caps: requests actually sent to a provider. Kept in memory only, so
// they start over when the app restarts; with max_tokens 2048 a day's worth is
// a bounded cost. A person chatting sends a few a minute at most.
const MAX_REQUESTS_PER_MINUTE = 6;
const MAX_REQUESTS_PER_DAY = 200;
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const MAX_MESSAGE_LENGTH = 500;
const REQUEST_ID_PATTERN = /^[\w-]{1,64}$/;

/**
 * Runs chat requests against the chosen provider.
 */
class CompanionService {
    /**
     * Creates the service.
     *
     * @param {{settings: SettingsStore, credentials: CredentialStore, fetch?: Function, timeoutMs?: number,
     *         anthropicBaseUrl?: string, now?: () => number, limits?: {perMinute: number, perDay: number}}} parts
     *         The settings (which provider, consent), the key store, and for tests the fetch function, the
     *         timeout, the Anthropic API address, the clock and the request caps.
     */
    constructor({ settings, credentials, fetch = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS,
        anthropicBaseUrl = undefined, now = () => Date.now(),
        limits = { perMinute: MAX_REQUESTS_PER_MINUTE, perDay: MAX_REQUESTS_PER_DAY } }) {
        this.#now = now;
        this.#limits = limits;
        this.#settings = settings;
        this.#credentials = credentials;
        this.#fetch = fetch;
        this.#timeoutMs = timeoutMs;
        this.#anthropicBaseUrl = anthropicBaseUrl;
    }

    #settings;
    #credentials;
    #fetch;
    #timeoutMs;
    #anthropicBaseUrl;
    #inFlight = new Map(); // request id → AbortController
    #now;
    #limits;
    #sentAt = []; // when each request of the last day was sent, oldest first

    /** How many requests are running (at most one once the next starts). */
    get pendingCount() {
        return this.#inFlight.size;
    }

    /**
     * Describes where chats to the chosen provider go (no key involved).
     *
     * @return {{id: string, label: string, url: string, destination: string, endpoint: string, inference: string,
     *         needsConsent: boolean} | null} The destination, or null for the offline mind.
     */
    describeDestination() {
        const provider = this.#createProvider('');
        if (!provider) {
            return null;
        }
        const { id, label, url, destination, endpoint, inference } = provider;
        return { id, label, url, destination, endpoint, inference, needsConsent: needsConsent(provider) };
    }

    /**
     * Asks the chosen provider for a reply. Never throws: failures come back as
     * `{ok: false, error}` with a short code.
     *
     * @param {{requestId: string, message: string, context: object}} request A fresh id, what the user typed and
     *         the agent's context (checked here again).
     * @return {Promise<{ok: true, intents: object[]} | {ok: false, error: string}>} The reply.
     */
    async ask(request) {
        const { requestId, message, context } = request && typeof request === 'object' ? request : {};
        const text = typeof message === 'string' ? message.trim().slice(0, MAX_MESSAGE_LENGTH) : '';
        if (typeof requestId !== 'string' || !REQUEST_ID_PATTERN.test(requestId) || !text) {
            return { ok: false, error: 'bad-request' };
        }
        if (this.#inFlight.has(requestId)) {
            // an id names one request: a second one with it could not be cancelled on its own
            return { ok: false, error: 'bad-request' };
        }
        this.cancelAll(); // only the newest message gets an answer
        const controller = new AbortController();
        this.#inFlight.set(requestId, controller);
        const timer = setTimeout(() => controller.abort(new CompanionError('timeout', 'the provider took too long')),
                this.#timeoutMs);
        try {
            const provider = this.#requireProvider();
            this.#spendRequest();
            const prompt = buildPrompt(text, sanitizeContext(context));
            const reply = await provider.complete({ ...prompt, signal: controller.signal });
            if (controller.signal.aborted) {
                throw controller.signal.reason;
            }
            return { ok: true, intents: parseReply(reply) };
        } catch (error) {
            const code = error instanceof CompanionError ? error.code : 'unavailable';
            if (code !== 'cancelled') {
                console.warn(`[pet] companion request failed (${code}): ${error.message}`);
            }
            return { ok: false, error: code };
        } finally {
            clearTimeout(timer);
            if (this.#inFlight.get(requestId) === controller) {
                this.#inFlight.delete(requestId);
            }
        }
    }

    /**
     * Cancels one request.
     *
     * @param {string} requestId The id it was asked with.
     */
    cancel(requestId) {
        const controller = this.#inFlight.get(requestId);
        if (controller) {
            controller.abort(new CompanionError('cancelled', 'cancelled'));
        }
    }

    /** Cancels every request (a new message, "forget everything", quitting). */
    cancelAll() {
        for (const requestId of [...this.#inFlight.keys()]) {
            this.cancel(requestId);
        }
    }

    // Counts a request against the caps, or refuses it when one is reached.
    #spendRequest() {
        const now = this.#now();
        while (this.#sentAt.length && this.#sentAt[0] <= now - DAY_MS) {
            this.#sentAt.shift();
        }
        const lastMinute = this.#sentAt.filter((time) => time > now - MINUTE_MS).length;
        if (lastMinute >= this.#limits.perMinute || this.#sentAt.length >= this.#limits.perDay) {
            throw new CompanionError('budget', `request cap reached (${lastMinute} this minute, `
                    + `${this.#sentAt.length} today)`);
        }
        this.#sentAt.push(now);
    }

    #requireProvider() {
        const values = this.#settings.values;
        if (values.companionMind === 'anthropic') {
            if (!this.#credentials.isAvailable()) {
                throw new CompanionError('no-store', 'no system credential store for the API key');
            }
            if (!this.#credentials.hasKey('anthropic')) {
                throw new CompanionError('no-key', 'no Anthropic API key saved');
            }
        }
        const apiKey = values.companionMind === 'anthropic' ? this.#credentials.getKey('anthropic') : '';
        if (values.companionMind === 'anthropic' && !apiKey) {
            throw new CompanionError('no-key', 'the saved Anthropic API key could not be read');
        }
        const provider = this.#createProvider(apiKey);
        if (!provider) {
            throw new CompanionError('off', 'no language model is chosen');
        }
        if (needsConsent(provider) && !hasConsent(values, provider.destination)) {
            throw new CompanionError('consent', `sending chats to ${provider.destination} was not agreed to`);
        }
        return provider;
    }

    #createProvider(apiKey) {
        const values = this.#settings.values;
        if (values.companionMind === 'anthropic') {
            return createAnthropicProvider({ model: values.anthropicModel, apiKey, fetch: this.#fetch,
                ...(this.#anthropicBaseUrl ? { baseUrl: this.#anthropicBaseUrl } : {}) });
        }
        if (values.companionMind === 'ollama') {
            return createOllamaProvider({ model: values.ollamaModel, baseUrl: values.ollamaUrl, fetch: this.#fetch });
        }
        return null;
    }
}

module.exports = { CompanionService };
