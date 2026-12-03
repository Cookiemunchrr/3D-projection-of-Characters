// User settings, persisted as JSON in the app's user-data folder. Only known
// settings of the right type survive loading; anything else in the file (a
// hand-added key, a value of the wrong type) is dropped or reset to its
// default, and only the public ones ever reach the renderer.
const {
    COMPANION_MINDS, DEFAULT_SETTINGS, FRAME_RATES, PRIVATE_SETTING_KEYS, SIZES,
} = require('../shared/pet-config.cjs');
const { isConsentList } = require('./companion-consent.cjs');
const { readJsonFile, writeJsonFile } = require('./json-file.cjs');

const SAVE_DELAY_MS = 1000;
const MAX_BYTES = 64 * 1024;
const MAX_PATH_LENGTH = 4096;
const MAX_SHORTCUT_LENGTH = 100;
const MIN_ZOOM = 0.3;
const MAX_ZOOM = 3;
const MAX_HALF_WIDTH = 2;
const MAX_COORDINATE = 100000;
const MAX_URL_LENGTH = 200;
const MODEL_NAME_PATTERN = /^[\w.:/-]{1,100}$/; // provider model ids: 'llama3.2:3b', 'claude-opus-5-5'
/** Settings the renderer may see: every known setting except the private ones (paths, window position). */
const PUBLIC_SETTING_KEYS = Object.freeze(Object.keys(DEFAULT_SETTINGS)
        .filter((key) => !PRIVATE_SETTING_KEYS.includes(key)));

const isFiniteIn = (value, min, max) => typeof value === 'number' && Number.isFinite(value) && value >= min
        && value <= max;

/**
 * Returns whether `value` is a short http(s) URL with no credentials in it.
 *
 * @param {unknown} value Any value.
 * @return {boolean} True when usable as a server address.
 */
function isHttpUrl(value) {
    if (typeof value !== 'string' || value.length > MAX_URL_LENGTH) {
        return false;
    }
    try {
        const url = new URL(value);
        return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password;
    } catch {
        return false;
    }
}

const isPathOrNull = (value) => value === null || (typeof value === 'string' && value.length <= MAX_PATH_LENGTH);

/** Whether a value is valid for each setting; a setting without a rule is a boolean. */
const VALIDATORS = Object.freeze({
    size: (value) => typeof value === 'string' && Object.hasOwn(SIZES, value),
    fps: (value) => FRAME_RATES.some(([, fps]) => fps === value),
    zoom: (value) => isFiniteIn(value, MIN_ZOOM, MAX_ZOOM),
    modelPath: isPathOrNull,
    motionPath: isPathOrNull,
    modelHalfWidth: (value) => isFiniteIn(value, 0, MAX_HALF_WIDTH),
    position: (value) => value === null || (Boolean(value) && typeof value === 'object'
            && isFiniteIn(value.x, -MAX_COORDINATE, MAX_COORDINATE)
            && isFiniteIn(value.y, -MAX_COORDINATE, MAX_COORDINATE)),
    chatShortcut: (value) => typeof value === 'string' && value.length <= MAX_SHORTCUT_LENGTH,
    companionMind: (value) => typeof value === 'string' && Object.hasOwn(COMPANION_MINDS, value),
    ollamaUrl: isHttpUrl,
    ollamaModel: (value) => typeof value === 'string' && MODEL_NAME_PATTERN.test(value),
    anthropicModel: (value) => typeof value === 'string' && MODEL_NAME_PATTERN.test(value),
    remoteConsents: isConsentList,
});

/**
 * Returns whether `value` is acceptable for the setting `key`.
 *
 * @param {string} key A key of DEFAULT_SETTINGS.
 * @param {unknown} value Candidate value.
 * @return {boolean} True when valid.
 */
function isValidSetting(key, value) {
    const validate = VALIDATORS[key] || ((candidate) => typeof candidate === 'boolean');
    return validate(value);
}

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
        const saved = readJsonFile(this.#file, MAX_BYTES);
        const stored = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
        if (stored.lowPower === true) {
            stored.fps = 30; // setting from before the frame-rate menu
        }
        const values = {};
        for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
            const value = isValidSetting(key, stored[key]) ? stored[key] : fallback;
            values[key] = Array.isArray(value) ? [...value] : value; // never share the defaults' arrays
        }
        if (values.position) {
            values.position = { x: Math.round(values.position.x), y: Math.round(values.position.y) };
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
        writeJsonFile(this.#file, this.values, MAX_BYTES);
    }

    /**
     * Returns the settings the renderer may see: the public keys only (no
     * paths, window position or anything else that found its way in).
     *
     * @return {object} Public settings.
     */
    toPublic() {
        return Object.fromEntries(PUBLIC_SETTING_KEYS.map((key) => [key, this.values[key]]));
    }
}

module.exports = { SettingsStore, isValidSetting };
