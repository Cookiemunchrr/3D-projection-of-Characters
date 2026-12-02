// User settings, persisted as JSON in the app's user-data folder.
const fs = require('node:fs');
const path = require('node:path');
const { DEFAULT_SETTINGS, FRAME_RATES, PRIVATE_SETTING_KEYS, SIZES } = require('../shared/pet-config.cjs');

const SAVE_DELAY_MS = 1000;

/**
 * Loads, validates and (debounced) saves the settings.
 */
class SettingsStore {
    /**
     * Creates a store backed by `file` and loads it.
     *
     * @param {string} file Path of settings.json.
     */
    constructor(file) {
        this.#file = file;
        /** The live settings object; change it, then call save(). */
        this.values = this.#load();
    }

    #file;
    #saveTimer = null;

    #load() {
        let values;
        try {
            values = { ...DEFAULT_SETTINGS, ...JSON.parse(fs.readFileSync(this.#file, 'utf8')) };
        } catch {
            values = { ...DEFAULT_SETTINGS };
        }
        if (!SIZES[values.size]) {
            values.size = DEFAULT_SETTINGS.size;
        }
        if (values.lowPower) {
            values.fps = 30; // setting from before the frame-rate menu
        }
        delete values.lowPower;
        if (!FRAME_RATES.some(([, fps]) => fps === values.fps)) {
            values.fps = DEFAULT_SETTINGS.fps;
        }
        if (typeof values.chatShortcut !== 'string') {
            values.chatShortcut = DEFAULT_SETTINGS.chatShortcut;
        }
        return values;
    }

    /** Saves soon (changes in quick succession are written once). */
    save() {
        clearTimeout(this.#saveTimer);
        this.#saveTimer = setTimeout(() => this.#write(), SAVE_DELAY_MS);
    }

    /** Saves now (on quit). */
    flush() {
        clearTimeout(this.#saveTimer);
        this.#write();
    }

    #write() {
        try {
            fs.mkdirSync(path.dirname(this.#file), { recursive: true });
            fs.writeFileSync(this.#file, JSON.stringify(this.values, null, 2));
        } catch (error) {
            console.warn('[pet] could not save settings:', error.message);
        }
    }

    /**
     * Returns the settings the renderer may see (no paths or window position).
     *
     * @return {object} Public settings.
     */
    toPublic() {
        const publicValues = { ...this.values };
        for (const key of PRIVATE_SETTING_KEYS) {
            delete publicValues[key];
        }
        return publicValues;
    }
}

module.exports = { SettingsStore };
