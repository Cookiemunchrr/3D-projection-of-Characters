// Typed "forget everything" (review-fix round 2, P1.3): the agent carries it
// out itself, before any mind or prompt is involved, so it works with every
// mind — the offline rules, a language model through the host, and the real
// main-process service in front of a fake provider. Each case checks the
// outstanding request is cancelled, a late reply brings nothing back, queued
// lines are never said, the cleared memory is saved at once and survives a
// reload, and no provider sees the request. Mocked providers only.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, beforeEach, describe, it } from 'node:test';
import { Agent } from '../../src/renderer/agent/agent.js';
import { RemoteMind } from '../../src/renderer/agent/minds/remote-mind.js';
import { ScriptedMind } from '../../src/renderer/agent/minds/scripted-mind.js';
import { startFakeProvider } from '../support/fake-provider-server.mjs';

const require = createRequire(import.meta.url);
const { CompanionService } = require('../../electron/companion-service.cjs');

const MOVES = ['wave', 'nod', 'shrug', 'think'];
const MEANING_MOVES = { greet: ['wave'], agree: ['nod'], unsure: ['shrug'], think: ['think'], happy: ['nod'] };
const REQUESTS = ['forget everything', 'Please FORGET ALL of it', 'can you forget about me?'];

function createBody() {
    const body = {
        calls: [],
        isSayFree: true,
        meanings: Object.keys(MEANING_MOVES),
        canAct: () => true,
        canSay: () => body.isSayFree,
        interrupt: () => {},
        say: (text) => body.calls.push(['say', text]) > 0,
        act: (move) => body.calls.push(['act', move]) && 1,
        isMove: (name) => MOVES.includes(name),
        findMoves: (meaning) => MEANING_MOVES[meaning] || [],
        listMoves: () => MOVES,
        showThinking: () => {},
        hush: () => body.calls.push(['hush']),
    };
    return body;
}

function createStore() {
    const store = { saved: null, saves: 0 };
    store.load = async () => store.saved && structuredClone(store.saved);
    store.save = (data) => {
        store.saves += 1;
        store.saved = JSON.parse(JSON.stringify(data));
    };
    return store;
}

const speak = (situation) => situation;

function createAgent(mind, store = createStore()) {
    const body = createBody();
    const clock = { time: 1000 };
    const agent = new Agent({ body, store, speak, mind, now: () => clock.time, random: () => 0 });
    const runFrames = () => {
        for (let i = 0; i < 4; i += 1) {
            clock.time += 2000;
            agent.update(0.016, { isAsleep: false, isQuiet: true });
        }
    };
    const said = () => body.calls.filter(([kind]) => kind === 'say').map(([, text]) => text);
    return { agent, body, store, runFrames, said };
}

// A host whose replies the test releases by hand.
function createDeferredHost() {
    const host = { requests: [], cancelled: [], pending: [] };
    host.ask = (request) => {
        host.requests.push(request);
        return new Promise((resolve) => host.pending.push(resolve));
    };
    host.cancel = (requestId) => host.cancelled.push(requestId);
    return host;
}

// What every case checks once she has been asked to forget.
async function assertForgotten({ agent, store, said, runFrames }, message) {
    runFrames();
    assert.deepEqual(said().slice(-1), ['chatForgot'], `${message}: she says so herself`);
    assert.deepEqual(agent.memory.listFacts(), [], `${message}: no facts left`);
    assert.ok(!agent.memory.listRecentEpisodes(50).some((episode) => /forget/i.test(episode.text || '')),
            `${message}: the request itself is not remembered`);
    assert.deepEqual(store.saved.memory.facts, {}, `${message}: the cleared memory is saved at once`);
    const reloaded = createAgent(new ScriptedMind({ random: () => 0 }), store).agent;
    await reloaded.load();
    assert.deepEqual(reloaded.memory.listFacts(), [], `${message}: nothing comes back after a reload`);
}

describe('typed "forget everything"', () => {
    it('scriptedMind_forgetsQueuedLinesAndSaves', async () => {
        for (const request of REQUESTS) {
            const parts = createAgent(new ScriptedMind({ random: () => 0 }));
            await parts.agent.handleMessage('my name is Zora');
            parts.body.isSayFree = false; // her greeting waits for the bubble
            parts.runFrames();
            await parts.agent.handleMessage(request);
            parts.body.isSayFree = true;
            await assertForgotten(parts, request);
            assert.ok(!parts.said().some((line) => line.includes('chatNiceToMeet')), 'the queued line is dropped');
        }
    });

    it('mindIsNeverAsked', async () => {
        const mind = { name: 'spy', calls: 0, respond() {
            this.calls += 1;
            return [];
        }, react: () => [] };
        const parts = createAgent(mind);
        parts.agent.memory.setFact('name', 'Zora', 1);
        await parts.agent.handleMessage('forget everything');
        assert.equal(mind.calls, 0, 'no mind sees the request');
        await assertForgotten(parts, 'spy mind');
    });

    it('remoteMind_cancelsOutstandingRequestAndDropsLateReply', async () => {
        const host = createDeferredHost();
        const parts = createAgent(new RemoteMind({ ask: host.ask, cancel: host.cancel }));
        parts.agent.memory.setFact('city', 'Lisbon', 1);
        const outstanding = parts.agent.handleMessage('my name is Zora');
        await parts.agent.handleMessage('forget everything');
        assert.equal(host.requests.length, 1, 'the request to forget never goes to the host');
        assert.deepEqual(host.cancelled, [host.requests[0].requestId], 'the outstanding request is cancelled');
        host.pending[0]({ ok: true, intents: [{ type: 'remember', key: 'name', value: 'Zora' },
            { type: 'say', text: 'Hi Zora!' }] });
        assert.deepEqual(await outstanding, [], 'the late reply is dropped');
        await assertForgotten(parts, 'remote mind');
        assert.ok(!parts.said().includes('Hi Zora!'));
    });
});

describe('typed "forget everything" through the main-process service (fake provider)', () => {
    let server;

    before(async () => {
        server = await startFakeProvider();
    });

    after(() => server.close());

    beforeEach(() => {
        server.requests.length = 0;
        server.respondWith();
    });

    it('noProviderCall_andInFlightRequestCancelled', async () => {
        const settings = { values: { companionMind: 'ollama', ollamaUrl: server.url, ollamaModel: 'llama3.2',
            anthropicModel: 'claude-opus-5-5', remoteConsents: [`ollama ${server.url}`] } };
        const credentials = { isAvailable: () => false, hasKey: () => false, getKey: () => null };
        const service = new CompanionService({ settings, credentials });
        const host = { ask: (request) => service.ask(structuredClone(request)), cancel: (id) => service.cancel(id) };
        const parts = createAgent(new RemoteMind(host));
        server.respondWith({ text: '{"say": "Hi Zora!", "remember": [{"key": "name", "value": "Zora"}]}',
            delayMs: 300 });
        const outstanding = parts.agent.handleMessage('my name is Zora');
        await new Promise((resolve) => setTimeout(resolve, 50)); // the request is at the provider now
        assert.equal(service.pendingCount, 1);
        await parts.agent.handleMessage('forget everything');
        assert.deepEqual(await outstanding, []);
        assert.equal(service.pendingCount, 0, 'the service stopped the request in flight');
        await new Promise((resolve) => setTimeout(resolve, 400)); // past the provider's late answer
        assert.equal(server.requests.length, 1, 'only the earlier message reached the provider');
        assert.ok(!JSON.stringify(server.requests).includes('forget'), 'the request to forget was never sent');
        await assertForgotten(parts, 'service');
        assert.equal(parts.agent.memory.getFact('name'), undefined);
    });
});
