// Regression tests for what is read from and written to disk: broken or hostile
// saves must not stop her from starting, writes are atomic and never crash the
// main process, and only known settings ever reach the renderer.
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { Agent } from '../../src/renderer/agent/agent.js';

const require = createRequire(import.meta.url);
const { AgentStore, sanitizeAgentData } = require('../../electron/agent-store.cjs');
const { SettingsStore } = require('../../electron/settings-store.cjs');

const folders = [];
async function freshFolder() {
    const folder = await mkdtemp(join(tmpdir(), 'pet-persist-'));
    folders.push(folder);
    return folder;
}
after(async () => {
    await Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true })));
});

function createAgent(saved) {
    const body = {
        meanings: [], canAct: () => true, say() {}, act: () => 0, hush() {}, isMove: () => false,
        findMoves: () => [], listMoves: () => [], showThinking() {},
    };
    const store = { load: async () => saved, save() {} };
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

    it('load_storeThrows_startsFresh', async () => {
        const agent = createAgent(null);
        await assert.doesNotReject(agent.load());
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

    it('flush_writesAtomically', async () => {
        const folder = await freshFolder();
        const store = new SettingsStore(join(folder, 'settings.json'));
        store.values.chatter = false;
        store.flush();
        assert.deepEqual(await readdir(folder), ['settings.json']);
        assert.equal(JSON.parse(await readFile(join(folder, 'settings.json'), 'utf8')).chatter, false);
    });
});
