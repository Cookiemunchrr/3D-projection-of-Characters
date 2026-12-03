// API keys go to the OS credential store through safeStorage (review-fix P3):
// encrypted on disk, refused with an explicit error when there is no store,
// and never written in plain text. safeStorage is faked; no real keychain,
// keyring or key is touched.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const { CredentialStore, CredentialError } = require('../../electron/credential-store.cjs');

const SENTINEL_KEY = 'sk-test-SENTINEL-not-a-real-key-0001';

/**
 * Returns a stand-in for Electron's safeStorage that "encrypts" by reversing
 * and tagging the text, so the test can tell stored text from plain text.
 *
 * @param {{isAvailable?: boolean, backend?: string}} [options] Whether encryption works, and the Linux backend.
 * @return {object} The fake.
 */
function createFakeSafeStorage({ isAvailable = true, backend = 'gnome_libsecret' } = {}) {
    return {
        isEncryptionAvailable: () => isAvailable,
        getSelectedStorageBackend: () => backend,
        encryptString: (text) => Buffer.from(`ENC:${[...text].reverse().join('')}`),
        decryptString: (buffer) => {
            const text = buffer.toString();
            if (!text.startsWith('ENC:')) {
                throw new Error('cannot decrypt');
            }
            return [...text.slice(4)].reverse().join('');
        },
    };
}

let folder;
let file;

beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'pet-credentials-'));
    file = join(folder, 'credentials.json');
});

afterEach(() => rm(folder, { recursive: true, force: true }));

describe('CredentialStore', () => {
    it('setKey_storeAvailable_savesEncryptedAndReadsBack', async () => {
        const store = new CredentialStore({ file, safeStorage: createFakeSafeStorage(), platform: 'darwin' });
        store.setKey('anthropic', `  ${SENTINEL_KEY}\n`);
        const onDisk = await readFile(file, 'utf8');
        assert.ok(!onDisk.includes(SENTINEL_KEY), 'the key is not on disk in plain text');
        assert.equal(store.hasKey('anthropic'), true);
        assert.equal(store.getKey('anthropic'), SENTINEL_KEY);
    });

    it('setKey_noStore_failsExplicitlyAndWritesNothing', () => {
        const store = new CredentialStore({ file, safeStorage: createFakeSafeStorage({ isAvailable: false }) });
        assert.throws(() => store.setKey('anthropic', SENTINEL_KEY),
                (error) => error instanceof CredentialError && error.code === 'unavailable');
        assert.equal(existsSync(file), false);
    });

    it('setKey_linuxPlainTextBackend_isRefused', () => {
        const store = new CredentialStore({ file, safeStorage: createFakeSafeStorage({ backend: 'basic_text' }),
            platform: 'linux' });
        assert.equal(store.isAvailable(), false);
        assert.throws(() => store.setKey('anthropic', SENTINEL_KEY), CredentialError);
        assert.equal(existsSync(file), false);
    });

    it('setKey_noElectronSafeStorage_isRefused', () => {
        const store = new CredentialStore({ file, safeStorage: null });
        assert.throws(() => store.setKey('anthropic', SENTINEL_KEY), CredentialError);
    });

    it('setKey_somethingThatIsNotAKey_isRefused', () => {
        const store = new CredentialStore({ file, safeStorage: createFakeSafeStorage() });
        for (const bad of ['', '   ', 'has spaces in it', 'x'.repeat(500), 42]) {
            assert.throws(() => store.setKey('anthropic', bad),
                    (error) => error instanceof CredentialError && error.code === 'invalid');
        }
    });

    it('getKey_keyFromAnotherMachine_returnsNull', async () => {
        const store = new CredentialStore({ file, safeStorage: createFakeSafeStorage() });
        store.setKey('anthropic', SENTINEL_KEY);
        const other = new CredentialStore({ file, safeStorage: { ...createFakeSafeStorage(),
            decryptString: () => {
                throw new Error('wrong machine');
            } } });
        assert.equal(other.getKey('anthropic'), null);
    });

    it('removeKey_forgetsIt', () => {
        const store = new CredentialStore({ file, safeStorage: createFakeSafeStorage() });
        store.setKey('anthropic', SENTINEL_KEY);
        store.removeKey('anthropic');
        assert.equal(store.hasKey('anthropic'), false);
        assert.equal(store.getKey('anthropic'), null);
    });
});
