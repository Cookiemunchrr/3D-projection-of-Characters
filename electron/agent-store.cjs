// The agent's memory and feelings on disk: agent.json in the user-data folder,
// a plain file the user can open, read and delete (see docs/AGENT_DESIGN.md).
const fs = require('node:fs');
const path = require('node:path');

const MAX_BYTES = 512 * 1024; // refuse to write anything bigger: the renderer caps memory well below this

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
     * Returns the saved data, or null when there is none or it is unreadable.
     *
     * @return {object | null} Saved agent data.
     */
    load() {
        try {
            return JSON.parse(fs.readFileSync(this.file, 'utf8'));
        } catch {
            return null;
        }
    }

    /**
     * Saves data from the renderer, if it is a plain object of sane size.
     *
     * @param {unknown} data Agent data.
     * @return {boolean} Whether it was written.
     */
    save(data) {
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
            return false;
        }
        const text = JSON.stringify(data, null, 2);
        if (text.length > MAX_BYTES) {
            console.warn('[pet] agent memory too large to save; ignored');
            return false;
        }
        try {
            fs.mkdirSync(path.dirname(this.file), { recursive: true });
            fs.writeFileSync(this.file, text);
            return true;
        } catch (error) {
            console.warn('[pet] could not save agent memory:', error.message);
            return false;
        }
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

module.exports = { AgentStore };
