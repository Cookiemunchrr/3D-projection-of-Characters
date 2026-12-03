// Regression tests for what is read from and written to disk: broken or hostile
// saves must not stop her from starting, writes are atomic and never crash the
// main process, and only known settings ever reach the renderer.
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, describe, it, mock } from 'node:test';
import { Agent } from '../../src/renderer/agent/agent.js';

const require = createRequire(import.meta.url);
const { AgentStore, sanitizeAgentData } = require('../../electron/agent-store.cjs');
const { SettingsStore } = require('../../electron/settings-store.cjs');
const { readJsonFile, writeJsonFile } = require('../../electron/json-file.cjs');
const fs = require('node:fs'); // the same module object json-file.cjs uses, so failures can be injected

const folders = [];
async function freshFolder() {
    const folder = await mkdtemp(join(tmpdir(), 'pet-persist-'));
    folders.push(folder);
    return folder;
}
after(async () => {
    await Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true })));
});

function createAgent(saved, { load = async () => saved } = {}) {
    const body = {
        meanings: [], canAct: () => true, say: () => true, canSay: () => true, interrupt() {}, act: () => 0,
        hush() {}, isMove: () => false, findMoves: () => [], listMoves: () => [], showThinking() {},
    };
    const store = { load, save() {} };
    return new Agent({ body, store, speak: (situation) => situation });
}

describe('agent save (renderer side)', () => {
    it('load_nullStateAndMemory_startsFresh', async () => {
        const agent = createAgent({ version: 1, state: null, memory: null });
        await agent.load();
        assert.equal(agent.memory.listFacts().length, 0);
        assert.ok(agent.state.mood >= 0 && agent.state.mood <= 1);
    });

    it('load_wrongTypes_keepsValuesSaneAndBounded', async () => {
        const agent = createAgent({
            version: 1,
            state: { mood: 'happy', energy: 7, boredom: null, affinity: -3 },
            memory: { episodes: 'not a list', facts: [1, 2, 3] },
        });
        await agent.load();
        const { mood, energy, boredom, affinity } = agent.state.toJSON();
        for (const value of [mood, energy, boredom, affinity]) {
            assert.ok(Number.isFinite(value) && value >= 0 && value <= 1, String(value));
        }
        assert.deepEqual(agent.memory.listRecentEpisodes(), []);
    });

    it('load_storeRejects_startsFresh', async () => {
        let loads = 0;
        const agent = createAgent(null, { load: async () => {
            loads += 1;
            throw new Error('disk on fire');
        } });
        const warn = mock.method(console, 'warn', () => {});
        await assert.doesNotReject(agent.load());
        warn.mock.restore();
        assert.equal(loads, 1, 'the failing loader really ran');
        assert.equal(warn.mock.callCount(), 1, 'and its failure was reported');
        assert.equal(agent.memory.listFacts().length, 0);
    });

    it('load_storeThrowsSynchronously_startsFresh', async () => {
        const agent = createAgent(null, { load: () => {
            throw new Error('no store at all');
        } });
        const warn = mock.method(console, 'warn', () => {});
        await assert.doesNotReject(agent.load());
        warn.mock.restore();
        assert.equal(agent.memory.listFacts().length, 0);
    });
});

describe('AgentStore (main process)', () => {
    it('load_invalidJson_returnsNull', async () => {
        const file = join(await freshFolder(), 'agent.json');
        await writeFile(file, '{ "version": 1, ');
        assert.equal(new AgentStore(file).load(), null);
    });

    it('load_unsupportedVersionOrShape_returnsNull', async () => {
        const folder = await freshFolder();
        for (const [index, data] of [{ version: 99 }, [1, 2], 'text', 42, null].entries()) {
            const file = join(folder, `agent-${index}.json`);
            await writeFile(file, JSON.stringify(data));
            assert.equal(new AgentStore(file).load(), null, JSON.stringify(data));
        }
    });

    it('load_nullNestedState_returnsUsableData', async () => {
        const file = join(await freshFolder(), 'agent.json');
        await writeFile(file, JSON.stringify({ version: 1, state: null, memory: null }));
        assert.deepEqual(new AgentStore(file).load(), { version: 1, state: {}, memory: { episodes: [], facts: {} } });
    });

    it('load_oversizedFile_returnsNull', async () => {
        const file = join(await freshFolder(), 'agent.json');
        await writeFile(file, JSON.stringify({ version: 1, padding: 'x'.repeat(600 * 1024) }));
        assert.equal(new AgentStore(file).load(), null);
    });

    it('sanitize_boundsEverything', () => {
        const data = sanitizeAgentData({
            version: 1,
            state: { mood: 9, energy: 'x', extra: 'dropped' },
            memory: {
                episodes: Array.from({ length: 900 }, (_, i) => ({ kind: 'heard', text: 'y'.repeat(9000), at: i })),
                facts: Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`k${i}`, { value: 'v', at: i }])),
            },
            apiKey: 'PET-KEY-SENTINEL',
        });
        assert.equal(data.state.mood, 1);
        assert.equal(data.state.energy, undefined);
        assert.equal(data.state.extra, undefined);
        assert.ok(data.memory.episodes.length <= 200);
        assert.ok(data.memory.episodes.every((episode) => episode.text.length <= 500));
        assert.ok(Object.keys(data.memory.facts).length <= 100);
        assert.ok(!JSON.stringify(data).includes('PET-KEY-SENTINEL'));
    });

    it('save_cyclicOrInvalidData_returnsFalseWithoutThrowing', async () => {
        const store = new AgentStore(join(await freshFolder(), 'agent.json'));
        const cyclic = { version: 1, memory: {} };
        cyclic.memory.self = cyclic;
        assert.doesNotThrow(() => store.save(cyclic));
        assert.equal(store.save('text'), false);
        assert.equal(store.save({ version: 1, state: { mood: 1n } }), true); // a BigInt is dropped, not fatal
    });

    it('save_writesAtomicallyAndLeavesNoTemporaryFile', async () => {
        const folder = await freshFolder();
        const store = new AgentStore(join(folder, 'agent.json'));
        assert.equal(store.save({ version: 1, state: { mood: 0.5 }, memory: { episodes: [], facts: {} } }), true);
        assert.deepEqual(await readdir(folder), ['agent.json']);
        assert.equal(JSON.parse(await readFile(join(folder, 'agent.json'), 'utf8')).state.mood, 0.5);
    });
});

describe('fact provenance', () => {
    it('facts_keepWhoWroteThem_throughSaveAndLoad', async () => {
        const agent = createAgent(null);
        await agent.load();
        await agent.handleMessage('my name is Zora');
        const [fact] = agent.memory.listFacts();
        assert.equal(fact.source, 'rules', 'the offline rules copied it from the user\'s words');
        const saved = sanitizeAgentData(agent.toJSON());
        assert.equal(saved.memory.facts.name.source, 'rules');
        const forged = sanitizeAgentData({ version: 1, memory: { facts: { a: { value: 'x', at: 1, source: 'system' },
            b: { value: 'y', at: 2 } } } });
        assert.equal(forged.memory.facts.a.source, 'unknown', 'only known sources survive');
        assert.equal(forged.memory.facts.b.source, 'unknown', 'older saves have no source');
    });
});

describe('json-file (failure injection)', () => {
    afterEach(() => mock.restoreAll());

    async function savedOnce() {
        const folder = await freshFolder();
        const file = join(folder, 'data.json');
        assert.equal(writeJsonFile(file, { version: 'old' }, 1024), true);
        mock.method(console, 'warn', () => {});
        return { folder, file };
    }

    it('write_goesToATemporaryFileThenRenamesIt', async () => {
        const { file } = await savedOnce();
        const written = [];
        const write = fs.writeFileSync;
        mock.method(fs, 'writeFileSync', (target, ...rest) => {
            written.push(target);
            return write(target, ...rest);
        });
        assert.equal(writeJsonFile(file, { version: 'new' }, 1024), true);
        assert.equal(written.length, 1);
        assert.notEqual(written[0], file, 'the real file is never written in place');
        assert.equal(readJsonFile(file, 1024).version, 'new');
    });

    it('write_renameFails_previousFileIsKeptAndTemporaryRemoved', async () => {
        const { folder, file } = await savedOnce();
        mock.method(fs, 'renameSync', () => {
            throw Object.assign(new Error('EXDEV: crash between write and rename'), { code: 'EXDEV' });
        });
        assert.equal(writeJsonFile(file, { version: 'new' }, 1024), false);
        assert.equal(readJsonFile(file, 1024).version, 'old', 'a direct write would have replaced it');
        assert.deepEqual(await readdir(folder), ['data.json']);
    });

    it('write_writeFails_previousFileIsKept', async () => {
        const { folder, file } = await savedOnce();
        mock.method(fs, 'writeFileSync', () => {
            throw Object.assign(new Error('ENOSPC: disk full'), { code: 'ENOSPC' });
        });
        assert.equal(writeJsonFile(file, { version: 'new' }, 1024), false);
        assert.equal(readJsonFile(file, 1024).version, 'old');
        assert.deepEqual(await readdir(folder), ['data.json']);
    });

    it('write_renameAndCleanupFail_neverThrows', async () => {
        const { file } = await savedOnce();
        mock.method(fs, 'renameSync', () => {
            throw new Error('EPERM: rename');
        });
        mock.method(fs, 'rmSync', () => {
            throw new Error('EPERM: remove');
        });
        let result;
        assert.doesNotThrow(() => {
            result = writeJsonFile(file, { version: 'new' }, 1024);
        });
        assert.equal(result, false);
        mock.restoreAll();
        assert.equal(readJsonFile(file, 1024).version, 'old');
    });

    it('write_limitCountsUtf8Bytes_likeTheReader', async () => {
        const folder = await freshFolder();
        const file = join(folder, 'wide.json');
        const data = { name: '狼'.repeat(100) }; // 100 characters, 300 bytes
        const text = JSON.stringify(data, null, 2);
        const bytes = Buffer.byteLength(text);
        assert.ok(text.length < bytes);
        mock.method(console, 'warn', () => {});
        assert.equal(writeJsonFile(file, data, text.length), false, 'over the limit in bytes, under it in characters');
        assert.equal(writeJsonFile(file, data, bytes), true);
        assert.deepEqual(readJsonFile(file, bytes), data, 'what may be written may be read back');
    });
});

describe('SettingsStore (main process)', () => {
    it('toPublic_unknownKeys_neverReachTheRenderer', async () => {
        const file = join(await freshFolder(), 'settings.json');
        await writeFile(file, JSON.stringify({ apiKey: 'PET-KEY-SENTINEL', chatter: false, modelPath: '/x.pmx' }));
        const store = new SettingsStore(file);
        const publicSettings = JSON.stringify(store.toPublic());
        assert.ok(!publicSettings.includes('PET-KEY-SENTINEL'));
        assert.ok(!publicSettings.includes('/x.pmx'));
        assert.equal(store.toPublic().chatter, false);
    });

    it('load_wrongTypesOrInvalidJson_fallsBackToDefaults', async () => {
        const folder = await freshFolder();
        const typed = join(folder, 'typed.json');
        await writeFile(typed, JSON.stringify({ wander: 'yes', zoom: 'big', size: 'gigantic', position: 'left',
            chatShortcut: 7, modelPath: 42 }));
        const values = new SettingsStore(typed).values;
        assert.equal(values.wander, true);
        assert.equal(values.zoom, 1);
        assert.equal(values.size, 'medium');
        assert.equal(values.position, null);
        assert.equal(typeof values.chatShortcut, 'string');
        assert.equal(values.modelPath, null);
        const broken = join(folder, 'broken.json');
        await writeFile(broken, '{');
        assert.equal(new SettingsStore(broken).values.size, 'medium');
    });

    it('load_oldCloudConsent_isDroppedNotCarriedOver', async () => {
        const file = join(await freshFolder(), 'settings.json');
        await writeFile(file, JSON.stringify({ companionMind: 'anthropic', cloudConsent: true }));
        const store = new SettingsStore(file);
        assert.deepEqual(store.values.remoteConsents, [], 'the old switch gives no agreement to any destination');
        assert.equal(Object.hasOwn(store.values, 'cloudConsent'), false);
        store.flush();
        assert.equal(Object.hasOwn(JSON.parse(await readFile(file, 'utf8')), 'cloudConsent'), false);
        assert.equal(Object.hasOwn(store.toPublic(), 'remoteConsents'), false, 'agreements stay in the main process');
    });

    it('load_badRemoteConsents_fallsBackToNone', async () => {
        const folder = await freshFolder();
        const cases = [true, 'ollama http://127.0.0.1:11434', ['*'], ['ollama file:///etc'],
            Array.from({ length: 21 }, (unused, i) => `ollama http://127.0.0.1:${i + 1}`)];
        for (const [index, remoteConsents] of cases.entries()) {
            const file = join(folder, `case-${index}.json`);
            await writeFile(file, JSON.stringify({ remoteConsents }));
            assert.deepEqual(new SettingsStore(file).values.remoteConsents, [], JSON.stringify(remoteConsents));
        }
        const good = join(folder, 'good.json');
        await writeFile(good, JSON.stringify({ remoteConsents: ['anthropic https://api.anthropic.com'] }));
        assert.deepEqual(new SettingsStore(good).values.remoteConsents, ['anthropic https://api.anthropic.com']);
    });

    it('flush_writesAtomically', async () => {
        const folder = await freshFolder();
        const store = new SettingsStore(join(folder, 'settings.json'));
        store.values.chatter = false;
        store.flush();
        assert.deepEqual(await readdir(folder), ['settings.json']);
        assert.equal(JSON.parse(await readFile(join(folder, 'settings.json'), 'utf8')).chatter, false);
    });
});
