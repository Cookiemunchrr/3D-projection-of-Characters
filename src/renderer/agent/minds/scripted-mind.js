// A mind without a language model: pattern rules over what the user types,
// answered in her own voice and coloured by her mood and memory. It keeps her
// conversational offline, and will be the fallback when a model is
// unreachable or over budget.
import { AGENT_EVENTS } from '../event-bus.js';
import { normalizeFactKey } from '../memory.js';
import { Mind } from './mind.js';

const NAME_PATTERN = /\b(?:my name is|call me|i am called|i'm called)\s+([\p{L}][\p{L}\p{N}' -]{0,30})/iu;
const REMEMBER_PATTERN = /\bremember(?: that)?\s+(.{3,200})/i;
const LIKES_PATTERN = /\bmy favou?rite ([\p{L} ]{2,30}?) is ([^.!?]{1,60})/iu;
// only act on a move name when it is asked for ("I think so" is not a request to think)
const REQUEST_PATTERN = /\b(can you|could you|would you|will you|please|do a|show me|let'?s)\b/;
const MOVE_ALIASES = Object.freeze({
    nap: 'sleep', napping: 'sleep', dancing: 'dance', sitting: 'sit', waving: 'wave', jumping: 'jump',
    spinning: 'spin', stretching: 'stretch', cheering: 'cheer', clapping: 'clap',
});
/** Chance that a bored remark brings up one of the user's favorites instead of a plain line. */
const FAVORITE_REMARK_CHANCE = 0.4;
// Facts are stored under normalized keys ("favorite ice cream" → "favorite-ice-cream"),
// so the mind writes the topic in that form too and reads it back with spaces.
const FAVORITE_KEY_PREFIX = 'favorite-';

/**
 * Returns `name` with its first letter in upper case and surrounding
 * punctuation removed.
 *
 * @param {string} name Raw name.
 * @return {string} Tidy name.
 */
function tidyName(name) {
    const trimmed = name.trim().replace(/[.!?,]+$/, '').split(/\s+/).slice(0, 2).join(' ');
    return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/**
 * Rule-based mind: greetings, names, remembering, feelings, simple requests.
 */
export class ScriptedMind extends Mind {
    /**
     * Creates the mind.
     *
     * @param {{random?: () => number}} options The random source (injectable for tests).
     */
    constructor({ random = Math.random } = {}) {
        super();
        this.#random = random;
    }

    #random;

    /** {@inheritDoc} */
    get name() {
        return 'scripted';
    }

    /**
     * Returns the intents for a message, from the first rule that matches.
     *
     * @param {string} text What the user typed.
     * @param {MindContext} context Her state, memory and voice.
     * @return {Promise<object[]>} Intents.
     */
    async respond(text, context) {
        const message = String(text).trim();
        const lower = message.toLowerCase();
        const name = (context.facts.find((fact) => fact.key === 'name') || {}).value || '';
        const rules = [
            () => this.#learnName(message, context),
            () => this.#learnFavorite(message, context),
            () => this.#forget(lower, context),
            () => this.#remember(message, context),
            () => this.#recall(lower, context, name),
            () => this.#answerFeelings(lower, context),
            () => this.#doRequestedMove(lower, context),
            () => this.#answerSmallTalk(lower, context, name),
        ];
        for (const rule of rules) {
            const intents = rule();
            if (intents) {
                return intents;
            }
        }
        return [{ type: 'express', meaning: 'unsure' }, { type: 'say', text: context.speak('chatUnknown') }];
    }

    /**
     * Returns intents for events she reacts to herself: today, speaking up
     * when she has been ignored for long.
     *
     * @param {{type: string}} event An agent event.
     * @param {MindContext} context Her state, memory and voice.
     * @return {object[]} Intents.
     */
    react(event, context) {
        return event.type === AGENT_EVENTS.BORED ? this.#speakUpWhenBored(context) : [];
    }

    // A sleepy pet just stretches; otherwise she says something, sometimes about
    // a favorite the user told her.
    #speakUpWhenBored(context) {
        if (context.feelings.energy === 'sleepy') {
            return [{ type: 'express', meaning: 'tired' }];
        }
        const favorites = context.facts.filter((fact) => fact.key.startsWith(FAVORITE_KEY_PREFIX));
        if (favorites.length && this.#random() < FAVORITE_REMARK_CHANCE) {
            const fact = favorites[Math.floor(this.#random() * favorites.length)];
            const topic = fact.key.slice(FAVORITE_KEY_PREFIX.length).replaceAll('-', ' ');
            return [
                { type: 'express', meaning: 'curious' },
                { type: 'say', text: context.speak('chatBoredFavorite', { topic, value: fact.value }) },
            ];
        }
        const name = (context.facts.find((fact) => fact.key === 'name') || {}).value;
        return [
            { type: 'express', meaning: 'bored' },
            { type: 'say', text: context.speak('chatBored', { name: name ? `, ${name}` : '' }) },
        ];
    }

    #learnName(message, context) {
        const match = NAME_PATTERN.exec(message);
        if (!match) {
            return null;
        }
        const name = tidyName(match[1]);
        return [
            { type: 'remember', key: 'name', value: name },
            { type: 'express', meaning: 'greet' },
            { type: 'say', text: context.speak('chatNiceToMeet', { name }) },
        ];
    }

    #learnFavorite(message, context) {
        const match = LIKES_PATTERN.exec(message);
        if (!match) {
            return null;
        }
        const topic = match[1].trim();
        const value = match[2].trim();
        return [
            { type: 'remember', key: `${FAVORITE_KEY_PREFIX}${normalizeFactKey(topic)}`, value },
            { type: 'express', meaning: 'agree' },
            { type: 'say', text: context.speak('chatNoted', { topic, value }) },
        ];
    }

    #remember(message, context) {
        const match = REMEMBER_PATTERN.exec(message);
        if (!match) {
            return null;
        }
        const note = match[1].trim().replace(/[.!]+$/, '');
        const key = `note ${context.facts.filter((fact) => fact.key.startsWith('note')).length + 1}`;
        return [
            { type: 'remember', key, value: note },
            { type: 'express', meaning: 'agree' },
            { type: 'say', text: context.speak('chatRemembered') },
        ];
    }

    #forget(lower, context) {
        if (!/\bforget (everything|all|about me)\b/.test(lower)) {
            return null;
        }
        return [
            { type: 'forget', key: '*' },
            { type: 'express', meaning: 'unsure' },
            { type: 'say', text: context.speak('chatForgot') },
        ];
    }

    #recall(lower, context, name) {
        if (/\b(what'?s|what is) my name\b|\bwho am i\b/.test(lower)) {
            const line = name ? context.speak('chatYourName', { name }) : context.speak('chatNoName');
            return [{ type: 'express', meaning: name ? 'happy' : 'unsure' }, { type: 'say', text: line }];
        }
        if (!/\bwhat do you (remember|know)\b/.test(lower)) {
            return null;
        }
        if (!context.facts.length) {
            return [{ type: 'express', meaning: 'unsure' }, { type: 'say', text: context.speak('chatKnowNothing') }];
        }
        const list = context.facts
                .slice(-4)
                .map((fact) => (fact.key === 'name' ? `your name is ${fact.value}` : fact.value))
                .join('; ');
        return [{ type: 'express', meaning: 'think' }, { type: 'say', text: context.speak('chatKnow', { list }) }];
    }

    #answerFeelings(lower, context) {
        if (!/\bhow are you\b|\bhow do you feel\b|\bhow'?s it going\b|\byou ok\b/.test(lower)) {
            return null;
        }
        const { mood, energy } = context.feelings;
        if (energy === 'sleepy') {
            return [{ type: 'express', meaning: 'tired' }, { type: 'say', text: context.speak('chatFeelSleepy') }];
        }
        if (mood === 'grumpy') {
            return [{ type: 'express', meaning: 'dismiss' }, { type: 'say', text: context.speak('chatFeelGrumpy') }];
        }
        const isCheerful = mood === 'cheerful';
        return [
            { type: 'express', meaning: isCheerful ? 'happy' : 'neutral' },
            { type: 'say', text: context.speak(isCheerful ? 'chatFeelGreat' : 'chatFeelOkay') },
        ];
    }

    // "can you dance?", "sit down", "do a spin" — a state move named in a request
    #doRequestedMove(lower, context) {
        const words = lower.match(/[a-z]+/g) || [];
        const isRequest = words.length <= 3 || REQUEST_PATTERN.test(lower);
        const move = words.map((word) => MOVE_ALIASES[word] || word).find((word) => context.moves.includes(word));
        if (!isRequest || !move) {
            return null;
        }
        return [{ type: 'act', move }, { type: 'say', text: context.speak('chatOkay') }];
    }

    #answerSmallTalk(lower, context, name) {
        const withName = { name: name ? `, ${name}` : '' };
        if (/^(hi|hello|hey|yo|hiya|good (morning|afternoon|evening))\b/.test(lower)) {
            return [{ type: 'express', meaning: 'greet' }, { type: 'say', text: context.speak('chatHello', withName) }];
        }
        if (/\b(thanks|thank you|thx)\b/.test(lower)) {
            return [{ type: 'express', meaning: 'thanks' }, { type: 'say', text: context.speak('chatThanks') }];
        }
        if (/\b(bye|good ?night|see you|later)\b/.test(lower)) {
            return [{ type: 'express', meaning: 'goodbye' }, { type: 'say', text: context.speak('chatBye', withName) }];
        }
        if (/\b(love you|you'?re (cute|great|the best|amazing))\b/.test(lower)) {
            return [{ type: 'express', meaning: 'happy' }, { type: 'say', text: context.speak('chatPraised') }];
        }
        return null;
    }
}
