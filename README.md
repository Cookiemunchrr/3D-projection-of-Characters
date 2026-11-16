# Silver Wolf LV.999 — 3D desktop pet

A little 3D character that lives on your desktop: she stands on the edge of your
screen, wanders around, plays her handheld, blows bubble gum, "hacks" a holo
panel, naps, follows your cursor with her head, and complains when you pick her
up. The window is transparent, frameless, always on top, and click-through
everywhere except on the pet herself.

![The built-in pet idling, gaming, blowing gum, hacking and jumping](docs/preview.png)

The **model is swappable**. The app ships with a built-in stand-in (a procedural
chibi styled after Silver Wolf LV.999, so it runs with zero downloads) and loads
any **PMX / PMD (MMD)**, **VRM** or **GLB / glTF** character you give it — all
driven by the same animations.

## Run it

Needs [Node.js](https://nodejs.org) 20+.

```bash
npm install
```

```bash
npm start
```

She appears at the bottom-right of your primary screen, with an icon in the
system tray / menu bar.

`npm install` and `npm start` both check that the Electron binary really got
unpacked and repair it if not (`scripts/ensure-electron.mjs`). Electron's own
install step fails silently on some newer Node versions — Node 26 for one —
which otherwise shows up as "Electron failed to install correctly".

| Do this | She does |
| --- | --- |
| Click | Reacts — a wave first, then nods, laughs, shrugs, cheers in turn |
| Double-click | "LEVEL UP!" jump |
| Drag | Dangles; let go and she falls and lands |
| Wiggle the mouse over her | Petting (she may laugh) |
| Right-click (or the tray icon) | Menu |
| Drop a `.pmx` / `.vrm` / `.glb` on her | Swaps the model |
| Drop a `.vmd` on her | Dances to that motion |

Menu: model picker, size, model zoom, actions, dance motions, wander on/off, speech bubbles,
always-on-top, full click-through, toon outline, hair/cloth physics, a
**hologram projection look**, frame rate (30 / 60 fps / display refresh rate),
"bring back to this screen".

<img src="docs/hologram.png" alt="Hologram projection look" width="240">

## Using the real Silver Wolf LV.999 model

HoYoverse publishes official MMD (`.pmx`) models of Honkai: Star Rail characters,
including **银狼LV.999 (Silver Wolf LV.999)**, on its official 模之屋 account:
<https://www.aplaybox.com/u/516827875> (free, login required).

1. Download the model there and unzip it — keep the `.pmx` next to its texture folder.
2. Either drop the `.pmx` onto the pet, use **Model → Load model file…**, or put the
   whole folder in the models folder (**Model → Open models folder**) and pick it
   from the menu.

The choice is remembered. The model is sized from what it actually draws —
parts that start hidden and are switched on by a morph (wings, effects) are
ignored — but if she still looks too small or too big (a visible prop can
inflate the bounding box), use **Model zoom** (50 – 200 %). If textures are
missing the pet says which files it could not find.

The official models are for non-commercial fan use and must **not be
redistributed**, so this repository does not contain them and `models/` is
git-ignored. See [models/README.md](models/README.md) for other sources and formats.

While she is running you can also poke her from a terminal — handy for scripts:

```bash
npx electron . --do=dance
```

`--do=` takes any move by name (`wave`, `sit`, `sleep`, `jump`, `walk`, `dance`,
`stretch`, `think`, `rock`, `peek`, `kick`, `spin`, `nod`, `shrug`, `laugh`,
`cheer`, `clap`, `bow`, and character moves such as `game`, `gum`, `hack`,
`pray`, `curtsy`); `--model=<file>` and `--motion=<file>`
switch the model or dance to a `.vmd`.

## Moves

Everything she does on her own is procedural and works on any humanoid model,
whatever the character:

- **Idle:** weight shifting from leg to leg, breathing, a drifting gaze, blinks.
- **Idle variety:** looking around, thinking (hand to chin), rocking on her
  heels, a stretch and yawn, leaning in to peer at the screen, swinging a foot,
  a spin on the spot.
- **Seated:** sitting, napping.
- **Reactions:** wave, nod, shrug, laugh, cheer, clap, bow, jump, landing.

All of that is the **neutral** layer: every character has it, along with every
dance and idle clip from the motion library. It is under **Do** in the menu,
grouped as Reactions and Idle, and reachable with `--do=<name>`.

## Characters

On top of the neutral layer a character can have moves, a voice and bubble
colours of its own. The model's file name decides who she is:

| Character | Recognised by | Her own moves | Voice |
| --- | --- | --- | --- |
| Silver Wolf (and the built-in pet) | `silver wolf`, `SW999`, `银狼` | handheld game, bubble gum, holo-panel "hack", unimpressed hand-on-hip | bored gamer-hacker, `LV.999` tag |
| Remielle | `蕾米埃尔`, `Remiel…` | prayer, curtsy (and she spins more) | gentle and a little formal |
| anyone else | — | none: neutral layer only | neutral, friendly |

Her own moves appear under her name at the bottom of **Do**, and she only does
them of her own accord if they are hers. To add a character, add an entry to
`src/renderer/characters.js` (a name pattern, habits with weights, menu moves,
theme colours), a line table in `src/renderer/lines.js` (anything missing
falls back to the neutral lines), and clips in `animator.js` for any new moves.

## Motions (dance)

MMD models can play `.vmd` motions: put the motion's folder in `motions/`
(or drop the `.vmd` on her, or use **Dance → Load motion file…**) and pick it
under **Dance (.vmd motion)**. An audio file next to the motion is played as
its soundtrack. Motions in a folder called `idle` are instead played on her own
now and then, as extra idle animation. Her own hair and cloth physics keep running, the window widens
for as long as the dance needs it, and a click stops her.

Both classic IK-driven dances and "baked" motions exported from other rigs
work; for the baked kind the pet does the bone adjustment their ReadMe asks
for by itself, so models never need editing. Details in
[motions/README.md](motions/README.md).

## How model swapping works

Every model is wrapped in an `Avatar` that accepts poses on one *normalized
humanoid*: T-pose at rest, 1 unit tall, +Z forward. The animator only ever
talks to that rig.

| Format | How it is driven |
| --- | --- |
| Built-in | Primitive-built skeleton that already is the normalized rig |
| VRM 0.x / 1.0 | `@pixiv/three-vrm` normalized bones, expressions, spring bones, eye look-at |
| PMX / PMD | `MMDLoader` + bone-name mapping (センター, 上半身, 左腕 … plus common Chinese / English renames), A-pose → T-pose correction, append-rotation ("D" bones), morphs (まばたき, 笑い, あ …), ammo.js hair/cloth physics |

MMD models are lit the way MMD lights them (texture colour × toon ramp, one
white light) rather than with the tinted studio rig the built-in pet uses, and
the window grows sideways to fit wide models (wings, big props).

MMD physics is stepped at a fixed rate (at least 60 Hz) whatever the display refresh rate is,
and the model is carried through physics space as its window moves, so hair
and cloth trail behind a walk, swing when she is dragged and fly up in a fall.
| GLB / glTF | Bone-name auto-mapping (Mixamo, VRoid, Unreal/Blender styles) with rest-pose retargeting; non-humanoid files get simple body motion and play their own animation clip |

Props (console, bubble gum, holo panel) are placed from bone world positions, so
they work with any model.

## Develop

```bash
npm run web
```

Opens a browser preview at `http://localhost:5177/` with live rebuild — same
renderer, on a fake desktop. Add `?model=<url>` to preview a served model.

```bash
npm test
```

End-to-end checks in headless Chromium (needs Playwright available): clicking,
dragging, falling, walking, every behaviour, model-load fallback. Set
`PET_FIXTURES=/path/to/models` to also load every model in that folder.
`npm run test:electron` drives the real Electron window the same way.

```bash
npm run pack
```

Builds a standalone app for your OS into `release/`.

```
electron/main.cjs      window, tray/menu, settings, pet:// protocol, model + motion discovery
electron/preload.cjs   IPC bridge
src/renderer/
  main.js              frame loop, pointer + click-through, model loading
  brain.js             behaviour state machine, walking / dragging / falling
  animator.js          procedural clips on the normalized humanoid
  stage.js             three.js scene, outline, hologram pass, alpha probe
  characters.js        who she is: neutral moves, and each character's own
  props.js  bubble.js  lines.js  host.js
  avatars/             base (contract), rig (retargeting), chibi, gltf (VRM/GLB), mmd,
                       mmd-motion (.vmd playback)
```

Adding a behaviour = one clip function in `animator.js` + one entry in
`GROUND_STATES` in `brain.js` (and a menu line in `electron/main.cjs`); give it
a weight in `#next()` if she should do it on her own.

## Platform notes

- **Windows / macOS:** per-pixel click-through — only the pet's own pixels take the mouse.
- **Linux:** needs a compositor for transparency. Electron cannot forward mouse
  events there, so the pet's whole window rectangle takes clicks (use
  *Click-through* in the tray menu to make it fully ignore the mouse).
- three.js is pinned to r171, the last release that includes the MMD loader.

## Credits

Silver Wolf and Honkai: Star Rail are © HoYoverse / miHoYo. This is an
unofficial, non-commercial fan project; the built-in stand-in model and all
dialogue lines are original to this repository. Code is MIT licensed.
Built with [three.js](https://threejs.org), [three-vrm](https://github.com/pixiv/three-vrm),
[ammo.js](https://github.com/kripken/ammo.js) and [Electron](https://www.electronjs.org).
