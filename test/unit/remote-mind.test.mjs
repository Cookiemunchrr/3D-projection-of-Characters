// Her language-model mind in the renderer (review-fix P3): the request
// lifecycle — a serializable context, cancellation when a newer message or
// "forget everything" comes first, no stale replies, the thinking look while
// she waits — and the whole flow through the real main-process service to a
// fake provider server. Mocked providers only.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, afterEach, before, describe, it, mock } from 'node:test';
import { Agent } from '../../src/renderer/agent/agent.js';
import { RemoteMind } from '../../src/renderer/agent/minds/remote-mind.js';
import { startFakeProvider } from '../support/fake-provider-server.mjs';

const require = createRequire(import.meta.url);
const { CompanionService } = require('../../electron/companion-service.cjs');

const MOVES = ['wave', 'nod', 'shrug', 'think'];
const MEANING_MOVES = { greet: ['wave'], agree: ['nod'], unsure: ['shrug'], think: ['think'] };

function createBody() {
    const calls = [];
    return {
        calls,
        thinking: [],
        meanings: Object.keys(MEANING_MOVES),
        canAct: () => true,
        canSay: () => true,
        interrupt: () => {},
        say: (text) => calls.push(['say', text]) > 0,
        act: (move) => {
            calls.push(['act', move]);
            return 1;
        },
        isMove: (name) => MOVES.includes(name),
        findMoves: (meaning) => MEANING_MOVES[meaning] || [],
        listMoves: () => MOVES,
        showThinking(isThinking) {
            this.thinking.push(isThinking);
        },
        hush: () => {},
    };
}

const speak = (situation) => situation;

// A host whose companion replies the test releases by hand.
function createDeferredHost() {
    const host = { requests: [], cancelled: [], pending: [] };
    host.ask = (request) => {
        host.requests.push(request);
        return new Promise((resolve) => host.pending.push(resolve));
    };
    host.cancel = (requestId) => host.cancelled.push(requestId);
    return host;
}

function createAgent(host) {
    const body = createBody();
    const clock = { time: 1000 };
    const mind = new RemoteMind({ ask: host.ask, cancel: host.cancel });
    const store = { load: async () => null, save: () => {} };
    const agent = new Agent({ body, store, speak, mind, now: () => clock.time, random: () => 0 });
    const runFrames = () => {
        for (let i = 0; i < 4; i += 1) {
            clock.time += 2000;
            agent.update(0.016, { isAsleep: false, isQuiet: true });
        }
    };
    const said = () => body.calls.filter(([kind]) => kind === 'say').map(([, text]) => text);
    return { agent, body, runFrames, said };
}

afterEach(() => mock.timers.reset());

describe('RemoteMind with the Agent', () => {
    it('handleMessage_sendsPlainDataOnly', async () => {
        const host = createDeferredHost();
        const { agent } = createAgent(host);
        const replied = agent.handleMessage('hello');
        const [request] = host.requests;
        assert.equal(request.message, 'hello');
        assert.match(request.requestId, /^[\w-]{1,64}$/);
        assert.deepEqual(structuredClone(request.context), request.context, 'survives structured cloning');
        assert.deepEqual(JSON.parse(JSON.stringify(request.context)), request.context, 'and JSON');
        assert.deepEqual(Object.keys(request.context).sort(), ['character', 'facts', 'feelings', 'meanings', 'moves',
            'recent']);
        assert.deepEqual(request.context.meanings, Object.keys(MEANING_MOVES));
        host.pending[0]({ ok: true, intents: [{ type: 'say', text: 'Hi!' }] });
        await replied;
    });

    it('newMessage_cancelsTheOlderRequestAndDropsItsReply', async () => {
        const host = createDeferredHost();
        const { agent, runFrames, said } = createAgent(host);
        const first = agent.handleMessage('first');
        const second = agent.handleMessage('second');
        assert.deepEqual(host.cancelled, [host.requests[0].requestId], 'the host is told to stop the older one');
        host.pending[1]({ ok: true, intents: [{ type: 'say', text: 'Answer to second.' }] });
        host.pending[0]({ ok: true, intents: [{ type: 'say', text: 'Answer to first.' }] });
        assert.deepEqual(await first, []);
        await second;
        runFrames();
        assert.deepEqual(said(), ['Answer to second.']);
    });

    it('forget_whileWaiting_cancelsAndNothingComesBack', async () => {
        const host = createDeferredHost();
        const { agent, runFrames, said } = createAgent(host);
        const replied = agent.handleMessage('my name is Zora');
        agent.reset();
        assert.equal(host.cancelled.length, 1);
        host.pending[0]({ ok: true, intents: [{ type: 'remember', key: 'name', value: 'Zora' },
            { type: 'say', text: 'Hi Zora' }] });
        assert.deepEqual(await replied, []);
        runFrames();
        assert.deepEqual(said(), []);
        assert.equal(agent.memory.getFact('name'), undefined);
    });

    // Mocked body: this checks what the Agent asks of its Body. That the real Body and Bubble then take the
    // "thinking" line down is checked in speech-lifecycle.test.mjs.
    it('slowReply_showsThinkingThenClearsIt', async () => {
        mock.timers.enable({ apis: ['setTimeout'] });
        const host = createDeferredHost();
        const { agent, body } = createAgent(host);
        const replied = agent.handleMessage('think hard');
        mock.timers.tick(400);
        assert.equal(agent.isThinking, true);
        host.pending[0]({ ok: true, intents: [{ type: 'say', text: 'Done.' }] });
        await replied;
        assert.equal(agent.isThinking, false);
        assert.deepEqual(body.thinking, [true, false]);
    });

    it('newMessage_whileOlderIsThinking_staysThinkingUntilTheNewReply', async () => {
        mock.timers.enable({ apis: ['setTimeout'] });
        const host = createDeferredHost();
        const { agent } = createAgent(host);
        const first = agent.handleMessage('first');
        mock.timers.tick(400);
        const second = agent.handleMessage('second');
        host.pending[0]({ ok: false, error: 'cancelled' });
        await first;
        assert.equal(agent.isThinking, true, 'the older reply ending does not end the thinking look');
        host.pending[1]({ ok: true, intents: [{ type: 'say', text: 'ok' }] });
        await second;
        assert.equal(agent.isThinking, false);
    });

    it('hostErrors_sheSaysWhy', async () => {
        const cases = [['consent', 'chatMindConsent'], ['no-key', 'chatMindKey'], ['timeout', 'chatMindSlow'],
            ['unreachable', 'chatMindUnreachable'], ['bad-reply', 'chatMindConfused']];
        for (const [error, line] of cases) {
            const host = createDeferredHost();
            const { agent, runFrames, said } = createAgent(host);
            const replied = agent.handleMessage('hello');
            host.pending[0]({ ok: false, error });
            await replied;
            runFrames();
            assert.deepEqual(said(), [line], error);
        }
    });

    it('hostSaysCancelled_nothingIsSaid', async () => {
        const host = createDeferredHost();
        const { agent, runFrames, said } = createAgent(host);
        const replied = agent.handleMessage('hello');
        host.pending[0]({ ok: false, error: 'cancelled' });
        assert.deepEqual(await replied, []);
        runFrames();
        assert.deepEqual(said(), []);
    });
});

describe('companion flow through the main-process service (fake provider)', () => {
    let server;

    before(async () => {
        server = await startFakeProvider();
    });

    after(() => server.close());

    it('chat_agreedOllama_sheAnswersRemembersAndMoves', async () => {
        const settings = { values: { companionMind: 'ollama', ollamaUrl: server.url, ollamaModel: 'llama3.2',
            anthropicModel: 'claude-opus-5-5', remoteConsents: [`ollama ${server.url}`] } };
        const credentials = { isAvailable: () => false, hasKey: () => false, getKey: () => null };
        const service = new CompanionService({ settings, credentials });
        const host = { ask: (request) => service.ask(structuredClone(request)), cancel: (id) => service.cancel(id) };
        const { agent, body, runFrames, said } = createAgent(host);
        server.respondWith({ text: '{"say": "Pistachio? Excellent taste.", "express": "agree", '
                + '"remember": [{"key": "favorite ice cream", "value": "pistachio"}], "act": "not-a-move"}' });
        await agent.handleMessage('my favorite ice cream is pistachio');
        runFrames();
        assert.deepEqual(said(), ['Pistachio? Excellent taste.']);
        assert.deepEqual(body.calls[0], ['act', 'nod'], 'body language by meaning');
        assert.ok(!body.calls.some(([, move]) => move === 'not-a-move'), 'unknown moves are dropped');
        assert.equal(agent.memory.getFact('favorite-ice-cream'), 'pistachio');
        assert.equal(agent.memory.listFacts().find((fact) => fact.key === 'favorite-ice-cream').source, 'model',
                'a fact the model wrote is marked as the model\'s');
        const request = server.requests.at(-1);
        assert.equal(request.body.messages.at(-1).content, 'my favorite ice cream is pistachio');
    });
});
