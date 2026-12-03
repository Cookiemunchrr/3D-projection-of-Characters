// The agent: her mind as a whole. Wires the event bus, inner state, memory,
// a Mind and the intent queue together, and saves what should survive a
// restart. It knows nothing about three.js or the window — the app hands it a
// Body (see intents.js) and a store — so it can be tested on its own.
import { AGENT_EVENTS, EventBus } from './event-bus.js';
import { InnerState } from './inner-state.js';
import { IntentQueue, validateIntent } from './intents.js';
import { MemoryStore } from './memory.js';
import { ScriptedMind } from './minds/scripted-mind.js';
import { isForgetEverythingRequest } from './privacy-commands.js';
import petConfig from '../../../shared/pet-config.cjs';

const SAVE_DELAY_MS = 2000;
const THINKING_DELAY_MS = 350; // show "thinking" only when a mind is slower than this
const MAX_MESSAGE_LENGTH = 500;
const SAVE_VERSION = petConfig.AGENT_SAVE_VERSION;
/** Events worth keeping in the episode log (clicks and pets are too frequent). */
const MEMORABLE_EVENTS = new Set([AGENT_EVENTS.DANCED, AGENT_EVENTS.WOKEN, AGENT_EVENTS.FELL_ASLEEP]);
/** Events that mean the user is paying attention to her. */
const ATTENTION_EVENTS = new Set([AGENT_EVENTS.CLICKED, AGENT_EVENTS.PETTED, AGENT_EVENTS.PICKED_UP,
    AGENT_EVENTS.USER_MESSAGE]);
const BORED_LEVEL = 0.75; // boredom at which she may speak up (about 6 minutes of nothing from rest)
const BORED_REMARK_GAP_MS = 10 * 60 * 1000; // quiet time after a start or an interaction
const MAX_BORED_REMARK_GAP_MS = 60 * 60 * 1000; // the gap doubles while she is ignored, up to this

/**
 * @typedef {object} AgentStore
 * @property {() => Promise<object | null>} load Reads the saved agent data.
 * @property {(data: object) => void} save Writes it.
 */

/**
 * The pet's mind: feelings, memory, a swappable Mind and the body it drives.
 */
export class Agent {
    /**
     * Creates an agent.
     *
     * @param {{body: Body, store: AgentStore, mind?: Mind, speak: (situation: string, values?: object) => string,
     *         getCharacterName?: () => string, now?: () => number, random?: () => number}} parts The body it
     *         drives, where it saves, the mind (scripted by default), her voice, who she is, and the clock and
     *         random source (injectable for tests).
     */
    constructor({ body, store, mind = null, speak, getCharacterName = () => '', now = () => Date.now(),
        random = Math.random }) {
        this.#body = body;
        this.#store = store;
        this.#speak = speak;
        this.#getCharacterName = getCharacterName;
        this.#now = now;
        this.mind = mind || new ScriptedMind({ random });
        this.#nextBoredRemarkAt = now() + BORED_REMARK_GAP_MS;
        this.bus = new EventBus(now);
        this.state = new InnerState();
        this.memory = new MemoryStore();
        this.#queue = new IntentQueue(body, { now, random });
        this.bus.on('*', (event) => this.#handleEvent(event));
    }

    /** The mind in use; swap it to change how she thinks. */
    mind;
    #body;
    #store;
    #speak;
    #getCharacterName;
    #now;
    #queue;
    #saveTimer = null;
    #isThinking = false;
    #thinkingTimer = null;
    #replyController = null; // aborts the reply in progress when it is no longer wanted
    // Bumped whenever she forgets everything: a mind reply begun before that
    // belongs to the forgotten conversation and is dropped.
    #generation = 0;
    // Bumped with every message: only the reply to the latest one is used, so a
    // slow answer to an older question cannot arrive after the newer answer.
    #turn = 0;
    #boredRemarkGapMs = BORED_REMARK_GAP_MS;
    #nextBoredRemarkAt;

    /** Whether a mind is working on a reply. */
    get isThinking() {
        return this.#isThinking;
    }

    /**
     * Restores saved state and memory.
     *
     * @return {Promise<void>} Settles once loaded (a missing or broken save starts fresh).
     */
    async load() {
        let saved = null;
        try {
            saved = await this.#store.load();
        } catch (error) {
            console.warn('[pet] could not load agent memory:', error);
        }
        if (!saved || typeof saved !== 'object' || saved.version !== SAVE_VERSION) {
            return;
        }
        try {
            this.state = new InnerState(saved.state);
            this.memory = new MemoryStore(saved.memory);
        } catch (error) {
            // never let a damaged save stop her from starting
            console.warn('[pet] agent memory is damaged; starting fresh:', error);
            this.state = new InnerState();
            this.memory = new MemoryStore();
        }
    }

    /**
     * Handles a message from the user: interrupts what is left of her last
     * reply, asks the mind and queues its intents. A request to forget
     * everything is carried out here, before any mind sees it.
     *
     * @param {string} text What the user typed.
     * @return {Promise<object[]>} The intents that were accepted (none when a newer message came first).
     */
    async handleMessage(text) {
        const message = String(text ?? '').trim().slice(0, MAX_MESSAGE_LENGTH);
        if (!message) {
            return [];
        }
        const turn = ++this.#turn;
        this.#cancelReply(); // the user has moved on: the old reply, and what is left of it, would be out of place
        this.#queue.clear();
        this.#body.interrupt();
        if (isForgetEverythingRequest(message)) {
            return this.#forgetOnRequest();
        }
        const controller = new AbortController();
        this.#replyController = controller;
        this.bus.emit(AGENT_EVENTS.USER_MESSAGE, { text: message });
        const generation = this.#generation;
        const mind = this.mind; // the mind may be swapped while it thinks; its facts are still its own
        clearTimeout(this.#thinkingTimer); // an older message no longer gets a thinking look of its own
        this.#thinkingTimer = setTimeout(() => this.#setThinking(true), THINKING_DELAY_MS);
        let intents = [];
        try {
            intents = await mind.respond(message, this.buildContext(), { signal: controller.signal });
        } catch (error) {
            if (error && error.isCancelled) {
                intents = [];
            } else {
                console.error(`[pet] the ${mind.name} mind failed:`, error);
                intents = [{ type: 'express', meaning: 'unsure' }, { type: 'say', text: this.#speak('chatUnknown') }];
            }
        } finally {
            if (this.#replyController === controller) {
                this.#replyController = null;
            }
            if (turn === this.#turn) { // otherwise a newer message is still being thought about
                clearTimeout(this.#thinkingTimer);
                this.#setThinking(false);
            }
        }
        if (turn !== this.#turn || controller.signal.aborted) {
            return [];
        }
        return this.#accept(intents, generation, mind.factSource);
    }

    /**
     * Returns what a mind gets to see: feelings, memory, voice and abilities.
     *
     * @return {MindContext} The context.
     */
    buildContext() {
        return {
            feelings: this.state.describe(),
            facts: this.memory.listFacts(),
            recent: this.memory.listRecentEpisodes(12),
            character: { name: this.#getCharacterName() },
            moves: this.#body.listMoves(),
            meanings: this.#body.meanings,
            speak: (situation, values) => this.#speak(situation, values),
        };
    }

    /**
     * Advances feelings, lets her speak up when ignored for long, and carries
     * out waiting intents; call every frame.
     *
     * @param {number} dt Seconds since the last frame.
     * @param {{isAsleep: boolean, isQuiet?: boolean}} situation Whether she is napping, and whether she should
     *         keep her remarks to herself (speech bubbles switched off).
     */
    update(dt, { isAsleep, isQuiet = false }) {
        this.state.update(dt, { hour: new Date(this.#now()).getHours(), isAsleep });
        if (!isAsleep && !isQuiet) {
            this.#considerBoredRemark();
        }
        for (const intent of this.#queue.update()) {
            if (intent.type === 'say') {
                // a line is remembered once it is on screen, which may be long after the reply arrived
                this.memory.recordEpisode({ kind: 'said', text: intent.text, at: this.#now() });
                this.#saveSoon();
            }
        }
    }

    /**
     * Returns a factor for how much she wants to do a habit now (from her feelings).
     *
     * @param {string[]} meanings The move's meaning tags.
     * @return {number} Multiplier on the habit's weight.
     */
    weighHabit(meanings) {
        return this.state.weighMeanings(meanings);
    }

    /**
     * Forgets everything and resets her feelings (the "Forget everything" menu
     * item; asking her in chat does the same), and saves at once.
     */
    reset() {
        this.#forgetEverything();
        this.flush();
    }

    /** Saves now (on quit or before a reload). */
    flush() {
        clearTimeout(this.#saveTimer);
        this.#saveTimer = null;
        this.#store.save(this.toJSON());
    }

    /**
     * Returns everything that is saved.
     *
     * @return {{version: number, state: object, memory: object}} Plain data.
     */
    toJSON() {
        return { version: SAVE_VERSION, state: this.state.toJSON(), memory: this.memory.toJSON() };
    }

    // Raises BORED (once, then at growing gaps) when she has been left alone long
    // enough and is free to say something.
    #considerBoredRemark() {
        const now = this.#now();
        if (this.state.boredom < BORED_LEVEL || now < this.#nextBoredRemarkAt || this.#isThinking
            || !this.#body.canAct()) {
            return;
        }
        this.#boredRemarkGapMs = Math.min(this.#boredRemarkGapMs * 2, MAX_BORED_REMARK_GAP_MS);
        this.#nextBoredRemarkAt = now + this.#boredRemarkGapMs;
        this.bus.emit(AGENT_EVENTS.BORED);
    }

    #cancelReply() {
        if (this.#replyController) {
            this.#replyController.abort();
            this.#replyController = null;
        }
    }

    #setThinking(isThinking) {
        if (isThinking === this.#isThinking) {
            return;
        }
        this.#isThinking = isThinking;
        this.#body.showThinking(isThinking);
    }

    // Everything forgetting means, whoever asked: memory, feelings, anything
    // still waiting to be said or done, the line on screen, and replies a mind
    // is still working on (they belong to the forgotten conversation).
    #forgetEverything() {
        this.#generation += 1;
        this.#cancelReply();
        clearTimeout(this.#thinkingTimer);
        this.#setThinking(false);
        this.memory.clear();
        this.state = new InnerState();
        this.#queue.clear();
        this.#body.hush();
    }

    // "Forget everything" typed in chat: no mind, no provider and no memory of
    // the request itself; the save is replaced at once and she says so herself.
    #forgetOnRequest() {
        this.#forgetEverything();
        this.flush();
        const acknowledgement = [
            { type: 'express', meaning: 'unsure' },
            { type: 'say', text: this.#speak('chatForgot') },
        ].map((intent) => validateIntent(intent, this.#body)).filter(Boolean);
        this.#queue.push(acknowledgement);
        return acknowledgement;
    }

    #handleEvent(event) {
        this.state.applyEvent(event);
        if (ATTENTION_EVENTS.has(event.type)) {
            this.#boredRemarkGapMs = BORED_REMARK_GAP_MS;
            this.#nextBoredRemarkAt = event.at + BORED_REMARK_GAP_MS;
        }
        if (event.type === AGENT_EVENTS.USER_MESSAGE) {
            this.memory.recordEpisode({ kind: 'heard', text: event.text, at: event.at });
        } else if (MEMORABLE_EVENTS.has(event.type)) {
            this.memory.recordEpisode({ kind: event.type, at: event.at });
        }
        if (event.type !== AGENT_EVENTS.USER_MESSAGE) {
            this.#accept(this.mind.react(event, this.buildContext()) || [], this.#generation, this.mind.factSource);
        }
        this.#saveSoon();
    }

    // Checks a mind's intents, applies memory ones and queues the rest. Intents
    // from before a "forget everything" (an older generation) are dropped. Facts
    // are stored with who wrote them (`source`, see FACT_SOURCES).
    #accept(intents, generation = this.#generation, source = 'unknown') {
        if (generation !== this.#generation) {
            return [];
        }
        const accepted = (Array.isArray(intents) ? intents : [])
                .map((intent) => validateIntent(intent, this.#body))
                .filter(Boolean);
        let hasForgottenAll = false;
        for (const intent of accepted) {
            if (intent.type === 'remember') {
                this.memory.setFact(intent.key, intent.value, this.#now(), source);
            } else if (intent.type === 'forget' && intent.key === '*') {
                this.#forgetEverything(); // the rest of this reply ("all gone") is still said
                hasForgottenAll = true;
            } else if (intent.type === 'forget') {
                this.memory.forgetFact(intent.key);
            }
        }
        this.#queue.push(accepted);
        if (hasForgottenAll) {
            this.flush();
        } else if (accepted.length) {
            this.#saveSoon();
        }
        return accepted;
    }

    #saveSoon() {
        if (this.#saveTimer !== null) {
            return;
        }
        this.#saveTimer = setTimeout(() => {
            this.#saveTimer = null;
            this.#store.save(this.toJSON());
        }, SAVE_DELAY_MS);
    }
}
