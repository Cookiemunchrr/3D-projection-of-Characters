// Speech-bubble lines. Original text written for this pet, in the spirit of a
// bored genius hacker-gamer — nothing here is quoted from the game.

const pick = (list) => list[Math.floor(Math.random() * list.length)];

const LINES = {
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
};

// The lines above are written for Silver Wolf. These are the neutral ones: a
// friendly desktop companion with no particular backstory. Characters without a
// voice of their own use them, and they fill any gap in a character's table.
const GENERIC = {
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
  stretch: ['Mmm… that\'s better.', 'Stretch break. You too.'],
  dance: ['Watch this!', 'I love this one.'],
};
LINES.stretch = ['Buffering… done.', 'Even max level needs a stretch.'];
LINES.dance = ['Rhythm game, real-life edition.', 'Full combo incoming.'];

// Remielle: gentle, a little formal, fond of whoever she is keeping company.
// Anything not listed here falls back to the neutral lines.
const REMIELLE = {
  greetMorning: ['Good morning. I hope you slept well.', 'The light is lovely this morning, isn\'t it?'],
  greetDay: ['Welcome back. I kept your place for you.', 'There you are. Shall we begin?'],
  greetNight: ['Still awake? Then I will stay up with you.', 'The night is quiet. Let\'s not waste it.'],
  click: ['Yes? I\'m listening.', 'You called?', 'Oh! You startled me.', 'How may I help?'],
  pet: ['That\'s… rather nice, actually.', 'My feathers — gently, please.', 'You may continue.'],
  drag: ['Oh my— where are you taking me?', 'I do have wings, you know!', 'Careful, please!'],
  land: ['Gracefully done, I think.', 'There. No harm done.'],
  bigDrop: ['I would have flown, had you warned me.'],
  idle: [
    'Take a breath. You are doing well.',
    'I\'ll keep watch. You keep going.',
    'Have you rested your eyes lately?',
    'It\'s peaceful here beside you.',
  ],
  walk: ['A short stroll. I won\'t go far.'],
  wake: ['Forgive me, I only closed my eyes for a moment.'],
  jump: ['Up we go!', 'Light as a feather!'],
  model: ['A change of dress. Does it suit me?'],
  lateNight: ['It is very late. Even angels need sleep — and so do you.'],
  stretch: ['Ah… my wings were getting stiff.'],
  dance: ['May I have this dance?', 'Watch closely, now.'],
  pray: ['…', 'A small prayer, for your day.'],
  curtsy: ['At your service.', 'Charmed.'],
};

/** Line tables by voice id; see characters.js for who uses which. */
export const VOICES = { silverwolf: LINES, remielle: REMIELLE, neutral: GENERIC };

let voice = LINES;

/** Switch whose lines are spoken. Unknown ids get the neutral voice. */
export function setVoice(id) {
  voice = VOICES[id] || GENERIC;
}

export function line(key) {
  return pick(voice[key] || GENERIC[key] || voice.idle || GENERIC.idle);
}

export function greeting(date = new Date()) {
  const h = date.getHours();
  if (h >= 5 && h < 11) return line('greetMorning');
  if (h >= 22 || h < 5) return line('greetNight');
  return line('greetDay');
}
