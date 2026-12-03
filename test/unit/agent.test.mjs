// Unit tests for the Agent and the ScriptedMind, with a fake body and store.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Agent } from '../../src/renderer/agent/agent.js';
import { AGENT_EVENTS } from '../../src/renderer/agent/event-bus.js';
import { ScriptedMind } from '../../src/renderer/agent/minds/scripted-mind.js';

const MOVES = ['wave', 'nod', 'shrug', 'think', 'dance', 'sit', 'sleep', 'spin', 'bow', 'laugh', 'stretch'];
const MEANING_MOVES = {
    greet: ['wave'], agree: ['nod'], unsure: ['shrug'], think: ['think'], happy: ['laugh'], thanks: ['bow'],
    goodbye: ['bow'], tired: ['stretch'], dismiss: ['shrug'], neutral: ['nod'], bored: ['sit'], curious: ['think'],
};
const MINUTE_MS = 60 * 1000;

function createFakeBody() {
    const calls = [];
    return {
        calls,
        isFree: true,
        meanings: Object.keys(MEANING_MOVES),
        canAct() {
            return this.isFree;
        },
        say: (text) => calls.push(['say', text]) > 0,
        canSay: () => true,
        interrupt: () => {},
        act: (move) => {
            calls.push(['act', move]);
            return 1;
        },
        isMove: (name) => MOVES.includes(name),
        findMoves: (meaning) => MEANING_MOVES[meaning] || [],
        listMoves: () => MOVES,
        showThinking: () => {},
        hush: () => calls.push(['hush']),
    };
}

function createFakeStore(saved = null) {
    const store = { saved, writes: 0 };
    store.load = async () => store.saved;
    store.save = (data) => {
        store.saved = JSON.parse(JSON.stringify(data));
        store.writes += 1;
    };
    return store;
}

// Lines in the form "key|value=…" so tests can see which line was chosen.
function speak(situation, values = {}) {
    return [situation, ...Object.entries(values).map(([key, value]) => `${key}=${value}`)].join('|');
}

function createAgent(store = createFakeStore()) {
    const body = createFakeBody();
    const clock = { time: 1000 };
    const agent = new Agent({ body, store, speak, now: () => clock.time, random: () => 0 });
    // lets queued moves play out: advances the clock and updates a few times
    const settle = () => {
        for (let i = 0; i < 5; i += 1) {
            clock.time += 2000;
            agent.update(0.016, { isAsleep: false });
        }
    };
    return { agent, body, store, clock, settle };
}

// Leaves her alone for `minutes` (boredom held high) and returns the lines she said meanwhile.
function ignoreFor(created, minutes, situation = { isAsleep: false }) {
    const { agent, body, clock } = created;
    const saidBefore = body.calls.filter(([kind]) => kind === 'say').length;
    for (let minute = 0; minute < minutes; minute += 1) {
        clock.time += MINUTE_MS;
        agent.state.boredom = 0.9;
        agent.update(0.016, situation);
    }
    return body.calls.filter(([kind]) => kind === 'say').slice(saidBefore).map(([, text]) => text);
}

describe('Agent with ScriptedMind', () => {
    it('handleMessage_name_remembersAndGreets', async () => {
        const { agent, body } = createAgent();
        await agent.handleMessage('Hi! My name is sam.');
        agent.update(0.016, { isAsleep: false });
        assert.equal(agent.memory.getFact('name'), 'Sam');
        assert.deepEqual(body.calls[0], ['act', 'wave']);
        assert.deepEqual(body.calls[1], ['say', 'chatNiceToMeet|name=Sam']);
        agent.flush();
    });

    it('handleMessage_afterName_greetsByName', async () => {
        const { agent, body, settle } = createAgent();
        await agent.handleMessage('call me Alex');
        settle();
        await agent.handleMessage('hello');
        settle();
        assert.ok(body.calls.some(([kind, text]) => kind === 'say' && text === 'chatHello|name=, Alex'));
        agent.flush();
    });

    it('handleMessage_remember_storesNote', async () => {
        const { agent } = createAgent();
        await agent.handleMessage('Remember that my exam is on Friday.');
        assert.equal(agent.memory.getFact('note 1'), 'my exam is on Friday');
        agent.flush();
    });

    it('handleMessage_forgetEverything_clearsFacts', async () => {
        const { agent } = createAgent();
        await agent.handleMessage('my name is Kim');
        await agent.handleMessage('please forget everything');
        assert.equal(agent.memory.listFacts().length, 0);
        agent.flush();
    });

    it('handleMessage_moveRequest_actsOnlyWhenAsked', async () => {
        const mind = new ScriptedMind();
        const context = { facts: [], moves: MOVES, feelings: {}, speak };
        const asked = await mind.respond('can you dance?', context);
        const notAsked = await mind.respond('I think I will go to sleep early tonight after dinner', context);
        assert.deepEqual(asked[0], { type: 'act', move: 'dance' });
        assert.ok(!notAsked.some((intent) => intent.type === 'act'));
    });

    it('handleMessage_unknown_answersUnsure', async () => {
        const { agent, body } = createAgent();
        await agent.handleMessage('What is the derivative of x squared?');
        agent.update(0.016, { isAsleep: false });
        assert.deepEqual(body.calls, [['act', 'shrug'], ['say', 'chatUnknown']]);
        agent.flush();
    });

    it('handleMessage_howAreYou_followsFeelings', async () => {
        const { agent, body } = createAgent();
        agent.state.energy = 0.05;
        await agent.handleMessage('how are you?');
        agent.update(0.016, { isAsleep: false });
        assert.ok(body.calls.some(([, text]) => text === 'chatFeelSleepy'));
        agent.flush();
    });

    it('handleMessage_mindThrows_fallsBackToUnsure', async () => {
        const { agent, body } = createAgent();
        agent.mind = { name: 'broken', respond: async () => {
            throw new Error('offline');
        }, react: () => [] };
        await agent.handleMessage('hello?');
        agent.update(0.016, { isAsleep: false });
        assert.deepEqual(body.calls, [['act', 'shrug'], ['say', 'chatUnknown']]);
        agent.flush();
    });

    it('events_petted_improveMoodAndArePersisted', async () => {
        const { agent, store } = createAgent();
        const before = agent.state.mood;
        agent.bus.emit(AGENT_EVENTS.PETTED);
        assert.ok(agent.state.mood > before);
        agent.flush();
        assert.ok(store.saved.state.mood > before);
    });

    it('load_savedData_restoresMemoryAndFeelings', async () => {
        const first = createAgent();
        await first.agent.handleMessage('my name is Rio');
        first.agent.state.affinity = 0.9;
        first.agent.flush();
        const second = createAgent(createFakeStore(first.store.saved));
        await second.agent.load();
        assert.equal(second.agent.memory.getFact('name'), 'Rio');
        assert.equal(second.agent.state.affinity, 0.9);
    });

    it('update_ignoredLong_speaksUpOnce', () => {
        const created = createAgent();
        assert.deepEqual(ignoreFor(created, 9), []);
        assert.deepEqual(ignoreFor(created, 1), ['chatBored|name=']);
        assert.ok(created.body.calls.some(([kind, move]) => kind === 'act' && move === 'sit'));
        assert.deepEqual(ignoreFor(created, 5), []);
        created.agent.flush();
    });

    it('update_stillIgnored_waitsLongerEachTime', () => {
        const created = createAgent();
        ignoreFor(created, 10);
        assert.equal(ignoreFor(created, 19).length, 0); // the second gap is 20 minutes
        assert.equal(ignoreFor(created, 1).length, 1);
        assert.equal(ignoreFor(created, 39).length, 0); // then 40
        assert.equal(ignoreFor(created, 1).length, 1);
        created.agent.flush();
    });

    it('update_attention_resetsTheGap', () => {
        const created = createAgent();
        ignoreFor(created, 10);
        created.agent.bus.emit(AGENT_EVENTS.CLICKED);
        assert.equal(ignoreFor(created, 9).length, 0);
        assert.equal(ignoreFor(created, 1).length, 1);
        created.agent.flush();
    });

    it('update_asleepQuietOrBusy_staysSilent', () => {
        const created = createAgent();
        assert.equal(ignoreFor(created, 30, { isAsleep: true }).length, 0);
        assert.equal(ignoreFor(created, 30, { isAsleep: false, isQuiet: true }).length, 0);
        created.body.isFree = false;
        assert.equal(ignoreFor(created, 30).length, 0);
        created.body.isFree = true;
        assert.equal(ignoreFor(created, 1).length, 1);
        created.agent.flush();
    });

    it('update_boredWithName_usesIt', async () => {
        const created = createAgent();
        await created.agent.handleMessage('call me Alex');
        assert.deepEqual(ignoreFor(created, 10), ['chatBored|name=, Alex']);
        created.agent.flush();
    });

    // Review-fix P2.8: told in chat, saved, reloaded, then brought up when bored —
    // the whole path, so the key the memory stores is the key the mind looks for.
    it('favorite_toldInChatThenReloaded_broughtUpWhenBored', async () => {
        const first = createAgent();
        await first.agent.handleMessage('my favorite ice cream is pistachio');
        first.agent.flush();
        const second = createAgent(createFakeStore(first.store.saved));
        await second.agent.load();
        assert.deepEqual(ignoreFor(second, 10), ['chatBoredFavorite|topic=ice cream|value=pistachio']);
        second.agent.flush();
    });

    it('react_boredKnowingAFavorite_bringsItUp', () => {
        const mind = new ScriptedMind({ random: () => 0 });
        const context = {
            facts: [{ key: 'favorite-food', value: 'pizza' }], moves: MOVES, feelings: { energy: 'awake' }, speak,
        };
        const intents = mind.react({ type: AGENT_EVENTS.BORED }, context);
        assert.deepEqual(intents, [
            { type: 'express', meaning: 'curious' },
            { type: 'say', text: 'chatBoredFavorite|topic=food|value=pizza' },
        ]);
    });

    it('react_boredButSleepy_onlyStretches', () => {
        const mind = new ScriptedMind();
        const context = { facts: [], moves: MOVES, feelings: { energy: 'sleepy' }, speak };
        assert.deepEqual(mind.react({ type: AGENT_EVENTS.BORED }, context), [{ type: 'express', meaning: 'tired' }]);
        assert.deepEqual(mind.react({ type: AGENT_EVENTS.CLICKED }, context), []);
    });

    it('load_unknownVersion_startsFresh', async () => {
        const { agent } = createAgent(createFakeStore({ version: 99, memory: { facts: { name: { value: 'X' } } } }));
        await agent.load();
        assert.equal(agent.memory.getFact('name'), undefined);
    });
});
