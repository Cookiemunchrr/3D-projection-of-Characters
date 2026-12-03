// Silver Wolf's speech-bubble lines. Original text written for this pet, in
// the spirit of a bored genius hacker-gamer — nothing here is quoted from the
// game. Keys she has no lines for fall back to the neutral ones
// (speech/lines.js).

/** Lines by situation (see NEUTRAL_LINES in speech/lines.js for the keys). */
export const SILVER_WOLF_LINES = {
    greetMorning: [
        'Morning already? I never logged off.',
        'You\'re up early. Speedrunning the day?',
    ],
    greetDay: [
        'Oh, you\'re back. Player 2 has joined.',
        'Desktop access granted. Don\'t mind me.',
        'Loading save file… there you are.',
    ],
    greetNight: [
        'Night shift? Good. The lobbies are better now.',
        'Still awake? Same. One more round.',
    ],
    click: [
        'Hey. That\'s my hitbox.',
        'What, need a carry?',
        'Poke me again and I\'m rebinding your keys.',
        'Yes, yes. I see you.',
        'Input registered.',
    ],
    pet: [
        '…Fine. Five more seconds.',
        'This isn\'t in the patch notes.',
        'Buff received.',
    ],
    drag: [
        'Whoa— put me down!',
        'Hey! No clipping me through the UI!',
        'Unhandled exception: being carried.',
    ],
    land: [
        'Stuck the landing.',
        'Fall damage: zero.',
        'Rude.',
    ],
    bigDrop: [
        'I had invincibility frames. Obviously.',
        'Tell me you saved before that.',
    ],
    game: [
        'New high score. Again.',
        'This boss has three phases? Cute.',
        'No hits taken. Don\'t blink.',
        'Just one more level…',
        'Lag. It was definitely lag.',
    ],
    gumPop: [
        '…Pop.',
        'Tch. Sticky.',
    ],
    hack: [
        'Editing reality.exe…',
        'Your desktop has way too many icons. Fixing it. Kidding.',
        'Patched. You won\'t notice a thing.',
        'Root access is such a strong word.',
    ],
    idle: [
        'So bored. Got anything to break?',
        'Your cursor moves like a tutorial NPC.',
        'Achievement unlocked: sat still for a minute.',
        'Level 999 and still doing dailies.',
        'Is this the whole map?',
    ],
    walk: [
        'Exploring. Don\'t wait up.',
        'Checking the edge of the map.',
    ],
    sleep: ['z z Z', 'Z z z…', '…afk…'],
    wake: [
        'I wasn\'t asleep. I was buffering.',
        'Huh— what did I miss?',
    ],
    jump: ['LEVEL UP!', 'GG!', 'Max level. Obviously.'],
    model: ['New skin equipped.', 'Model swapped. How do I look?'],
    modelError: ['That file didn\'t load. Back to my default skin.'],
    lateNight: [
        'It\'s past 2 a.m. Even I take breaks. Sometimes.',
        'Your sleep schedule is a known bug.',
    ],
    chatHello: ['Yo{name}.', 'Oh, hey{name}. Need a carry?'],
    chatNiceToMeet: ['{name}. Saved to my memory card.', 'Player name set: {name}.'],
    chatUnknown: ['That query returned nothing. Try again?', 'Error 404: answer not found. Yet.'],
    chatOkay: ['Fine. Watch closely.', 'Executing.'],
    chatFeelGreat: ['Max level. Obviously.', 'Never better. GG.'],
    chatFeelSleepy: ['Low battery… don\'t tell anyone.', 'Need… a save point…'],
    chatThanks: ['No problem. You owe me one.', 'Easy mode.'],
    chatBored: ['AFK{name}? I\'ll keep grinding over here.', 'Idle timer expired. Entertain me{name}.'],
    stretch: ['Buffering… done.', 'Even max level needs a stretch.'],
    dance: ['Rhythm game, real-life edition.', 'Full combo incoming.'],
};
