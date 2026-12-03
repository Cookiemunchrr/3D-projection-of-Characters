// Unit tests for the agent core (event bus, inner state, memory, intents).
// Run with `npm run test:unit` (Node's built-in test runner).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AGENT_EVENTS, EventBus } from '../../src/renderer/agent/event-bus.js';
import { InnerState } from '../../src/renderer/agent/inner-state.js';
import { IntentQueue, validateIntent } from '../../src/renderer/agent/intents.js';
import { MemoryStore, normalizeFactKey } from '../../src/renderer/agent/memory.js';

// A body that records what it was asked to do.
function createFakeBody({ canAct = true } = {}) {
    const calls = [];
    return {
        calls,
        isBusy: !canAct,
        meanings: ['agree', 'happy', 'unsure'],
        canAct() {
            return !this.isBusy;
        },
        say: (text) => calls.push(['say', text]) > 0,
        canSay: () => true,
        interrupt: () => {},
        act: (move) => {
            calls.push(['act', move]);
            return move === 'broken' ? 0 : 1.3;
        },
        isMove: (name) => ['nod', 'wave', 'broken'].includes(name),
        findMoves: (meaning) => ({ agree: ['nod'], happy: ['wave'] })[meaning] || [],
        listMoves: () => ['nod', 'wave'],
        showThinking: () => {},
    };
}

describe('EventBus', () => {
    it('emit_subscribedHandler_receivesEventWithTime', () => {
        const bus = new EventBus(() => 42);
        const received = [];
        bus.on(AGENT_EVENTS.PETTED, (event) => received.push(event));
        bus.emit(AGENT_EVENTS.PETTED, { extra: 1 });
        assert.deepEqual(received, [{ extra: 1, type: 'petted', at: 42 }]);
    });

    it('emit_unknownType_throws', () => {
        assert.throws(() => new EventBus().emit('petted-twice'), /unknown agent event/);
    });

    it('on_unsubscribe_stopsDelivery', () => {
        const bus = new EventBus();
        let count = 0;
        const unsubscribe = bus.on('*', () => {
            count += 1;
        });
        bus.emit(AGENT_EVENTS.CLICKED);
        unsubscribe();
        bus.emit(AGENT_EVENTS.CLICKED);
        assert.equal(count, 1);
    });
});

describe('InnerState', () => {
    it('applyEvent_petted_raisesMoodAndAffinity', () => {
        const state = new InnerState({ mood: 0.5, affinity: 0.3 });
        state.applyEvent({ type: AGENT_EVENTS.PETTED });
        assert.ok(state.mood > 0.5);
        assert.ok(state.affinity > 0.3);
    });

    it('applyEvent_hardLanding_lowersMood', () => {
        const state = new InnerState({ mood: 0.5 });
        state.applyEvent({ type: AGENT_EVENTS.LANDED, impact: 'hard' });
        assert.ok(state.mood < 0.5);
    });

    it('update_lateNight_drainsEnergyFasterThanDay', () => {
        const day = new InnerState({ energy: 0.8 });
        const night = new InnerState({ energy: 0.8 });
        day.update(3600, { hour: 14, isAsleep: false });
        night.update(3600, { hour: 2, isAsleep: false });
        assert.ok(night.energy < day.energy);
    });

    it('update_asleep_restoresEnergy', () => {
        const state = new InnerState({ energy: 0.2 });
        state.update(1800, { hour: 14, isAsleep: true });
        assert.ok(state.energy > 0.2);
    });

    it('weighMeanings_tired_prefersRestingMoves', () => {
        const tired = new InnerState({ energy: 0.1 });
        const rested = new InnerState({ energy: 0.9 });
        assert.ok(tired.weighMeanings(['tired']) > rested.weighMeanings(['tired']));
    });

    it('constructor_outOfRangeValues_clamped', () => {
        const state = new InnerState({ mood: 7, energy: -2 });
        assert.equal(state.mood, 1);
        assert.equal(state.energy, 0);
    });
});

describe('MemoryStore', () => {
    it('setFact_sameKeyDifferentCase_replaces', () => {
        const memory = new MemoryStore();
        memory.setFact('Name', 'Sam', 1);
        memory.setFact('name', 'Alex', 2);
        assert.equal(memory.getFact('NAME'), 'Alex');
        assert.equal(memory.listFacts().length, 1);
    });

    it('recordEpisode_overLimit_dropsOldest', () => {
        const memory = new MemoryStore();
        for (let i = 0; i < 250; i += 1) {
            memory.recordEpisode({ kind: 'heard', text: `message ${i}`, at: i });
        }
        const episodes = memory.listRecentEpisodes(500);
        assert.equal(episodes.length, 200);
        assert.equal(episodes[0].text, 'message 50');
    });

    it('toJSON_roundTrip_keepsFactsAndEpisodes', () => {
        const memory = new MemoryStore();
        memory.setFact('favorite game', 'Tetris', 5);
        memory.recordEpisode({ kind: 'said', text: 'hi', at: 6 });
        const restored = new MemoryStore(JSON.parse(JSON.stringify(memory)));
        assert.equal(restored.getFact('favorite-game'), 'Tetris');
        assert.equal(restored.listRecentEpisodes(1)[0].text, 'hi');
    });

    it('normalizeFactKey_punctuation_becomesDashes', () => {
        assert.equal(normalizeFactKey('  My Favorite  Game! '), 'my-favorite-game');
        assert.equal(normalizeFactKey('名字'), '名字');
    });
});

describe('validateIntent', () => {
    const body = createFakeBody();

    it('validateIntent_unknownMoveOrMeaning_rejected', () => {
        assert.equal(validateIntent({ type: 'act', move: 'backflip' }, body), null);
        assert.equal(validateIntent({ type: 'express', meaning: 'furious' }, body), null);
        assert.equal(validateIntent({ type: 'launch-missiles' }, body), null);
    });

    it('validateIntent_longSay_truncated', () => {
        const intent = validateIntent({ type: 'say', text: 'x'.repeat(1000) }, body);
        assert.equal(intent.text.length, 280);
    });
});

describe('IntentQueue', () => {
    it('update_bodyBusy_waitsThenActs', () => {
        let now = 0;
        const body = createFakeBody({ canAct: false });
        const queue = new IntentQueue(body, { now: () => now });
        queue.push([{ type: 'act', move: 'nod' }, { type: 'say', text: 'yes' }]);
        queue.update();
        assert.deepEqual(body.calls, []); // the line waits for the move before it
        body.isBusy = false;
        now = 100;
        queue.update();
        assert.deepEqual(body.calls, [['act', 'nod'], ['say', 'yes']]);
    });

    it('update_staleIntent_dropped', () => {
        let now = 0;
        const body = createFakeBody({ canAct: false });
        const queue = new IntentQueue(body, { now: () => now, ttlMs: 1000 });
        queue.push([{ type: 'act', move: 'wave' }]);
        now = 5000;
        body.isBusy = false;
        queue.update();
        assert.deepEqual(body.calls, []);
        assert.equal(queue.size, 0);
    });

    it('update_express_picksMoveByMeaning', () => {
        const body = createFakeBody();
        const queue = new IntentQueue(body, { now: () => 0, random: () => 0 });
        queue.push([{ type: 'express', meaning: 'agree' }]);
        queue.update();
        assert.deepEqual(body.calls, [['act', 'nod']]);
    });

    it('update_secondMove_waitsForFirstToPlay', () => {
        let now = 0;
        const body = createFakeBody();
        const queue = new IntentQueue(body, { now: () => now });
        queue.push([{ type: 'act', move: 'nod' }, { type: 'act', move: 'wave' }]);
        queue.update();
        assert.deepEqual(body.calls, [['act', 'nod']]);
        now = 2000;
        queue.update();
        assert.deepEqual(body.calls, [['act', 'nod'], ['act', 'wave']]);
    });
});
