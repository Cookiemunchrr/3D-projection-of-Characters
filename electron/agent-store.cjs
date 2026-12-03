// The agent's memory and feelings on disk: agent.json in the user-data folder,
// a plain file the user can open, read and delete (see docs/AGENT_DESIGN.md).
// Whatever is read or written is first reduced to the known, bounded shape
// (sanitizeAgentData), so a damaged or hand-edited file cannot stop her from
// starting and the renderer cannot store anything else in it.
const fs = require('node:fs');
const { AGENT_SAVE_VERSION, FACT_SOURCES, MEMORY_LIMITS } = require('../shared/pet-config.cjs');
const { readJsonFile, writeJsonFile } = require('./json-file.cjs');

const MAX_BYTES = 512 * 1024; // the bounded shape is far smaller; anything bigger is not agent data
const FEELINGS = Object.freeze(['mood', 'energy', 'boredom', 'affinity']);

/**
 * Returns whether `value` is a plain object (not null, not an array).
 *
 * @param {unknown} value Any value.
 * @return {boolean} True for plain objects.
 */
function isPlainObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Returns `value` as a string cut to `maxLength`, or '' when it is not a string.
 *
 * @param {unknown} value Any value.
 * @param {number} maxLength Longest result.
 * @return {string} Text.
 */
function boundedText(value, maxLength) {
    return typeof value === 'string' ? value.slice(0, maxLength) : '';
}

/**
 * Returns agent data reduced to its known shape and limits: feelings in 0..1,
 * at most MEMORY_LIMITS episodes and facts with bounded text. Unknown fields
 * are dropped.
 *
 * @param {unknown} data Agent data from the renderer or the file.
 * @return {{version: number, state: object, memory: {episodes: object[], facts: object}} | null} Clean data,
 *         or null when it is not agent data of the supported version.
 */
function sanitizeAgentData(data) {
    if (!isPlainObject(data) || data.version !== AGENT_SAVE_VERSION) {
        return null;
    }
    const state = {};
    for (const key of FEELINGS) {
        const value = isPlainObject(data.state) ? data.state[key] : undefined;
        if (typeof value === 'number' && Number.isFinite(value)) {
            state[key] = Math.min(1, Math.max(0, value));
        }
    }
    const memory = isPlainObject(data.memory) ? data.memory : {};
    const episodes = (Array.isArray(memory.episodes) ? memory.episodes : [])
            .filter((episode) => isPlainObject(episode) && typeof episode.kind === 'string')
            .slice(-MEMORY_LIMITS.episodes)
            .map((episode) => ({
                kind: boundedText(episode.kind, MEMORY_LIMITS.keyLength),
                text: boundedText(episode.text, MEMORY_LIMITS.textLength),
                at: Number.isFinite(episode.at) ? episode.at : 0,
            }));
    const facts = {};
    const factEntries = isPlainObject(memory.facts) ? Object.entries(memory.facts) : [];
    for (const [key, fact] of factEntries.slice(0, MEMORY_LIMITS.facts)) {
        if (isPlainObject(fact) && key.length <= MEMORY_LIMITS.keyLength) {
            facts[key] = { value: boundedText(fact.value, MEMORY_LIMITS.textLength),
                at: Number.isFinite(fact.at) ? fact.at : 0,
                source: FACT_SOURCES.includes(fact.source) ? fact.source : 'unknown' };
        }
    }
    return { version: AGENT_SAVE_VERSION, state, memory: { episodes, facts } };
}

/**
 * Reads and writes agent.json.
 */
class AgentStore {
    /**
     * Creates a store backed by `file`.
     *
     * @param {string} file Path of agent.json.
     */
    constructor(file) {
        /** Where the memory lives (shown from the menu). */
        this.file = file;
    }

    /**
     * Returns the saved data in its known shape, or null when there is none or
     * it is unreadable, too large or of another version.
     *
     * @return {object | null} Saved agent data.
     */
    load() {
        return sanitizeAgentData(readJsonFile(this.file, MAX_BYTES));
    }

    /**
     * Saves agent data from the renderer, reduced to its known shape, atomically.
     *
     * @param {unknown} data Agent data.
     * @return {boolean} Whether it was written.
     */
    save(data) {
        let clean = null;
        try {
            clean = sanitizeAgentData(data);
        } catch (error) {
            console.warn('[pet] agent memory could not be read for saving:', error.message);
        }
        return clean ? writeJsonFile(this.file, clean, MAX_BYTES) : false;
    }

    /** Deletes the file (the renderer also resets what it holds). */
    clear() {
        try {
            fs.rmSync(this.file, { force: true });
        } catch (error) {
            console.warn('[pet] could not delete agent memory:', error.message);
        }
    }
}

module.exports = { AgentStore, sanitizeAgentData };
