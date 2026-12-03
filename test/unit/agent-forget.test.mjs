// Regression tests for "forget everything": nothing she was told may come back
// afterwards — not from a reply still waiting for her body, not from a mind
// that answers after the reset, and not from the saved file.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Agent } from '../../src/renderer/agent/agent.js';

const MOVES = ['wave', 'nod', 'shrug', 'think', 'bow'];
const MEANING_MOVES = { greet: ['wave'], agree: ['nod'], unsure: ['shrug'], think: ['think'], happy: ['nod'] };

function createBody() {
    return {
        calls: [],
        isFree: true,
        isHushed: 0,
        meanings: Object.keys(MEANING_MOVES),
        canAct() {
            return this.isFree;
        },
        say(text) {
            this.calls.push(['say', text]);
            return true;
        },
        canSay: () => true,
        interrupt: () => {},
        act(move) {
            this.calls.push(['act', move]);
            return 1;
        },
        hush() {
            this.isHushed += 1;
        },
        isMove: (name) => MOVES.includes(name),
        findMoves: (meaning) => MEANING_MOVES[meaning] || [],
        listMoves: () => MOVES,
        showThinking: () => {},
    };
}

function createStore(saved = null) {
    const store = { saved };
    store.load = async () => store.saved;
    store.save = (data) => {
        store.saved = JSON.parse(JSON.stringify(data));
    };
    return store;
}

const speak = (situation, values = {}) => [situation,
    ...Object.entries(values).map(([key, value]) => `${key}=${value}`)].join('|');

function createAgent({ store = createStore(), mind } = {}) {
    const body = createBody();
    const clock = { time: 1000 };
    const agent = new Agent({ body, store, speak, mind, now: () => clock.time, random: () => 0 });
    const runFrames = (count = 5) => {
        for (let i = 0; i < count; i += 1) {
            clock.time += 2000;
            agent.update(0.016, { isAsleep: false, isQuiet: true });
        }
    };
    return { agent, body, store, runFrames };
}

// Everything she said or stored, as one string to search.
function everything({ agent, body, store }) {
    return JSON.stringify([body.calls, agent.memory.toJSON(), store.saved]);
}

// A mind whose replies the test releases by hand.
function createDeferredMind() {
    const pending = [];
    return {
        pending,
        name: 'deferred',
        respond: () => new Promise((resolve) => pending.push(resolve)),
        react: () => [],
    };
}

describe('forgetting everything', () => {
    it('forgetByChat_replyWaitingForBody_isNeverSpokenOrStored', async () => {
        const created = createAgent();
        created.body.isFree = false; // dragged: the greeting's wave, and the line behind it, must wait
        await created.agent.handleMessage('my name is Zora');
        await created.agent.handleMessage('please forget everything');
        created.body.isFree = true;
        created.runFrames();
        created.agent.flush();
        assert.ok(!everything(created).includes('Zora'), everything(created));
        assert.ok(created.body.calls.some(([, text]) => text === 'chatForgot'));
    });

    it('forgetByMenu_replyWaitingForBody_isNeverSpokenOrStored', async () => {
        const created = createAgent();
        created.body.isFree = false;
        await created.agent.handleMessage('my name is Zora');
        created.agent.reset();
        created.body.isFree = true;
        created.runFrames();
        created.agent.flush();
        assert.ok(!everything(created).includes('Zora'), everything(created));
    });

    it('forget_lineOnScreen_isTakenDown', async () => {
        const created = createAgent();
        await created.agent.handleMessage('my name is Zora');
        created.runFrames(1);
        created.agent.reset();
        assert.ok(created.body.isHushed > 0);
    });

    it('reset_mindAnswersLate_answerIsIgnored', async () => {
        const mind = createDeferredMind();
        const created = createAgent({ mind });
        const reply = created.agent.handleMessage('my name is Zora');
        created.agent.reset();
        mind.pending[0]([{ type: 'remember', key: 'name', value: 'Zora' }, { type: 'say', text: 'Hi Zora' }]);
        assert.deepEqual(await reply, []);
        created.runFrames();
        created.agent.flush();
        assert.ok(!everything(created).includes('Zora'), everything(created));
    });

    it('forgetByChat_earlierMessageAnsweredLate_answerIsIgnored', async () => {
        const mind = createDeferredMind();
        const created = createAgent({ mind });
        const first = created.agent.handleMessage('my name is Zora');
        const second = created.agent.handleMessage('forget everything');
        mind.pending[1]([{ type: 'forget', key: '*' }, { type: 'say', text: 'All gone.' }]);
        await second;
        mind.pending[0]([{ type: 'remember', key: 'name', value: 'Zora' }, { type: 'say', text: 'Hi Zora' }]);
        assert.deepEqual(await first, []);
        created.runFrames();
        created.agent.flush();
        assert.ok(!everything(created).includes('Zora'), everything(created));
    });

    it('forget_thenRestart_forgottenFactsStayGone', async () => {
        const first = createAgent();
        await first.agent.handleMessage('my name is Zora');
        await first.agent.handleMessage('my favorite color is teal');
        first.agent.flush();
        await first.agent.handleMessage('forget everything');
        // saved at once: no flush, as if the app were closed right away
        const second = createAgent({ store: createStore(first.store.saved) });
        await second.agent.load();
        assert.equal(second.agent.memory.listFacts().length, 0);
        assert.ok(!JSON.stringify(second.agent.toJSON()).match(/Zora|teal/));
    });

    it('forget_thenNewMessage_worksNormally', async () => {
        const created = createAgent();
        await created.agent.handleMessage('my name is Zora');
        created.agent.reset();
        await created.agent.handleMessage('call me Ines');
        created.runFrames();
        assert.equal(created.agent.memory.getFact('name'), 'Ines');
        assert.ok(created.body.calls.some(([, text]) => text === 'chatNiceToMeet|name=Ines'));
    });
});
