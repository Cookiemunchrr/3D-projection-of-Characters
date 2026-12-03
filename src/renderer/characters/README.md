# Characters

Every model gets the neutral layer (`NEUTRAL_BEHAVIOR` in `index.js`): the
shared moves, habits, click reactions and the neutral voice. A character adds
its own on top, chosen by the model's file name.

A character is a folder:

```
characters/my-character/
  index.js    the definition (below)
  moves.js    defineMove(...) for her own moves — optional
  lines.js    her speech table — optional; missing situations use the neutral lines
```

```js
// characters/my-character/index.js
import './moves.js';
import { MY_CHARACTER_LINES } from './lines.js';

export const MY_CHARACTER = {
    id: 'mycharacter',
    name: 'My Character',
    match: /my\s*character|我的角色/i,         // tested against the model file name
    lines: MY_CHARACTER_LINES,                 // or null for the neutral voice
    tag: '',                                   // short tag on her greeting bubble
    habits: [['salute', 1.2], ['spin', 0.3]],  // [move, weight] she picks on her own
    moves: ['salute'],                         // her own moves, in menu order
    idleStances: ['clasped', 'relaxed'],       // how she holds her arms when idle (IDLE_STANCES)
    theme: { accent: '#88aaff', accent2: '#ffd6a8', ink: '#f6f8ff', paper: '30, 32, 50' },
};
```

Then add it to `CHARACTERS` in `index.js`. The first match wins; the built-in
model belongs to the character with `isBuiltin: true`.

Line tables are keyed by situation — `greetMorning`, `greetDay`, `greetNight`,
`click`, `pet`, `drag`, `land`, `bigDrop`, `idle`, `lateNight`, `walk`, `wake`,
`jump`, `model`, `modelError` — plus one key per move that speaks on entry.
Write original lines; do not quote games or shows.
