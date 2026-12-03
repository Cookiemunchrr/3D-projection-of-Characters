// API keys for cloud providers, encrypted with the operating system's
// credential store through Electron's safeStorage (Keychain on macOS, DPAPI on
// Windows, the Secret Service / KWallet on Linux). When no real store is
// available the key is refused with an explicit error: it is never written in
// plain text, and Linux's "basic_text" fallback (a fixed, built-in password)
// does not count as a store.
const { readJsonFile, writeJsonFile } = require('./json-file.cjs');

const MAX_BYTES = 16 * 1024;
const MAX_KEY_LENGTH = 400;
const KEY_PATTERN = /^[\x21-\x7e]+$/; // printable ASCII, no spaces: what API keys look like
const PLAIN_TEXT_BACKEND = 'basic_text';

/**
 * An error the user should see as is: no credential store, or a bad key.
 */
class CredentialError extends Error {
    /**
     * Creates the error.
     *
     * @param {string} code 'unavailable' or 'invalid'.
     * @param {string} message What went wrong, for the user.
     */
    constructor(code, message) {
        super(message);
        this.name = 'CredentialError';
        this.code = code;
    }
}

/**
 * Keeps provider API keys, encrypted, in one small JSON file.
 */
class CredentialStore {
    /**
     * Creates a store backed by `file`.
     *
     * @param {{file: string, safeStorage: Electron.SafeStorage, platform?: string}} parts Where the encrypted
     *         keys live, Electron's safeStorage (injectable for tests) and the platform name.
     */
    constructor({ file, safeStorage, platform = process.platform }) {
        this.#file = file;
        this.#safeStorage = safeStorage;
        this.#platform = platform;
    }

    #file;
    #safeStorage;
    #platform;

    /**
     * Returns whether keys can be stored safely on this machine.
     *
     * @return {boolean} True when an OS credential store encrypts them.
     */
    isAvailable() {
        const safeStorage = this.#safeStorage;
        if (!safeStorage || !safeStorage.isEncryptionAvailable()) {
            return false;
        }
        if (this.#platform === 'linux' && typeof safeStorage.getSelectedStorageBackend === 'function') {
            return safeStorage.getSelectedStorageBackend() !== PLAIN_TEXT_BACKEND;
        }
        return true;
    }

    /**
     * Encrypts and saves the key for `provider`.
     *
     * @param {string} provider Provider id ('anthropic').
     * @param {string} key The API key.
     * @throws {CredentialError} When there is no credential store, the key looks wrong or it could not be saved.
     */
    setKey(provider, key) {
        const trimmed = typeof key === 'string' ? key.trim() : '';
        if (!trimmed || trimmed.length > MAX_KEY_LENGTH || !KEY_PATTERN.test(trimmed)) {
            throw new CredentialError('invalid', 'That does not look like an API key.');
        }
        this.#requireStore();
        const encrypted = this.#safeStorage.encryptString(trimmed).toString('base64');
        const keys = this.#readAll();
        keys[provider] = encrypted;
        if (!writeJsonFile(this.#file, keys, MAX_BYTES)) {
            throw new CredentialError('unavailable', 'The key could not be saved.');
        }
    }

    /**
     * Returns the key for `provider`, or null when none is saved or it cannot be decrypted.
     *
     * @param {string} provider Provider id.
     * @return {string | null} The key.
     * @throws {CredentialError} When there is no credential store.
     */
    getKey(provider) {
        const encrypted = this.#readAll()[provider];
        if (typeof encrypted !== 'string') {
            return null;
        }
        this.#requireStore();
        try {
            return this.#safeStorage.decryptString(Buffer.from(encrypted, 'base64'));
        } catch {
            return null; // made on another machine or by another user: ask for it again
        }
    }

    /**
     * Returns whether a key is saved for `provider` (without decrypting it).
     *
     * @param {string} provider Provider id.
     * @return {boolean} True when saved.
     */
    hasKey(provider) {
        return typeof this.#readAll()[provider] === 'string';
    }

    /**
     * Deletes the key for `provider`.
     *
     * @param {string} provider Provider id.
     */
    removeKey(provider) {
        const keys = this.#readAll();
        if (Object.hasOwn(keys, provider)) {
            delete keys[provider];
            writeJsonFile(this.#file, keys, MAX_BYTES);
        }
    }

    #requireStore() {
        if (!this.isAvailable()) {
            throw new CredentialError('unavailable',
                    'No system credential store is available, so the key cannot be kept safely. '
                    + 'On Linux, install and unlock a keyring (GNOME Keyring or KWallet).');
        }
    }

    #readAll() {
        const saved = readJsonFile(this.#file, MAX_BYTES);
        if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
            return {};
        }
        return Object.fromEntries(Object.entries(saved).filter(([, value]) => typeof value === 'string'));
    }
}

module.exports = { CredentialStore, CredentialError };
