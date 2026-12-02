# Moves

A move is everything about one thing the pet does, in one `defineMove` call:

```js
import { computeEnvelope, poseArm, poseStanding, rotateBone } from './pose-kit.js';
import { defineMove } from './registry.js';

defineMove({
    name: 'salute',                 // a-z only, 1-20 letters: also the --do=<name> command
    duration: [1.8, 1.8],           // seconds [min, max]; omit for brain-driven moves (walk, fall, drag)
    meanings: ['greet', 'polite'],  // body language it expresses (see MEANINGS in registry.js)
    isFacingCursor: true,           // turn a little toward the cursor while doing it
    enterLine: { chance: 0.3 },     // say a line named 'salute' on the way in (add it to the line tables)
    menu: { group: 'Reactions', label: 'Salute', order: 175 },   // shared "Do" menu entry
    pose(pose, context) {
        const strength = computeEnvelope(context.moveTime, 0.3, 1.0, 0.5);
        poseStanding(pose, context, 0.4);
        rotateBone(pose, 'head', 4 * strength, 0, 0);
        poseArm(pose, 'left', { down: 76, fwd: 2, twist: 12, bend: 14 });
        return { look: 1 };
    },
});
```

Put shared moves in the file of their kind (`standing.js`, `reactions.js`,
`idle-variety.js`, `seated.js`, `locomotion.js`) or a new file imported from
`index.js`. A character's own moves live in its folder
(`characters/<name>/moves.js`) and use `label` instead of `menu`.

`meanings` let her mind ask for body language without knowing move names
(`{ type: 'express', meaning: 'agree' }` picks a move tagged `agree`); a
unit test checks every meaning has at least one move.

That is all: the brain can enter it, `--do=salute` works, it appears in the
menu, and the smoke test checks it produces a finite pose. To have her do it on
her own, give it a weight in the habits (`NEUTRAL_BEHAVIOR` in
`characters/index.js`, or a character's `habits`).

## The pose function

`pose(pose, context)` is called every frame with a fresh rest `Pose` and
writes into it. Conventions: T-pose at rest, +Z forward, the character's left
is +X, angles in degrees. `context` holds:

| Field | Meaning |
| --- | --- |
| `moveTime` | seconds since this move started |
| `clock` | seconds since the animator started (for idle drift) |
| `metrics` | body proportions in body heights (`upperLeg`, `lowerLeg`, `ankleY`, `legTopY`, …) |
| `walkPhase`, `swing` | walk cycle phase; pendulum swing while dragged |
| `gumSize`, `gumPop` | the bubble-gum state the brain runs |
| `look` | where the cursor is (the animator applies it; read-only here) |

It may return hints: `look` (0..1, head tracking), `noBlink`, `breathe`
(0..1), and prop layers `console`, `gum`, `holo`.

Every pose then runs through **follow-through springs**
(`animation/follow-through.js`): the spine, head and arms chase the pose and
settle with a little overshoot, so moves get overlapping action for free —
write the pose you want to see, not a pre-smoothed one. Legs stay exact.

For life, prefer *held* changes over sine waves: `computeWeightSide`
(weight held on one leg for 5–13 s, then shifted), `computeGlance` (quick
head shifts held for a few seconds) and `computeHeld` / `findSegment` for
anything else that should settle, then change. Real people do not oscillate.

Helpers in `pose-kit.js`: `poseStanding` (contrapposto, uses
computeWeightSide), `RELAXED_ARM` (soft elbows), `mixArm`,
`poseSitting`, `crouch` (keeps feet on the floor), `poseArm`, `raiseArm`,
`poseLeg`, `rotateBone`, `computeEnvelope` (rise / hold / fall),
`computeDrift` (slow idle wander), `smoothStep`.

Check it with `npm run web` and the menu, or render it on a model:
`node test/shot.mjs out.png "model=/fixtures/<model>" "salute:1200" <fixtures dir>`.
