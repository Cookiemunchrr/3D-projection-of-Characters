// What she remembers: a capped log of recent episodes (what happened, what was
// said) and facts about the user. Plain data, saved locally through the host;
// the user can open and clear it.
import petConfig from '../../../shared/pet-config.cjs';

const LIMITS = petConfig.MEMORY_LIMITS;
const FACT_SOURCES = petConfig.FACT_SOURCES;
const sourceOf = (value) => (FACT_SOURCES.includes(value) ? value : 'unknown');
const { episodes: MAX_EPISODES, facts: MAX_FACTS, textLength: MAX_TEXT_LENGTH, keyLength: MAX_KEY_LENGTH } = LIMITS;

/**
 * Returns `text` trimmed and cut to the maximum stored length.
 *
 * @param {unknown} text Any value.
 * @return {string} Safe text.
 */
function cleanText(text) {
    return String(text ?? '').trim().slice(0, MAX_TEXT_LENGTH);
}

/**
 * Returns a fact key normalized to lower-case words joined by '-'.
 *
 * @param {unknown} key Any value.
 * @return {string} The key ('' when nothing usable is left).
 */
export function normalizeFactKey(key) {
    return String(key ?? '')
            .toLowerCase()
            .replace(/[^\p{L}\p{N}]+/gu, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, MAX_KEY_LENGTH);
}

/**
 * Episodes and facts, with limits so the file never grows without bound.
 */
export class MemoryStore {
    /**
     * Creates a store, optionally restored from saved data.
     *
     * @param {{episodes?: object[], facts?: Record<string, {value: string, at: number}>}} saved Saved data.
     */
    constructor(saved = {}) {
        saved = saved && typeof saved === 'object' ? saved : {}; // a broken save starts empty
        if (Array.isArray(saved.episodes)) {
            this.#episodes = saved.episodes
                    .filter((episode) => episode && typeof episode.kind === 'string')
                    .slice(-MAX_EPISODES)
                    .map((episode) => ({
                        kind: episode.kind,
                        text: cleanText(episode.text),
                        at: Number(episode.at) || 0,
                    }));
        }
        if (saved.facts && typeof saved.facts === 'object' && !Array.isArray(saved.facts)) {
            for (const [key, fact] of Object.entries(saved.facts).slice(0, MAX_FACTS)) {
                if (fact && normalizeFactKey(key)) {
                    this.#facts.set(normalizeFactKey(key), { value: cleanText(fact.value), at: Number(fact.at) || 0,
                        source: sourceOf(fact.source) });
                }
            }
        }
    }

    #episodes = [];
    #facts = new Map();

    /**
     * Adds an episode, dropping the oldest past the limit.
     *
     * @param {{kind: string, text?: string, at: number}} episode What happened: an event type, 'heard' or 'said'.
     */
    recordEpisode({ kind, text = '', at }) {
        this.#episodes.push({ kind, text: cleanText(text), at });
        if (this.#episodes.length > MAX_EPISODES) {
            this.#episodes.splice(0, this.#episodes.length - MAX_EPISODES);
        }
    }

    /**
     * Returns the most recent episodes, oldest first.
     *
     * @param {number} count How many.
     * @return {{kind: string, text: string, at: number}[]} Copies of the episodes.
     */
    listRecentEpisodes(count = 20) {
        return this.#episodes.slice(-count).map((episode) => ({ ...episode }));
    }

    /**
     * Stores a fact, replacing an older value under the same key.
     *
     * @param {string} key What it is about ("name", "favorite-game" …).
     * @param {string} value The fact.
     * @param {number} at When it was learned (ms).
     * @param {string} [source] Who wrote it down: a key of FACT_SOURCES ('unknown' when left out).
     * @return {boolean} False when the key is empty or the store is full of other facts.
     */
    setFact(key, value, at, source = 'unknown') {
        const normalized = normalizeFactKey(key);
        if (!normalized || (!this.#facts.has(normalized) && this.#facts.size >= MAX_FACTS)) {
            return false;
        }
        this.#facts.set(normalized, { value: cleanText(value), at, source: sourceOf(source) });
        return true;
    }

    /**
     * Returns a fact's value, or undefined.
     *
     * @param {string} key Fact key.
     * @return {string | undefined} The value.
     */
    getFact(key) {
        const fact = this.#facts.get(normalizeFactKey(key));
        return fact ? fact.value : undefined;
    }

    /**
     * Removes a fact.
     *
     * @param {string} key Fact key.
     * @return {boolean} Whether there was one.
     */
    forgetFact(key) {
        return this.#facts.delete(normalizeFactKey(key));
    }

    /**
     * Returns every fact, oldest first.
     *
     * @return {{key: string, value: string, at: number, source: string}[]} The facts.
     */
    listFacts() {
        return [...this.#facts].map(([key, fact]) => ({ key, ...fact })).sort((a, b) => a.at - b.at);
    }

    /** Forgets everything. */
    clear() {
        this.#episodes = [];
        this.#facts.clear();
    }

    /**
     * Returns the data to save.
     *
     * @return {{episodes: object[], facts: object}} Plain data.
     */
    toJSON() {
        return { episodes: this.#episodes.map((episode) => ({ ...episode })), facts: Object.fromEntries(this.#facts) };
    }
}
