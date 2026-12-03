// Speech-bubble lines. The neutral voice lives here: a friendly desktop
// companion with no particular backstory. Characters bring their own tables
// (characters/<name>/lines.js); any situation a character has no line for
// falls back to these.

/**
 * Neutral lines by situation. Keys: greetMorning / greetDay / greetNight,
 * click, pet, drag, land, bigDrop, idle, lateNight, walk, wake, jump, model,
 * modelError, chat… (replies and remarks of the agent's mind), and one per move that
 * speaks on entry (stretch, dance, …).
 */
export const NEUTRAL_LINES = {
    greetMorning: ['Good morning! Ready when you are.', 'Morning. Let\'s make it a good one.'],
    greetDay: ['Hi again! I\'ll be right here.', 'Oh, hello! I was wondering when you\'d be back.', 'Good to see you.'],
    greetNight: ['Working late? I\'ll keep you company.', 'It\'s quiet at this hour. I like it.'],
    click: ['Yes?', 'Hm? Did you need something?', 'That tickles.', 'I\'m here, I\'m here.', 'Hello to you too.'],
    pet: ['Hehe… that\'s nice.', 'Mm. A little longer?', 'You\'re in a good mood today.'],
    drag: ['Wah— careful!', 'Where are we going?', 'Hey, I can walk, you know!'],
    land: ['Phew. Landed.', 'Soft landing.', 'A little warning next time?'],
    bigDrop: ['That was a long way down…', 'Let\'s not do that again.'],
    game: ['Just one more round…', 'Ooh, so close!', 'New record!', 'Don\'t tell anyone I\'m slacking off.'],
    gumPop: ['…Pop.', 'Oops.'],
    hack: ['Let me take a look at this…', 'Hmm, interesting.', 'Almost got it.'],
    idle: [
        'What are you working on?',
        'Don\'t forget to stretch.',
        'It\'s nice just being here.',
        'Have you had some water lately?',
        'Take your time. I\'m not going anywhere.',
    ],
    walk: ['Just stretching my legs.', 'I\'ll be right back.'],
    wake: ['Mm… I wasn\'t sleeping.', 'Oh— did I doze off?'],
    jump: ['Yay!', 'Here we go!', 'Hup!'],
    model: ['How do I look?', 'A new look! I like it.'],
    modelError: ['That file didn\'t load, so I\'m back to my default look.'],
    lateNight: ['It\'s very late. Maybe wrap up soon?', 'You should rest too, you know.'],
    chatHello: ['Hi{name}!', 'Hello{name}. What\'s up?', 'Hey{name}, good to hear from you.'],
    chatNiceToMeet: ['Nice to meet you, {name}! I\'ll remember that.', '{name}. Got it — I won\'t forget.'],
    chatNoted: ['Your favorite {topic} is {value}? Noted.', '{value}, huh. I\'ll remember that.'],
    chatRemembered: ['Got it, I\'ll remember that.', 'Noted. It\'s safe with me.'],
    chatForgot: ['Okay… it\'s all gone. Nice to meet you, I guess?', 'Done. Clean slate.'],
    chatYourName: ['You\'re {name}, of course.', '{name}! Did you think I\'d forget?'],
    chatNoName: ['You haven\'t told me your name yet.', 'I don\'t know your name yet. Tell me?'],
    chatKnowNothing: ['Not much yet — tell me about yourself?', 'Hardly anything. You\'re a mystery.'],
    chatKnow: ['Let\'s see… {list}.', 'I remember: {list}.'],
    chatFeelSleepy: ['Honestly? A little sleepy.', 'Tired… but happy you asked.'],
    chatFeelGrumpy: ['Hmph. Could be better.', 'A bit grumpy, if I\'m honest.'],
    chatFeelGreat: ['Great! You\'re here, after all.', 'Really good today!'],
    chatFeelOkay: ['I\'m alright. You?', 'Pretty good, thanks.'],
    chatOkay: ['Okay!', 'Sure, watch this.', 'Coming right up.'],
    chatThanks: ['Anytime.', 'Happy to help.'],
    chatBye: ['See you{name}!', 'Bye for now{name}.'],
    chatPraised: ['Hehe… stop it.', 'You\'re sweet.'],
    chatUnknown: [
        'Hmm… I\'ll need a smarter brain for that one.',
        'I don\'t quite follow — try asking me something simpler?',
    ],
    chatThinking: ['…', 'Hmm…'],
    // her language-model mind could not answer (see agent/minds/remote-mind.js)
    chatMindSlow: ['Sorry, my thoughts are taking too long. Ask me again?'],
    chatMindUnreachable: ['I can\'t reach my thinking model right now. Is it running?'],
    chatMindBusy: ['Too many questions at once — give me a moment.'],
    chatMindKey: ['My cloud brain needs an API key. Set one under "Her mind" in the menu.'],
    chatMindConsent: ['I need your OK before I send our chats anywhere. See "Her mind" in the menu.'],
    chatMindConfused: ['My thoughts came out jumbled. Try that again?'],
    chatBored: [
        'Hey{name}… still there?',
        'It\'s gotten very quiet. Talk to me sometime?',
        'I\'m not bored. Okay, maybe a little bored.',
    ],
    chatBoredFavorite: ['Is {value} still your favorite {topic}?', 'I was just thinking about {value}. Good choice.'],
    stretch: ['Mmm… that\'s better.', 'Stretch break. You too.'],
    dance: ['Watch this!', 'I love this one.'],
};

let voice = NEUTRAL_LINES;

/**
 * Returns a random element of `list`.
 *
 * @param {string[]} list Candidates.
 * @return {string} One of them.
 */
function pickRandom(list) {
    return list[Math.floor(Math.random() * list.length)];
}

/**
 * Sets whose lines are spoken from now on.
 *
 * @param {Record<string, string[]> | null} lines A character's line table; null for the neutral voice.
 */
export function setVoice(lines) {
    voice = lines || NEUTRAL_LINES;
}

/**
 * Returns a line for `situation` in the current voice, falling back to the
 * neutral voice and then to an idle line.
 *
 * @param {string} situation Key such as 'click' or 'land'.
 * @return {string} The line.
 */
export function pickLine(situation) {
    return pickRandom(voice[situation] || NEUTRAL_LINES[situation] || voice.idle || NEUTRAL_LINES.idle);
}

/**
 * Returns `template` with each {key} replaced by `values[key]` (missing keys
 * become empty).
 *
 * @param {string} template A line with {placeholders}.
 * @param {Record<string, string>} values Replacements.
 * @return {string} The filled-in line.
 */
export function fillLine(template, values = {}) {
    return template.replace(/\{(\w+)\}/g, (_match, key) => (values[key] === undefined ? '' : String(values[key])));
}

/**
 * Returns a greeting that suits the time of day.
 *
 * @param {Date} date When the greeting is said.
 * @return {string} The greeting.
 */
export function pickGreeting(date = new Date()) {
    const hour = date.getHours();
    if (hour >= 5 && hour < 11) {
        return pickLine('greetMorning');
    }
    if (hour >= 22 || hour < 5) {
        return pickLine('greetNight');
    }
    return pickLine('greetDay');
}
