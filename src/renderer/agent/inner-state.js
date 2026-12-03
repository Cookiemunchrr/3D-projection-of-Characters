// How she feels: mood, energy, boredom and affinity, each 0..1. They change
// with events and with time on their own — no language model involved — and
// bias what she does and says. A mind reads them; it does not invent them.
import { AGENT_EVENTS } from './event-bus.js';

const clamp01 = (value) => Math.min(1, Math.max(0, value));

/** Levels each value drifts back toward. Affinity does not drift. */
const RESTING_LEVELS = Object.freeze({ mood: 0.6, energy: 0.7, boredom: 0.15 });

const SECONDS_PER_HOUR = 3600;
const MOOD_RECOVERY_SECONDS = 15 * 60; // time to recover most of the way to resting mood
const BOREDOM_RISE_SECONDS = 10 * 60; // time for boredom to build up with nothing happening
const ENERGY_DRAIN_PER_HOUR = 0.12;
const LATE_NIGHT_DRAIN_FACTOR = 2.5;
const SLEEP_RECOVERY_PER_HOUR = 1.2;

/** How each event moves the values. */
const EVENT_EFFECTS = Object.freeze({
    [AGENT_EVENTS.CLICKED]: { mood: 0.02, boredom: -0.3, affinity: 0.003 },
    [AGENT_EVENTS.PETTED]: { mood: 0.12, boredom: -0.4, affinity: 0.02 },
    [AGENT_EVENTS.PICKED_UP]: { mood: -0.02, boredom: -0.5 },
    [AGENT_EVENTS.WOKEN]: { mood: -0.06, boredom: -0.2 },
    [AGENT_EVENTS.DANCED]: { mood: 0.08, energy: -0.08, boredom: -0.6 },
    [AGENT_EVENTS.USER_MESSAGE]: { mood: 0.04, boredom: -0.6, affinity: 0.01 },
});
const HARD_LANDING_EFFECT = Object.freeze({ mood: -0.12, boredom: -0.5 });

/**
 * Returns whether `hour` counts as late at night.
 *
 * @param {number} hour 0..23.
 * @return {boolean} True from 23:00 to 05:59.
 */
function isLateNight(hour) {
    return hour >= 23 || hour < 6;
}

/**
 * The pet's feelings, updated by events and time.
 */
export class InnerState {
    /**
     * Creates a state, optionally restored from saved values.
     *
     * @param {{mood?: number, energy?: number, boredom?: number, affinity?: number}} saved Saved values.
     */
    constructor(saved = {}) {
        saved = saved && typeof saved === 'object' ? saved : {}; // a broken save starts at resting levels
        this.mood = clamp01(Number.isFinite(saved.mood) ? saved.mood : RESTING_LEVELS.mood);
        this.energy = clamp01(Number.isFinite(saved.energy) ? saved.energy : RESTING_LEVELS.energy);
        this.boredom = clamp01(Number.isFinite(saved.boredom) ? saved.boredom : RESTING_LEVELS.boredom);
        this.affinity = clamp01(Number.isFinite(saved.affinity) ? saved.affinity : 0.3);
    }

    /**
     * Advances the state by `dt` seconds of time passing.
     *
     * @param {number} dt Seconds.
     * @param {{hour: number, isAsleep: boolean}} situation The local hour and whether she is napping.
     */
    update(dt, { hour, isAsleep }) {
        const moodEase = 1 - Math.exp(-dt / MOOD_RECOVERY_SECONDS * 3);
        this.mood = clamp01(this.mood + (RESTING_LEVELS.mood - this.mood) * moodEase);
        if (isAsleep) {
            this.energy = clamp01(this.energy + SLEEP_RECOVERY_PER_HOUR * dt / SECONDS_PER_HOUR);
            this.boredom = clamp01(this.boredom - dt / BOREDOM_RISE_SECONDS);
            return;
        }
        const drain = ENERGY_DRAIN_PER_HOUR * (isLateNight(hour) ? LATE_NIGHT_DRAIN_FACTOR : 1);
        this.energy = clamp01(this.energy - drain * dt / SECONDS_PER_HOUR);
        this.boredom = clamp01(this.boredom + dt / BOREDOM_RISE_SECONDS);
    }

    /**
     * Applies an event's effect.
     *
     * @param {{type: string, impact?: string}} event An agent event.
     */
    applyEvent(event) {
        let effect = EVENT_EFFECTS[event.type];
        if (event.type === AGENT_EVENTS.LANDED) {
            effect = event.impact === 'hard' ? HARD_LANDING_EFFECT : { boredom: -0.3 };
        }
        if (!effect) {
            return;
        }
        for (const [key, change] of Object.entries(effect)) {
            this[key] = clamp01(this[key] + change);
        }
    }

    /**
     * Returns how much more (or less) she wants to do a move now, as a factor
     * on its habit weight, from the move's meanings.
     *
     * @param {string[]} meanings The move's meaning tags.
     * @return {number} Multiplier, about 0.3..3.
     */
    weighMeanings(meanings = []) {
        let factor = 1;
        for (const meaning of meanings) {
            if (meaning === 'tired' || meaning === 'relax') {
                factor *= 0.6 + 2 * (1 - this.energy);
            } else if (meaning === 'bored' || meaning === 'curious') {
                factor *= 0.6 + 2 * this.boredom;
            } else if (meaning === 'happy' || meaning === 'playful' || meaning === 'excited') {
                factor *= 0.3 + 1.4 * this.mood * this.energy;
            }
        }
        return factor;
    }

    /**
     * Returns the state in words, for minds and prompts.
     *
     * @return {{mood: string, energy: string, boredom: string, affinity: string}} Labels.
     */
    describe() {
        const pick = (value, low, middle, high) => {
            if (value < 0.33) {
                return low;
            }
            return value < 0.66 ? middle : high;
        };
        return {
            mood: pick(this.mood, 'grumpy', 'content', 'cheerful'),
            energy: pick(this.energy, 'sleepy', 'awake', 'full of energy'),
            boredom: pick(this.boredom, 'entertained', 'a little bored', 'very bored'),
            affinity: pick(this.affinity, 'still getting to know you', 'fond of you', 'very close to you'),
        };
    }

    /**
     * Returns the values to save.
     *
     * @return {{mood: number, energy: number, boredom: number, affinity: number}} Plain data.
     */
    toJSON() {
        return { mood: this.mood, energy: this.energy, boredom: this.boredom, affinity: this.affinity };
    }
}
