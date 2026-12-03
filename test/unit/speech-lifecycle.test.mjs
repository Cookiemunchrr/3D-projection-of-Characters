// Speech lifecycle (review-fix P2.7): lines from a reply are shown one at a
// time (backpressure), a new message interrupts the rest of an old reply,
// other chatter cannot cover a reply line, an older reply that arrives late
// is dropped, and memory records only lines that really reached the screen.
// Runs the real Agent, agent body adapter and Bubble against a fake DOM
// element, a fake brain and one clock.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { Agent } from '../../src/renderer/agent/agent.js';
import { createAgentBody } from '../../src/renderer/app/agent-body.js';
import { Bubble } from '../../src/renderer/speech/bubble.js';

const LONG_ENOUGH_MS = 7000; // longer than any bubble stays up

/**
 * Returns a stand-in for the bubble's DOM element that keeps the visible text.
 *
 * @return {object} The element.
 */
function createBubbleElement() {
    return {
        textContent: '',
        hidden: true,
        style: {},
        classList: { add() {}, remove() {} },
        appendChild(node) {
            this.textContent += node.textContent;
        },
    };
}

let clock;

beforeEach(() => {
    clock = { time: 100000 };
    mock.timers.enable({ apis: ['setTimeout'] });
    globalThis.document = {
        createTextNode: (text) => ({ textContent: text }),
        createElement: () => ({ className: '', textContent: '' }),
    };
    globalThis.requestAnimationFrame = () => 0;
});

afterEach(() => {
    mock.timers.reset();
    delete globalThis.document;
    delete globalThis.requestAnimationFrame;
});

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

function createPet() {
    const element = createBubbleElement();
    const bubble = new Bubble(element, { now: () => clock.time });
    const brain = {
        onGround: true,
        state: 'idle',
        stateDuration: 1,
        bubble,
        say: (text, options) => bubble.say(text, options),
        act(move) {
            this.state = move;
        },
    };
    const speak = (situation) => situation;
    const body = createAgentBody({ brain, speak, getCharacter: () => ({ moves: [] }) });
    const mind = createDeferredMind();
    const store = { saved: null, load: async () => null };
    store.save = (data) => {
        store.saved = JSON.parse(JSON.stringify(data));
    };
    const agent = new Agent({ body, store, speak, mind, now: () => clock.time, random: () => 0 });
    const advance = (ms) => {
        clock.time += ms;
        mock.timers.tick(ms);
        agent.update(ms / 1000, { isAsleep: false, isQuiet: true });
    };
    const said = () => agent.memory.listRecentEpisodes(50).filter((episode) => episode.kind === 'said')
            .map((episode) => episode.text);
    return { agent, bubble, brain, body, element, mind, store, advance, said };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('speech lifecycle', () => {
    it('reply_twoLines_shownOneAfterTheOther', async () => {
        const pet = createPet();
        const replied = pet.agent.handleMessage('tell me two things');
        pet.mind.pending[0]([{ type: 'say', text: 'First thing.' }, { type: 'say', text: 'Second thing.' }]);
        await replied;
        pet.advance(16);
        assert.equal(pet.element.textContent, 'First thing.', 'the first line stays up long enough to read');
        assert.deepEqual(pet.said(), ['First thing.'], 'the second line is not remembered before it is shown');
        pet.advance(LONG_ENOUGH_MS);
        assert.equal(pet.element.textContent, 'Second thing.');
        assert.deepEqual(pet.said(), ['First thing.', 'Second thing.']);
    });

    it('newMessage_interruptsTheRestOfTheOldReply', async () => {
        const pet = createPet();
        const first = pet.agent.handleMessage('one');
        pet.mind.pending[0]([{ type: 'say', text: 'Old one.' }, { type: 'say', text: 'Old two.' }]);
        await first;
        pet.advance(16);
        const second = pet.agent.handleMessage('two');
        pet.mind.pending[1]([{ type: 'say', text: 'New answer.' }]);
        await second;
        pet.advance(16);
        assert.equal(pet.element.textContent, 'New answer.', 'the new reply shows at once');
        pet.advance(LONG_ENOUGH_MS);
        assert.deepEqual(pet.said(), ['Old one.', 'New answer.'], '"Old two." was never shown, so never said');
    });

    it('olderReplyArrivingLate_isDropped', async () => {
        const pet = createPet();
        const first = pet.agent.handleMessage('slow question');
        const second = pet.agent.handleMessage('fast question');
        pet.mind.pending[1]([{ type: 'say', text: 'Fast answer.' }]);
        await second;
        pet.mind.pending[0]([{ type: 'say', text: 'Stale answer.' }]);
        assert.deepEqual(await first, [], 'a reply to an older message is not used');
        pet.advance(16);
        pet.advance(LONG_ENOUGH_MS);
        assert.deepEqual(pet.said(), ['Fast answer.']);
    });

    it('chatter_cannotCoverAReplyLine', async () => {
        const pet = createPet();
        const replied = pet.agent.handleMessage('hello');
        pet.mind.pending[0]([{ type: 'say', text: 'Hello you.' }]);
        await replied;
        pet.advance(16);
        pet.brain.say('Walking somewhere!'); // an idle remark from the brain
        assert.equal(pet.element.textContent, 'Hello you.');
    });

    it('linesShownAfterTheFirstSave_areSavedToo', async () => {
        const pet = createPet();
        const replied = pet.agent.handleMessage('tell me two things');
        pet.mind.pending[0]([{ type: 'say', text: 'First thing.' }, { type: 'say', text: 'Second thing.' }]);
        await replied;
        pet.advance(16);
        pet.advance(2500); // the first save has run by now
        const savedText = () => JSON.stringify(pet.store.saved);
        assert.ok(savedText().includes('First thing.'));
        assert.ok(!savedText().includes('Second thing.'), 'not on screen yet');
        pet.advance(LONG_ENOUGH_MS); // the second line comes up
        pet.advance(2500);
        assert.ok(savedText().includes('Second thing.'), 'a line shown later is saved without another event');
    });

    it('slowReply_thinkingLineIsTakenDownWhenTheReplyArrives', async () => {
        const pet = createPet();
        const replied = pet.agent.handleMessage('think hard');
        pet.advance(400);
        assert.equal(pet.element.textContent, 'chatThinking');
        pet.mind.pending[0]([{ type: 'express', meaning: 'happy' }]); // a reply with nothing to say
        await replied;
        pet.advance(300); // past the fade-out
        assert.equal(pet.element.hidden, true, 'no "thinking…" left on screen for 15 seconds');
    });

    it('cancelledWithNoReplacement_thinkingLineIsTakenDown', async () => {
        const pet = createPet();
        const replied = pet.agent.handleMessage('think hard');
        pet.advance(400);
        assert.equal(pet.element.textContent, 'chatThinking');
        pet.mind.pending[0](Promise.reject(Object.assign(new Error('cancelled'), { isCancelled: true })));
        assert.deepEqual(await replied, []);
        pet.advance(300);
        assert.equal(pet.element.hidden, true);
    });

    it('forgetWhileThinking_thinkingLineIsTakenDown', async () => {
        const pet = createPet();
        const replied = pet.agent.handleMessage('think hard');
        pet.advance(400);
        pet.agent.reset();
        pet.advance(300);
        assert.equal(pet.element.hidden, true);
        pet.mind.pending[0]([{ type: 'say', text: 'Too late.' }]);
        assert.deepEqual(await replied, []);
    });

    it('thinkingOver_doesNotTakeDownAReplyLine', async () => {
        const pet = createPet();
        pet.brain.say('A reply line.', { force: true, hold: true });
        pet.body.showThinking(false);
        assert.equal(pet.element.textContent, 'A reply line.');
        assert.equal(pet.bubble.isHolding(), true);
    });

    it('forget_whileLineWaits_lineNeverShownOrSaid', async () => {
        const pet = createPet();
        const replied = pet.agent.handleMessage('two lines please');
        pet.mind.pending[0]([{ type: 'say', text: 'Line one.' }, { type: 'say', text: 'Line two.' }]);
        await replied;
        pet.advance(16);
        pet.agent.reset();
        pet.advance(LONG_ENOUGH_MS);
        await flush();
        assert.notEqual(pet.element.textContent, 'Line two.');
        assert.deepEqual(pet.said(), []);
    });
});
