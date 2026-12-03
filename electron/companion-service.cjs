// The main-process side of her language-model mind: one request at a time
// (a new one cancels the old), a timeout, cancellation from the renderer, and
// the rules on where a chat may go — nothing leaves this machine unless the
// user chose a provider and, for a remote one, agreed to send chats there.
const {
    CompanionError, buildPrompt, createAnthropicProvider, createOllamaProvider, parseReply, sanitizeContext,
} = require('./companion-providers.cjs');

const DEFAULT_TIMEOUT_MS = 30000;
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
     *         anthropicBaseUrl?: string}} parts The settings (which provider, consent), the key store, and for
     *         tests the fetch function, the timeout and the Anthropic API address.
     */
    constructor({ settings, credentials, fetch = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS,
        anthropicBaseUrl = undefined }) {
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

    /** How many requests are running (at most one once the next starts). */
    get pendingCount() {
        return this.#inFlight.size;
    }

    /**
     * Returns whether the chosen provider sends chats off this machine.
     *
     * @return {boolean} True for a cloud provider or an Ollama server elsewhere.
     */
    isRemote() {
        const provider = this.#createProvider('');
        return Boolean(provider && provider.isRemote);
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
        this.cancelAll(); // only the newest message gets an answer
        const controller = new AbortController();
        this.#inFlight.set(requestId, controller);
        const timer = setTimeout(() => controller.abort(new CompanionError('timeout', 'the provider took too long')),
                this.#timeoutMs);
        try {
            const provider = this.#requireProvider();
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
            this.#inFlight.delete(requestId);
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
        if (provider.isRemote && values.cloudConsent !== true) {
            throw new CompanionError('consent', 'sending chats off this machine was not agreed to');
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
